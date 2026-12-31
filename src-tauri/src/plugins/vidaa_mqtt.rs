//! The TV's own MQTT broker ("RemoteNOW", port 36669), next to the DevKit relay in `vidaa.rs`.
//! Plan and protocol: docs/vidaa-all-apps-plan.md. The link, PIN pairing, the saved token and the
//! app list. One short connection per command; only a pairing stays open, waiting for the PIN.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use md5::{Digest, Md5};
use rumqttc::{
    AsyncClient, ConnectReturnCode, ConnectionError, Event, MqttOptions, Packet, QoS, SubscribeFilter,
    TlsConfiguration, Transport,
};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::ring::default_provider;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime, State};
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;
use tokio::time::timeout;

use super::vidaa::number;
use crate::error::Error;

const PORT: u16 = 36669;
// From Hisense's mobile app, as published by MIT-licensed clients (AGENTS.md → VIDAA).
const PATTERN: &str = "38D65DC30F45109A369A86FCE866A85B";
const SUFFIX: &str = "h!i@s#$v%i^d&a*a";
const XOR: u64 = 0x5698_1477_2b03_a968;

struct Credentials {
    client_id: String,
    username: String,
    password: String,
}

fn md5_hex(text: &str) -> String {
    Md5::digest(text.as_bytes()).iter().map(|b| format!("{b:02X}")).collect()
}

/// The credentials a TV accepts before it has issued a token. `id` is MAC-shaped.
fn credentials(id: &str, ts: u64) -> Credentials {
    let digits: u64 = ts.to_string().bytes().map(|b| u64::from(b - b'0')).sum();
    let salt = md5_hex(&format!("his{}{SUFFIX}", digits % 10));
    Credentials {
        client_id: format!("{id}$his${}_vidaacommon_001", &md5_hex(&format!("{PATTERN}${id}"))[..6]),
        username: format!("his${}", ts ^ XOR),
        password: md5_hex(&format!("{ts}${}", &salt[..6])),
    }
}

/// Never the TV's own MAC: the Appium driver uses that one, and two clients with one id
/// disconnect each other.
fn random_id() -> String {
    let bytes = uuid::Uuid::new_v4().into_bytes();
    bytes[..6].iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

/// The TV's certificate is self-signed for `127.0.0.1`, so nothing about it can be checked.
/// Used for this link only.
#[derive(Debug)]
struct AnyServer;

impl ServerCertVerifier for AnyServer {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        default_provider().signature_verification_algorithms.supported_schemes()
    }
}

fn tls_config(cert_path: &str, key_path: &str) -> Result<ClientConfig, Error> {
    let certs = CertificateDer::pem_file_iter(cert_path)
        .and_then(|certs| certs.collect::<Result<Vec<_>, _>>())
        .ok()
        .filter(|certs| !certs.is_empty())
        .ok_or_else(|| Error::new(format!("No PEM certificate could be read from {cert_path}")))?;
    let key = PrivateKeyDer::from_pem_file(key_path)
        .map_err(|_| Error::new(format!("No unencrypted PEM private key could be read from {key_path}")))?;
    ClientConfig::builder_with_provider(Arc::new(default_provider()))
        .with_safe_default_protocol_versions()
        .and_then(|builder| {
            builder
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(AnyServer))
                .with_client_auth_cert(certs, key)
        })
        .map_err(|e| Error::new(format!("The certificate and key cannot be used: {e}")))
}

fn connect_error(host: &str, error: ConnectionError) -> Error {
    log::warn!("[vidaa-mqtt] connect to {host}: {error:?}");
    Error::new(if refused_login(&error) {
        format!("The TV at {host} refused the login. Check that the certificate and key are the VIDAA client pair.")
    } else {
        format!("Cannot connect to the TV at {host}:{PORT}: {error}")
    })
}

fn refused_login(error: &ConnectionError) -> bool {
    matches!(
        error,
        ConnectionError::ConnectionRefused(ConnectReturnCode::NotAuthorized | ConnectReturnCode::BadUserNamePassword)
    )
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Where the TV is and which client certificate to show it.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    host: String,
    cert_path: String,
    key_path: String,
}

/// What each topic is for: docs/vidaa-all-apps-plan.md → Topics.
struct Topics(String);

impl Topics {
    fn ui(&self, action: &str) -> String {
        format!("/remoteapp/tv/ui_service/{}/actions/{action}", self.0)
    }
    fn get_token(&self) -> String {
        format!("/remoteapp/tv/platform_service/{}/data/gettoken", self.0)
    }
    fn reply(&self, name: &str) -> String {
        format!("/remoteapp/mobile/{}/ui_service/data/{name}", self.0)
    }
    fn token(&self) -> String {
        format!("/remoteapp/mobile/{}/platform_service/data/tokenissuance", self.0)
    }
}

