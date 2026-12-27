//! Windows sender for the Android TV foreground receiver. Only source IDs
//! cross the webview boundary. Never return credentials, keys or socket errors.
mod pairing;
mod discovery;

use ring::{aead, digest, rand::{SecureRandom, SystemRandom}};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::{BTreeMap, BTreeSet}, net::Ipv4Addr, path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_store::StoreExt;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpStream, sync::Mutex};

type Result<T> = std::result::Result<T, &'static str>;
const PORT: u16 = 49827;
const LIMIT: usize = 131072;
const STORAGE: &str = "storage";
const OFFLINE: &str = "offline";
const INVALID: &str = "invalid";
const AUTH: &str = "authentication";

#[derive(Clone, Serialize, Deserialize)]
struct Link {
    host: Ipv4Addr,
    key: [u8; 16],
    automatic: BTreeSet<String>,
    delivered: BTreeMap<String, Vec<u8>>,
}

#[derive(Default)]
struct Sender {
    pairing: Mutex<Option<pairing::Session>>,
    lock: Mutex<Option<&'static str>>,
}

// The pairing key and delivery receipts are bound to this Windows user.
fn protect(input: &[u8], encrypt: bool) -> Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN},
    };
    let src = CRYPT_INTEGER_BLOB { cbData: input.len().try_into().map_err(|_| STORAGE)?, pbData: input.as_ptr().cast_mut() };
    let mut dst = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: the input lives through the call. DPAPI owns the result until
    // we copy it and release its allocation using LocalFree.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(&src, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut dst)
        } else {
            CryptUnprotectData(&src, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut dst)
        };
        if ok == 0 || dst.pbData.is_null() { return Err(STORAGE); }
        let bytes = std::slice::from_raw_parts(dst.pbData, dst.cbData as usize).to_vec();
        LocalFree(dst.pbData.cast());
        Ok(bytes)
    }
}

fn file(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(|_| STORAGE)?.join("tv-pairing-v1.bin"))
}

fn read(app: &AppHandle) -> Result<Option<Link>> {
    match std::fs::read(file(app)?) {
        Ok(data) => serde_json::from_slice(&protect(&data, false)?).map(Some).map_err(|_| STORAGE),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(STORAGE),
    }
}

fn save(app: &AppHandle, link: &Link) -> Result<()> {
    let path = file(app)?;
    let temp = path.with_extension("tmp");
    std::fs::create_dir_all(path.parent().ok_or(STORAGE)?).map_err(|_| STORAGE)?;
    let data = protect(&serde_json::to_vec(link).map_err(|_| STORAGE)?, true)?;
    std::fs::write(&temp, data).map_err(|_| STORAGE)?;
    std::fs::rename(temp, path).map_err(|_| STORAGE)
}

fn parse_host(text: &str) -> Result<Ipv4Addr> {
    let host: Ipv4Addr = text.trim().parse().map_err(|_| "address")?;
    if !host.is_private() { return Err("address"); }
    Ok(host)
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    SystemRandom::new().fill(&mut bytes).map_err(|_| STORAGE)?;
    Ok(bytes)
}

// Each TCP connection carries one request and one acknowledgement. Authenticate
// the receiver's fresh challenge and the direction, using independent random IVs.
async fn exchange(host: Ipv4Addr, secret: &[u8; 16], request: Value) -> Result<()> {
    let mut stream = TcpStream::connect((host, PORT)).await.map_err(|_| OFFLINE)?;
    exchange_on(&mut stream, secret, request).await
}

