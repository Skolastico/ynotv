//! First contact only. An Android commitment must precede the PC public key.
//! The displayed comparison is separate from the key used for the encrypted
//! enrollment. Existing paired devices keep their YTV1 account transport.
use super::{exchange_on, random, Link, Result, AUTH, OFFLINE};
use ring::{agreement, digest, hkdf, rand::SystemRandom};
use serde_json::json;
use std::{net::Ipv4Addr, time::Duration};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpStream, time::{timeout, Instant}};

const CONTEXT: &[u8] = b"ynoTV pairing v2";
const EXPIRED: &str = "expired";

pub(super) struct Session {
    stream: TcpStream,
    host: Ipv4Addr,
    enrollment: [u8; 16],
    pub id: String,
    pub digits: String,
    pub approved: bool,
    pub until: Instant,
}

impl Session {
    pub async fn begin(host: Ipv4Addr) -> Result<Self> {
        timeout(Duration::from_secs(8), Self::handshake(host)).await.map_err(|_| OFFLINE)?
    }

    async fn handshake(host: Ipv4Addr) -> Result<Self> {
        let mut stream = TcpStream::connect((host, super::PORT)).await.map_err(|_| OFFLINE)?;
        let mut version = [0; 4];
        stream.read_exact(&mut version).await.map_err(|_| OFFLINE)?;
        if &version != b"YTP2" { return Err("unavailable"); }
        let mut commitment = [0; 32];
        stream.read_exact(&mut commitment).await.map_err(|_| AUTH)?;
        let private = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &SystemRandom::new())
            .map_err(|_| AUTH)?;
        let public = private.compute_public_key().map_err(|_| AUTH)?;
        stream.write_all(public.as_ref()).await.map_err(|_| OFFLINE)?;
        let mut reveal = [0; 97]; // uncompressed P-256 point and fresh 32-byte salt
        stream.read_exact(&mut reveal).await.map_err(|_| AUTH)?;
        let mut transcript = digest::Context::new(&digest::SHA256);
        transcript.update(CONTEXT);
        transcript.update(&reveal);
        if transcript.clone().finish().as_ref() != commitment { return Err(AUTH); }
        transcript.update(public.as_ref());
        let salt = hkdf::Salt::new(hkdf::HKDF_SHA256, transcript.finish().as_ref());
        let peer = agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, &reveal[..65]);
        let prk = agreement::agree_ephemeral(private, &peer, |secret| salt.extract(secret))
            .map_err(|_| AUTH)?;
        let mut bytes = [0; 32];
        prk.expand(&[CONTEXT], hkdf::HKDF_SHA256).map_err(|_| AUTH)?
            .fill(&mut bytes).map_err(|_| AUTH)?;
        let mut enrollment = [0; 16];
        enrollment.copy_from_slice(&bytes[..16]);
        let number = u32::from_be_bytes(bytes[16..20].try_into().unwrap()) % 100_000;
        Ok(Self {
            stream, host, enrollment, id: uuid::Uuid::new_v4().to_string(),
            digits: format!("{number:05}"), approved: false,
            until: Instant::now() + Duration::from_secs(60),
        })
    }

    pub async fn approve(&mut self) -> Result<()> {
        if self.approved || Instant::now() >= self.until { return Err(EXPIRED); }
        self.stream.write_all(&[1]).await.map_err(|_| EXPIRED)?;
        self.approved = true;
        Ok(())
    }

    // Android sends the encrypted enrollment challenge only after local consent.
    // Peeking also detects cancellation without locking the settings dialog.
    pub async fn ready(&self) -> Result<bool> {
        if Instant::now() >= self.until { return Err(EXPIRED); }
        match timeout(Duration::from_millis(20), self.stream.peek(&mut [0])).await {
            Err(_) => Ok(false),
            Ok(Ok(1)) if self.approved => Ok(true),
            _ => Err(EXPIRED),
        }
    }

    pub async fn finish(mut self) -> Result<Link> {
        if !self.approved || Instant::now() >= self.until { return Err(EXPIRED); }
        let key = random::<16>()?;
        timeout(Duration::from_secs(5), exchange_on(&mut self.stream, &self.enrollment,
            json!({"op":"pair","key":key}))).await.map_err(|_| OFFLINE)??;
        Ok(Link { host: self.host, key, automatic: Default::default(), delivered: Default::default() })
    }
}