/// One MQTT connection. A task drives it, so keepalive runs while nothing is being asked.
struct Link {
    host: String,
    client: AsyncClient,
    inbox: mpsc::UnboundedReceiver<(String, Vec<u8>)>,
    task: JoinHandle<()>,
}

impl Drop for Link {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Link {
    /// `Err` is either the TV's answer (`Ok` inside) or a problem on this computer.
    async fn open(
        target: &Target,
        client_id: &str,
        username: &str,
        password: &str,
    ) -> Result<Link, Result<ConnectionError, Error>> {
        let host = target.host.trim().to_owned();
        if host.parse::<std::net::Ipv4Addr>().is_err() {
            return Err(Err(Error::new("Enter the TV's IP address, for example 192.168.1.20.")));
        }
        let tls = tls_config(&target.cert_path, &target.key_path).map_err(Err)?;
        let mut options = MqttOptions::new(client_id, host.clone(), PORT);
        options
            .set_credentials(username, password)
            .set_keep_alive(Duration::from_secs(60))
            .set_clean_session(true)
            // The app list is far larger than the 10 KB default.
            .set_max_packet_size(1 << 20, 1 << 20)
            .set_transport(Transport::tls_with_config(TlsConfiguration::Rustls(Arc::new(tls))));
        let (client, mut events) = AsyncClient::new(options, 10);
        timeout(Duration::from_secs(10), async {
            loop {
                if let Event::Incoming(Packet::ConnAck(_)) = events.poll().await? {
                    return Ok::<_, ConnectionError>(());
                }
            }
        })
        .await
        .map_err(|_| {
            Err(Error::new(format!("The TV at {host}:{PORT} did not answer. Is it on, and on this network?")))
        })?
        .map_err(Ok)?;
        let (tx, inbox) = mpsc::unbounded_channel();
        // Ends on the first error: a dropped link is not retried, the next command opens a new one.
        let task = tokio::spawn(async move {
            while let Ok(event) = events.poll().await {
                if let Event::Incoming(Packet::Publish(p)) = event {
                    if tx.send((p.topic, p.payload.to_vec())).is_err() {
                        break;
                    }
                }
            }
        });
        Ok(Link { host, client, inbox, task })
    }

    fn lost(&self) -> Error {
        Error::new(format!("The connection to the TV at {} dropped.", self.host))
    }

    async fn subscribe(&self, topics: &[String]) -> Result<(), Error> {
        let filters = topics.iter().map(|t| SubscribeFilter::new(t.clone(), QoS::AtMostOnce));
        self.client.subscribe_many(filters).await.map_err(|_| self.lost())
    }

    async fn publish(&self, topic: String, payload: String) -> Result<(), Error> {
        self.client.publish(topic, QoS::AtMostOnce, false, payload).await.map_err(|_| self.lost())
    }

    /// Publishes, then waits for the first JSON reply on `replies` that `accept` likes.
    async fn ask(
        &mut self,
        topic: String,
        payload: String,
        replies: &[String],
        accept: impl Fn(&Value) -> bool,
    ) -> Result<Value, Error> {
        self.publish(topic, payload).await?;
        let answer = timeout(Duration::from_secs(10), async {
            while let Some((from, data)) = self.inbox.recv().await {
                let Ok(body) = serde_json::from_slice::<Value>(&data) else { continue };
                if replies.contains(&from) && accept(&body) {
                    return Some(body);
                }
            }
            None
        })
        .await;
        match answer {
            Ok(Some(body)) => Ok(body),
            Ok(None) => Err(self.lost()),
            Err(_) => Err(Error::new(format!("The TV at {} did not answer.", self.host))),
        }
    }

    /// Lets what was published leave before the socket closes.
    async fn close(mut self) {
        let _ = self.client.disconnect().await;
        let _ = timeout(Duration::from_secs(1), &mut self.task).await;
    }
}

/// What is kept per TV, in the app data folder.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct TokenRecord {
    client_id: String,
    username: String,
    access_token: String,
    refresh_token: String,
    access_expires_at: u64,
    refresh_expires_at: u64,
}

const DAY: u64 = 86_400;