async fn exchange_on(stream: &mut TcpStream, secret: &[u8; 16], request: Value) -> Result<()> {
    let mut aad = [0; 21];
    stream.read_exact(&mut aad[..20]).await.map_err(|_| OFFLINE)?;
    if &aad[..4] != b"YTV1" { return Err(AUTH); }
    let key = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, secret).map_err(|_| AUTH)?);
    let nonce = random::<12>()?;
    let mut body = serde_json::to_vec(&request).map_err(|_| INVALID)?;
    if body.len() + 28 > LIMIT { return Err("limit"); }
    key.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::from(aad), &mut body)
        .map_err(|_| AUTH)?;
    let mut packet = Vec::with_capacity(body.len()+16);
    packet.extend_from_slice(&((body.len()+12) as u32).to_be_bytes());
    packet.extend_from_slice(&nonce);
    packet.extend_from_slice(&body);
    stream.write_all(&packet).await.map_err(|_| OFFLINE)?;
    let size = stream.read_u32().await.map_err(|_| AUTH)? as usize;
    if !(29..=512).contains(&size) { return Err(AUTH); }
    let mut response = vec![0; size];
    stream.read_exact(&mut response).await.map_err(|_| AUTH)?;
    aad[20] = 1;
    let (iv, encrypted) = response.split_at_mut(12);
    let payload = key.open_in_place(aead::Nonce::try_assume_unique_for_key(iv).map_err(|_| AUTH)?,
        aead::Aad::from(aad), encrypted).map_err(|_| AUTH)?;
    match &*payload {
        b"ok" => Ok(()),
        b"full" => Err("limit"),
        b"invalid" => Err(INVALID),
        _ => Err(STORAGE),
    }
}

async fn send(host: Ipv4Addr, key: &[u8;16], request: Value) -> Result<()> {
    tokio::time::timeout(Duration::from_secs(5), exchange(host, key, request)).await.map_err(|_| OFFLINE)?
}

fn source(raw: &Value) -> Option<Value> {
    let field = |key: &str| raw.get(key).and_then(Value::as_str).unwrap_or_default();
    let url = field("url").trim();
    let id = field("id");
    let kind = field("type");
    if id.is_empty() || id.len() > 200 || url.is_empty() { return None; }
    let mut result = json!({"id": id, "kind": kind, "name": field("name"), "url": url, "guide": field("epg_url")});
    match kind {
        "xtream" if !field("username").is_empty() && !field("password").is_empty() => {
            result["username"] = json!(field("username"));
            result["password"] = json!(field("password"));
        }
        "stalker" if !field("mac").is_empty() => result["mac"] = json!(field("mac")),
        "m3u" if url.starts_with("https://") || url.starts_with("http://") => {}
        _ => return None,
    }
    Some(result)
}

type Accounts = BTreeMap<String, Value>;

fn accounts(app: &AppHandle) -> Result<Accounts> {
    let values = app.store(".settings.dat").map_err(|_| STORAGE)?.get("sources").unwrap_or(json!([]));
    let sources = values.as_array().ok_or(STORAGE)?;
    Ok(sources.iter().filter_map(source).map(|s| (s["id"].as_str().unwrap().to_owned(), s)).collect())
}

fn revision(s: &Value) -> Vec<u8> {
    digest::digest(&digest::SHA256, s.to_string().as_bytes()).as_ref().to_vec()
}

fn pending(link: &Link, sources: &Accounts) -> Vec<String> {
    link.automatic.iter().filter(|id| sources.get(*id)
        .is_some_and(|s| link.delivered.get(*id) != Some(&revision(s)))).cloned().collect()
}

async fn transfer(app: &AppHandle, link: &mut Link, sources: &Accounts, ids: &[String]) -> Result<()> {
    let items = ids.iter().map(|id| sources.get(id).ok_or(INVALID)).collect::<Result<Vec<_>>>()?;
    let message = json!({"op":"send","sources":items});
    if let Err(error) = send(link.host, &link.key, message.clone()).await {
        if !matches!(error, OFFLINE | AUTH) { return Err(error); }
        let devices = discovery::browse().await?;
        if !discovery::relocate(link, &devices).await { return Err(error); }
        save(app, link)?;
        send(link.host, &link.key, message).await?;
    }
    for id in ids { link.delivered.insert(id.clone(), revision(&sources[id])); }
    save(app, link)
}

