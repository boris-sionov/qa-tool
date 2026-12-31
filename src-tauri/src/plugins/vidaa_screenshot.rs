//! A real screenshot through the TV's own DevTools port, open after DevKit → Advanced Features →
//! Open DevTools. It lists DevKit-installed apps only, and the video plane is not part of the page.

use std::time::Duration;

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use tauri_plugin_http::reqwest;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

use crate::error::Error;

const PORT: u16 = 9226;

/// The socket of the app on screen (the TV runs one web app at a time). Only the TV's own address is
/// accepted, since the URL comes from the TV.
fn page_socket(list: &Value, host: &str) -> Result<String, Error> {
    let ours = format!("ws://{host}:{PORT}/");
    list.as_array()
        .into_iter()
        .flatten()
        .filter(|page| page["type"] == "page")
        .filter_map(|page| page["webSocketDebuggerUrl"].as_str())
        .find(|url| url.starts_with(&ours))
        .map(str::to_owned)
        .ok_or_else(|| {
            Error::new("There is no app to capture. Open an app installed through DevKit; store apps cannot be captured.")
        })
}

async fn capture(socket: &str) -> Result<Vec<u8>, Error> {
    let fail = |e: String| Error::new(format!("Screenshot failed: {e}"));
    let (mut ws, _) = tokio_tungstenite::connect_async(socket).await.map_err(|e| fail(e.to_string()))?;
    // JPEG on purpose: a PNG is transparent where the page draws nothing (the video plane) (the TV ignores a background override),
    // and JPEG makes that black.
    let command = json!({"id": 1, "method": "Page.captureScreenshot", "params": {"format": "jpeg", "quality": 92}});
    ws.send(Message::Text(command.to_string())).await.map_err(|e| fail(e.to_string()))?;
    while let Some(message) = ws.next().await {
        let Message::Text(text) = message.map_err(|e| fail(e.to_string()))? else { continue };
        let Ok(reply) = serde_json::from_str::<Value>(&text) else { continue };
        if reply["id"] != 1 {
            continue;
        }
        let data = reply["result"]["data"]
            .as_str()
            .ok_or_else(|| fail(reply["error"]["message"].as_str().unwrap_or("the TV sent no picture").to_owned()))?;
        return base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| fail(e.to_string()));
    }
    Err(fail("the TV closed the connection".to_owned()))
}

/// The TV's own `/json/list`.
async fn page_list(host: &str) -> Result<Value, Error> {
    let closed = || {
        Error::new(format!(
            "The TV's debug port {PORT} does not answer. On the TV: DevKit → Advanced Features → Open DevTools. \
             The first time only, unplug the TV and plug it in again; then open an app installed through DevKit."
        ))
    };
    reqwest::Client::new()
        .get(format!("http://{host}:{PORT}/json/list"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|_| closed())?
        .json()
        .await
        .map_err(|_| closed())
}

/// A page open on the TV: its URL and the id DevTools knows it by.
#[derive(Serialize)]
pub struct TvPage {
    id: String,
    url: String,
}

fn pages(list: &Value) -> Vec<TvPage> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter(|page| page["type"] == "page")
        .filter_map(|page| {
            let id = page["id"].as_str()?;
            // It goes into a URL this computer opens.
            let plain = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
            plain.then(|| TvPage { id: id.to_owned(), url: page["url"].as_str().unwrap_or_default().to_owned() })
        })
        .collect()
}

#[tauri::command]
pub async fn vidaa_tv_pages(host: std::net::Ipv4Addr) -> Result<Vec<TvPage>, Error> {
    Ok(pages(&page_list(&host.to_string()).await?))
}

#[tauri::command]
pub async fn vidaa_screenshot(host: String, path: String) -> Result<(), Error> {
    let host = host.trim().to_owned();
    if host.parse::<std::net::Ipv4Addr>().is_err() {
        return Err(Error::new("The TV's IP address is not known. Pair the TV or connect DevKit."));
    }
    let socket = page_socket(&page_list(&host).await?, &host)?;
    let picture = timeout(Duration::from_secs(20), capture(&socket)).await.map_err(|_| Error::Timeout)??;
    std::fs::write(&path, picture).map_err(|e| Error::new(format!("Could not save {path}: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_page_on_the_tv_itself_is_used() {
        let page = |kind: &str, url: &str| json!({"type": kind, "webSocketDebuggerUrl": url});
        let list = json!([
            page("worker", "ws://1.2.3.4:9226/devtools/page/w"),
            page("page", "ws://evil:9226/devtools/page/e"),
            page("page", "ws://1.2.3.4:9226/devtools/page/a"),
        ]);
        assert_eq!(page_socket(&list, "1.2.3.4").unwrap(), "ws://1.2.3.4:9226/devtools/page/a");
        assert!(page_socket(&json!([]), "1.2.3.4").is_err());
    }

    /// `VIDAA_IP=… cargo test -p qa-tool live_screenshot -- --ignored`, with a DevKit app open.
    #[tokio::test]
    #[ignore = "needs a VIDAA TV with DevTools open"]
    async fn live_screenshot() {
        let path = std::env::temp_dir().join("vidaa-live-screenshot.jpg");
        vidaa_screenshot(std::env::var("VIDAA_IP").expect("set VIDAA_IP"), path.display().to_string()).await.unwrap();
        println!("SAVED {}", path.display());
    }
}