/// The record after a `tokenissuance` reply. A refresh token that did not change keeps its date.
fn issued_record(client_id: &str, username: &str, old: Option<&TokenRecord>, reply: &Value, now: u64) -> Result<TokenRecord, Error> {
    let text = |key: &str| {
        reply.get(key).and_then(Value::as_str).filter(|v| !v.is_empty()).map(str::to_owned)
    };
    let (Some(access_token), Some(refresh_token)) = (text("accesstoken"), text("refreshtoken")) else {
        return Err(Error::new("The TV's answer holds no token. Pair again."));
    };
    let refresh_expires_at = match old {
        Some(old) if old.refresh_token == refresh_token => old.refresh_expires_at,
        _ => now + number(reply, "refreshtoken_duration_day").unwrap_or(30) * DAY,
    };
    Ok(TokenRecord {
        client_id: client_id.to_owned(),
        username: username.to_owned(),
        access_token,
        refresh_token,
        access_expires_at: now + number(reply, "accesstoken_duration_day").unwrap_or(2) * DAY,
        refresh_expires_at,
    })
}

/// One file per TV, named by its MAC so a new DHCP address keeps the pairing.
fn token_file(dir: &Path, mac: &str) -> Result<PathBuf, Error> {
    let hex: String = mac.chars().filter(|c| !matches!(c, ':' | '-' | ' ')).collect();
    if hex.len() != 12 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(Error::new("Enter the TV's MAC address, for example AA:BB:CC:DD:EE:FF."));
    }
    Ok(dir.join(format!("token-{}.json", hex.to_uppercase())))
}

fn load_token(file: &Path) -> Result<TokenRecord, Error> {
    std::fs::read(file)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .ok_or_else(|| Error::new("This TV is not paired. Pair it with a PIN."))
}

/// Readable by the owner only.
fn save_token(file: &Path, record: &TokenRecord) -> Result<(), Error> {
    use std::io::Write;
    let fail = |e: std::io::Error| Error::new(format!("Could not save the pairing: {e}"));
    let dir = file.parent().ok_or_else(|| Error::new("Could not save the pairing."))?;
    std::fs::create_dir_all(dir).map_err(fail)?;
    let temp = file.with_extension("tmp");
    let _ = std::fs::remove_file(&temp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
        .open(&temp)
        .and_then(|mut f| f.write_all(json!(record).to_string().as_bytes()))
        .and_then(|()| std::fs::rename(&temp, file))
        .map_err(fail)
}

struct Pairing {
    link: Link,
    client_id: String,
    username: String,
    file: PathBuf,
}

/// Opens the connection that makes the TV show its PIN.
async fn start_pairing(target: &Target, file: PathBuf) -> Result<Pairing, Error> {
    // Reuse the id this TV already knows from an earlier pairing.
    let client_id = load_token(&file).ok().map(|r| r.client_id);
    let mac_like = client_id
        .as_deref()
        .and_then(|id| id.split('$').next())
        .map(str::to_owned)
        .unwrap_or_else(random_id);
    let login = credentials(&mac_like, now());
    let link = Link::open(target, &login.client_id, &login.username, &login.password)
        .await
        .map_err(|e| e.map_or_else(|own| own, |tv| connect_error(&target.host, tv)))?;
    let topics = Topics(login.client_id.clone());
    // Only these before pairing: the TV refuses `applist`, and one refusal fails them all.
    link.subscribe(&[topics.reply("authentication"), topics.reply("authenticationcode"), topics.token()]).await?;
    let hello = json!({"app_version": 2, "connect_result": 0, "device_type": "Mobile App"});
    link.publish(topics.ui("vidaa_app_connect"), hello.to_string()).await?;
    Ok(Pairing { link, client_id: login.client_id, username: login.username, file })
}

async fn finish_pairing(mut pairing: Pairing, pin: &str) -> Result<(), Error> {
    let topics = Topics(pairing.client_id.clone());
    let number_pin: u32 = pin.parse().map_err(|_| Error::new("The PIN is the 4 digits on the TV."))?;
    let answer = pairing
        .link
        .ask(
            topics.ui("authenticationcode"),
            json!({"authNum": number_pin}).to_string(),
            &[topics.reply("authentication"), topics.reply("authenticationcode")],
            |body| body.get("result").is_some(),
        )
        .await?;
    if number(&answer, "result") != Some(1) {
        return Err(Error::new("The TV rejected the PIN. Start pairing again for a new one."));
    }
    let issued = pairing
        .link
        .ask(topics.get_token(), json!({"refreshtoken": ""}).to_string(), &[topics.token()], |body| {
            body.get("accesstoken").is_some()
        })
        .await?;
    save_token(&pairing.file, &issued_record(&pairing.client_id, &pairing.username, None, &issued, now())?)?;
    pairing.link.publish(topics.ui("authenticationcodeclose"), String::new()).await?;
    pairing.link.close().await;
    Ok(())
}

/// A connection made with the saved token, renewing it when due.
async fn log_in(target: &Target, file: &Path) -> Result<(Link, Topics), Error> {
    let record = load_token(file)?;
    let at = now();
    let access_expired = record.access_expires_at <= at;
    let password = if access_expired { &record.refresh_token } else { &record.access_token };
    let mut link = Link::open(target, &record.client_id, &record.username, password).await.map_err(|e| {
        e.map_or_else(
            |own| own,
            |tv| {
                if refused_login(&tv) {
                    Error::new("The TV no longer accepts the saved pairing. Pair it again.")
                } else {
                    connect_error(&target.host, tv)
                }
            },
        )
    })?;
    let topics = Topics(record.client_id.clone());
    link.subscribe(&[topics.token(), topics.reply("applist")]).await?;
    // Renew a day ahead.
    if record.access_expires_at <= at + DAY {
        let renewed = link
            .ask(topics.get_token(), json!({"refreshtoken": record.refresh_token}).to_string(), &[topics.token()], |b| {
                b.get("accesstoken").is_some()
            })
            .await
            .and_then(|reply| issued_record(&record.client_id, &record.username, Some(&record), &reply, at));
        match renewed {
            Ok(renewed) => save_token(file, &renewed)?,
            Err(_) if access_expired => {
                return Err(Error::new("The saved pairing expired and could not be renewed. Pair again."))
            }
            Err(e) => log::warn!("[vidaa-mqtt] token not renewed, the current one still works: {e:?}"),
        }
    }
    Ok((link, topics))
}

async fn list_apps(target: &Target, file: &Path) -> Result<Vec<Value>, Error> {
    let (mut link, topics) = log_in(target, file).await?;
    let apps = link
        .ask(topics.ui("applist"), String::new(), &[topics.reply("applist")], Value::is_array)
        .await?;
    link.close().await;
    Ok(apps.as_array().cloned().unwrap_or_default())
}

/// The TV sends no answer to a launch.
async fn launch_app(target: &Target, file: &Path, app: &TvApp) -> Result<(), Error> {
    let (link, topics) = log_in(target, file).await?;
    link.publish(topics.ui("launchapp"), json!(app).to_string()).await?;
    link.close().await;
    Ok(())
}

/// An entry of the TV's app list, as `launchapp` wants it back.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TvApp {
    app_id: String,
    name: String,
    url: String,
}