async fn sync(app: &AppHandle) -> Result<()> {
    let Some(mut link) = read(app)? else { return Ok(()) };
    let sources = accounts(app)?;
    let before = link.automatic.len() + link.delivered.len();
    link.automatic.retain(|id| sources.contains_key(id));
    link.delivered.retain(|id, _| sources.contains_key(id));
    if link.automatic.len() + link.delivered.len() != before { save(app, &link)?; }
    let ids = pending(&link, &sources);
    if !ids.is_empty() { transfer(app, &mut link, &sources, &ids).await?; }
    Ok(())
}

pub fn start(app: &AppHandle) {
    app.manage(Sender::default());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(25)).await;
            if !file(&app).is_ok_and(|path| path.exists()) { continue; }
            let sender = app.state::<Sender>();
            let mut last = sender.lock.lock().await;
            *last = sync(&app).await.err();
        }
    });
}

#[tauri::command]
pub async fn tv_accounts(window: WebviewWindow, action: String, host: Option<String>,
    id: Option<String>, enabled: Option<bool>) -> Result<Value> {
    if window.label() != "main" { return Err(INVALID); }
    let app = window.app_handle();
    let sender = app.state::<Sender>();
    let devices = if action == "discover" { Some(discovery::browse().await?) } else { None };
    let mut last = sender.lock.lock().await;
    if action == "forget" {
        *sender.pairing.lock().await = None;
        if let Err(e) = std::fs::remove_file(file(app)?) {
            if e.kind() != std::io::ErrorKind::NotFound { return Err(STORAGE); }
        }
        *last = None;
        return Ok(json!({}));
    }
    let mut saved = read(app)?;
    if let Some(peers) = devices {
        if let Some(link) = saved.as_mut() {
            if discovery::relocate(link, &peers).await {
                save(app, link)?;
                *last = None;
            }
        }
        return Ok(json!({"devices":peers,"host":saved.map(|s| s.host)}));
    }
    if action == "begin" {
        if saved.is_some() { return Err(INVALID); }
        let host = parse_host(host.as_deref().unwrap_or_default())?;
        let mut pending = sender.pairing.lock().await;
        *pending = None;
        let session = pairing::Session::begin(host).await?;
        let response = json!({"session":session.id,"digits":session.digits});
        let until = session.until;
        let token = session.id.clone();
        *pending = Some(session);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep_until(until).await;
            let state = app.state::<Sender>();
            let mut session = state.pairing.lock().await;
            if session.as_ref().is_some_and(|s| s.id == token) { *session = None; }
        });
        return Ok(response);
    }
    if matches!(action.as_str(), "approve" | "wait" | "cancel") {
        let mut pending = sender.pairing.lock().await;
        let current = pending.as_mut().filter(|s| Some(&s.id) == id.as_ref()).ok_or("expired")?;
        if action == "cancel" {
            *pending = None;
            return Ok(json!({}));
        }
        if saved.is_some() { return Err(INVALID); }
        if action == "approve" { current.approve().await?; }
        match current.ready().await {
            Err(error) => { *pending = None; return Err(error); }
            Ok(false) => return Ok(json!({"session":current.id,"approved":current.approved})),
            Ok(true) => {}
        }
        let link = pending.take().ok_or("expired")?.finish().await?;
        save(app, &link)?;
        saved = Some(link);
        *last = None;
    }
    let Some(mut link) = saved else {
        return if action == "status" { Ok(json!({})) } else { Err(INVALID) };
    };
    let sources = accounts(app)?;
    let id = id.unwrap_or_default();
    match action.as_str() {
        "status" | "approve" | "wait" => {}
        "test" => {
            let address = parse_host(host.as_deref().unwrap_or_default())?;
            send(address, &link.key, json!({"op":"ping"})).await?;
            link.host = address;
            save(app, &link)?;
            *last = None;
        }
        "send" => {
            transfer(app, &mut link, &sources, &[id]).await?;
            *last = None;
        }
        "auto" => {
            if enabled.ok_or(INVALID)? {
                if !sources.contains_key(&id) { return Err(INVALID); }
                link.automatic.insert(id);
            } else {
                link.automatic.remove(&id);
            }
            save(app, &link)?;
            let ids = pending(&link, &sources);
            *last = if ids.is_empty() || enabled != Some(true) { None }
                else { transfer(app, &mut link, &sources, &ids).await.err() };
        }
        _ => return Err(INVALID),
    }
    let delivered: Vec<_> = sources.iter().filter(|(id,s)| link.delivered.get(*id) == Some(&revision(s)))
        .map(|(id,_)| id).collect();
    Ok(json!({"host":link.host, "automatic":link.automatic, "delivered":delivered,
        "pending":pending(&link,&sources), "problem":*last}))
}

