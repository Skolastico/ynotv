//! Browse the app's DNS-SD service only. Discovery never enrolls a device.
use super::{send, Link, Result, OFFLINE, PORT};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use ring::hmac;
use serde::Serialize;
use serde_json::json;
use std::{collections::BTreeMap, net::Ipv4Addr, time::{Duration, Instant}};

const SERVICE: &str = "_ynotv._tcp.local.";

#[derive(Serialize)]
pub(super) struct Device {
    pub host: Ipv4Addr,
    name: String,
    kind: String,
    pub paired: bool,
    #[serde(skip)]
    proof: String,
}

fn matches(proof: &str, key: &[u8; 16]) -> bool {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let Ok(data) = URL_SAFE_NO_PAD.decode(proof) else { return false };
    if data.len() != 48 { return false; }
    let hmac_key = hmac::Key::new(hmac::HMAC_SHA256, key);
    let mut challenge = b"ynoTV discovery v2".to_vec();
    challenge.extend_from_slice(&data[..16]);
    hmac::verify(&hmac_key, &challenge, &data[16..]).is_ok()
}

pub async fn browse() -> Result<Vec<Device>> {
    tokio::task::spawn_blocking(scan).await.map_err(|_| OFFLINE)?
}

fn scan() -> Result<Vec<Device>> {
    let daemon = ServiceDaemon::new().map_err(|_| OFFLINE)?;
    let result = collect(&daemon);
    let _ = daemon.stop_browse(SERVICE);
    let _ = daemon.shutdown();
    result
}

fn collect(daemon: &ServiceDaemon) -> Result<Vec<Device>> {
    let events = daemon.browse(SERVICE).map_err(|_| OFFLINE)?;
    let mut devices = BTreeMap::new();
    let end = Instant::now() + Duration::from_millis(2200);
    while Instant::now() < end {
        let Ok(event) = events.recv_timeout(end.saturating_duration_since(Instant::now())) else { break };
        match event {
            ServiceEvent::ServiceResolved(info) => {
                if info.get_port() != PORT || info.get_property_val_str("v") != Some("2") { continue; }
                let Some(host) = info.get_addresses_v4().into_iter()
                    .find(|addr| addr.is_private() && Some(addr.to_string().as_str()) == info.get_property_val_str("ip"))
                    else { continue };
                let kind = match info.get_property_val_str("kind") {
                    Some("tv") => "tv", Some("tablet") => "tablet", Some("phone") => "phone", _ => continue,
                };
                let name: String = info.get_property_val_str("model").unwrap_or("Android")
                    .chars().filter(|c| c.is_alphanumeric() || " ._()-".contains(*c)).take(48).collect();
                let proof = info.get_property_val_str("link").unwrap_or("").to_string();
                if devices.len() < 64 {
                    devices.insert(info.get_fullname().to_owned(), Device {
                        host, name, kind: kind.to_owned(), paired: !proof.is_empty(), proof,
                    });
                }
            }
            ServiceEvent::ServiceRemoved(_, name) => { devices.remove(&name); }
            ServiceEvent::SearchStopped(_) => break,
            _ => {}
        }
    }
    let mut list: Vec<_> = devices.into_values().collect();
    list.sort_by_key(|d| d.host);
    list.dedup_by_key(|d| d.host);
    Ok(list)
}

// A rotating tag is a hint only. Authenticate the new address before saving.
pub async fn relocate(link: &mut Link, devices: &[Device]) -> bool {
    for peer in devices.iter().filter(|d| matches(&d.proof, &link.key)).take(3) {
        if peer.host == link.host { return false; }
        if send(peer.host, &link.key, json!({"op":"ping"})).await.is_ok() {
            link.host = peer.host;
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_remembered_link_matches() {
        use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
        let key = [3; 16];
        let nonce = [4; 16];
        let mut data = b"ynoTV discovery v2".to_vec();
        data.extend_from_slice(&nonce);
        let mac = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &key), &data);
        let txt = URL_SAFE_NO_PAD.encode([nonce.as_slice(), mac.as_ref()].concat());
        assert!(matches(&txt, &key));
        assert!(!matches(&txt, &[5; 16]));
        assert!(!matches("", &key));
    }
}