#[derive(Default)]
pub struct VidaaMqttState {
    pairing: Mutex<Option<Pairing>>,
    /// Token logins share one client id, and a second connection drops the first: one at a time.
    session: Mutex<()>,
}

fn file_for<R: Runtime>(app: &AppHandle<R>, mac: &str) -> Result<PathBuf, Error> {
    let data = app.path().app_data_dir().map_err(|e| Error::new(format!("No app data folder: {e}")))?;
    token_file(&data.join("vidaa-mqtt"), mac)
}

/// Connects with pairing credentials and disconnects. Nothing is published, so the TV shows
/// nothing: success means the network, TLS, the client certificate and the credentials work.
#[tauri::command]
pub async fn vidaa_mqtt_check(target: Target) -> Result<(), Error> {
    let login = credentials(&random_id(), now());
    let link = Link::open(&target, &login.client_id, &login.username, &login.password)
        .await
        .map_err(|e| e.map_or_else(|own| own, |tv| connect_error(&target.host, tv)))?;
    log::info!("[vidaa-mqtt] connected to {}", link.host);
    link.close().await;
    Ok(())
}

#[tauri::command]
pub async fn vidaa_mqtt_pair_start<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, VidaaMqttState>,
    target: Target,
    mac: String,
) -> Result<(), Error> {
    let file = file_for(&app, &mac)?;
    // An older attempt would hold its own PIN dialog open.
    state.pairing.lock().await.take();
    let pairing = start_pairing(&target, file).await?;
    *state.pairing.lock().await = Some(pairing);
    Ok(())
}

#[tauri::command]
pub async fn vidaa_mqtt_pair_pin(state: State<'_, VidaaMqttState>, pin: String) -> Result<(), Error> {
    let pairing = state
        .pairing
        .lock()
        .await
        .take()
        .ok_or_else(|| Error::new("Start pairing first."))?;
    finish_pairing(pairing, pin.trim()).await
}

#[tauri::command]
pub async fn vidaa_mqtt_apps<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, VidaaMqttState>,
    target: Target,
    mac: String,
) -> Result<Vec<Value>, Error> {
    let _one = state.session.lock().await;
    list_apps(&target, &file_for(&app, &mac)?).await
}