#[cfg(test)]
mod tests {
    use super::*;
    // DesktopAccountsTest compares both displays via the child process pipes.
    #[test]
    #[ignore]
    fn tv_loopback() {
        let host = Ipv4Addr::LOCALHOST;
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
            use std::io::Write;
            let mut pairing = pairing::Session::begin(host).await.unwrap();
            println!("compare-{}", pairing.digits);
            std::io::stdout().flush().unwrap();
            let mut input = String::new();
            std::io::stdin().read_line(&mut input).unwrap();
            if input.trim() == "reject" { return; }
            assert_eq!(input.trim(), "approve");
            pairing.approve().await.unwrap();
            if std::env::var_os("YNOTV_TEST_DECLINE").is_some() {
                assert!(pairing.finish().await.is_err());
                return;
            }
            let key = pairing.finish().await.unwrap().key;
            send(host, &key, json!({"op":"ping"})).await.unwrap();
            let mut list = json!([
                {"id":"a","kind":"xtream","name":"One","url":"https://example.org","username":"user","password":"fake-password"},
                {"id":"b","kind":"stalker","name":"Two","url":"https://example.org","mac":"00:11:22:33:44:55"}
            ]);
            send(host, &key, json!({"op":"send","sources":list})).await.unwrap();
            list[0]["name"] = json!("Edited");
            send(host, &key, json!({"op":"send","sources":list})).await.unwrap();
        });
    }

    #[test]
    fn protects_link_and_rejects_public_hosts() {
        let encrypted = protect(b"test-token", true).unwrap();
        assert_eq!(protect(&encrypted, false).unwrap(), b"test-token");
        assert!(parse_host("192.168.1.5").is_ok());
        for v in ["example.org", "8.8.8.8", "127.0.0.1", "169.254.169.254", "10.0.0.1:8080"] {
            assert!(parse_host(v).is_err());
        }
    }

    #[test]
    fn sync_only_selected_changes() {
        let mut link = Link { host: Ipv4Addr::LOCALHOST, key:[0;16], automatic:BTreeSet::new(), delivered:BTreeMap::new() };
        let raw = json!({"id":"one","type":"stalker","name":"One","mac":"00:11:22:33:44:55","url":"https://example.org","password":"ignored"});
        let one = source(&raw).unwrap();
        assert!(one.get("password").is_none());
        assert!(source(&json!({"id":"local","type":"m3u","url":"file:///list"})).is_none());
        let mut sources = Accounts::from([("one".into(),one)]);
        assert!(pending(&link,&sources).is_empty());
        link.automatic.insert("one".into());
        assert_eq!(pending(&link,&sources), ["one"]);
        link.delivered.insert("one".into(), revision(&sources["one"]));
        assert!(pending(&link,&sources).is_empty());
        sources.get_mut("one").unwrap()["name"] = json!("Edited");
        assert_eq!(pending(&link,&sources), ["one"]);
    }
}