#[tauri::command]
pub async fn vidaa_mqtt_launch<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, VidaaMqttState>,
    target: Target,
    mac: String,
    tv_app: TvApp,
) -> Result<(), Error> {
    let _one = state.session.lock().await;
    log::info!("[vidaa-mqtt] launch {}", tv_app.app_id);
    launch_app(&target, &file_for(&app, &mac)?, &tv_app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_match_the_plan_vector() {
        let c = credentials("AA:BB:CC:DD:EE:FF", 1_700_000_000);
        assert_eq!(c.client_id, "AA:BB:CC:DD:EE:FF$his$637064_vidaacommon_001");
        assert_eq!(c.username, "his$6239759786369374312");
        assert_eq!(c.password, "E4B16BE39DA56468522CACF7411FB50F");
    }

    #[test]
    fn random_ids_are_mac_shaped() {
        let id = random_id();
        assert_eq!(id.len(), 17);
        assert_eq!(id.split(':').count(), 6);
        assert_ne!(id, random_id());
    }

    #[test]
    fn a_missing_certificate_is_named() {
        let error = tls_config("/nonexistent.pem", "/nonexistent.key").unwrap_err();
        assert!(format!("{error:?}").contains("/nonexistent.pem"), "{error:?}");
    }

    /// Against a real TV:
    /// `VIDAA_IP=… VIDAA_CERT_FILE=… VIDAA_KEY_FILE=… cargo test -p qa-tool live_mqtt -- --ignored`
    #[tokio::test]
    #[ignore = "needs a VIDAA TV and the client certificate"]
    async fn live_mqtt_connect() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        vidaa_mqtt_check(live_target(var("VIDAA_IP"))).await.unwrap();
    }

    fn live_target(host: String) -> Target {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        Target { host, cert_path: var("VIDAA_CERT_FILE"), key_path: var("VIDAA_KEY_FILE") }
    }

    /// Pairing and the app list against a fake broker that accepts PIN 1234.
    #[tokio::test]
    #[ignore = "needs a broker on 127.0.0.1:36669"]
    async fn live_pair_and_list() {
        let dir = std::env::temp_dir().join(format!("vidaa-mqtt-{}", uuid::Uuid::new_v4()));
        let file = token_file(&dir, "aa:bb:cc:dd:ee:ff").unwrap();
        let target = live_target("127.0.0.1".into());

        let pairing = start_pairing(&target, file.clone()).await.unwrap();
        assert!(finish_pairing(pairing, "9999").await.is_err());
        assert!(!file.exists(), "a rejected PIN must save nothing");

        let pairing = start_pairing(&target, file.clone()).await.unwrap();
        finish_pairing(pairing, "1234").await.unwrap();
        assert_eq!(list_apps(&target, &file).await.unwrap().len(), 2);
        let app = TvApp { app_id: "3".into(), name: "YouTube".into(), url: "u".into() };
        launch_app(&target, &file, &app).await.unwrap();

        // An expired access token is renewed with the refresh token.
        let mut old = load_token(&file).unwrap();
        old.access_expires_at = 0;
        save_token(&file, &old).unwrap();
        assert_eq!(list_apps(&target, &file).await.unwrap().len(), 2);
        assert!(load_token(&file).unwrap().access_expires_at > now());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_renewed_record_keeps_the_date_of_an_unchanged_refresh_token() {
        let reply = json!({"accesstoken": "a", "refreshtoken": "r", "accesstoken_duration_day": "2", "refreshtoken_duration_day": 30});
        let first = issued_record("c", "u", None, &reply, 1000).unwrap();
        assert_eq!(first.access_expires_at, 1000 + 2 * DAY);
        let later = issued_record("c", "u", Some(&first), &reply, 5000).unwrap();
        assert_eq!(later.refresh_expires_at, first.refresh_expires_at);
        assert!(issued_record("c", "u", None, &json!({"accesstoken": ""}), 0).is_err());
    }

    #[test]
    fn token_files_are_per_tv_private_and_cannot_leave_the_folder() {
        let dir = std::env::temp_dir().join(format!("vidaa-mqtt-{}", uuid::Uuid::new_v4()));
        assert!(token_file(&dir, "../../etc").is_err());
        let file = token_file(&dir, "aa-bb-cc-dd-ee-ff").unwrap();
        assert!(file.ends_with("token-AABBCCDDEEFF.json"));
        assert!(load_token(&file).is_err());
        let record = issued_record("c", "u", None, &json!({"accesstoken": "a", "refreshtoken": "r"}), 0).unwrap();
        save_token(&file, &record).unwrap();
        save_token(&file, &record).unwrap();
        assert_eq!(load_token(&file).unwrap(), record);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
