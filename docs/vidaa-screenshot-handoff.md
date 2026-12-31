# VIDAA: real screenshot through the TV's DevTools (handoff for appium-hisense-vidaa-driver)

Verified 2026-12-31 on our test TV (43E70QEVS, VIDAA 9.0, firmware V0000.09.60W.Q0612, 192.168.50.234).

**Result: the TV's own DevTools port (9226) can be opened, and `Page.captureScreenshot` returns a real
1920x1080 picture in about a second.** No page redraw (`modern-screenshot`) is needed for this.

## Opening the port (by hand, on the TV)

1. Open **DevKit** (or the installed **Developer** app) → **Advanced Features**.
2. Press **Open DevTools**. If it reads **Close DevTools**, it is already on.
3. VIDAA's own text then says: unplug the TV, plug it back in, open an app installed through DevKit.
4. Check from the computer: `curl http://<tv-ip>:9226/json/version`.

Earlier notes (October, and the driver's `docs/tv-findings.md` of 28 December) found this port closed. Why it
opened today is not known.

## What the port gives

- `/json/version`: `Chrome/111.0.5563.146`, protocol 1.3.
- `/json/list`: the DevKit-installed app on screen (FreeTV PreProd). **YouTube, a store app, gave no target.**
  With no DevKit app open the list is empty.

## Taking the screenshot

1. `GET http://<tv-ip>:9226/json/list`, take the entry with `type: "page"`.
2. Connect a WebSocket to its `webSocketDebuggerUrl`.
3. Send `Page.captureScreenshot` with `{"format": "jpeg", "quality": 92}`.
4. Base64-decode `result.data`.

**Ask for JPEG.** A PNG is fully transparent where the page draws nothing (where the video plane shows
through), so viewers paint it white. `Emulation.setDefaultBackgroundColorOverride` did not change that.
JPEG comes out black there.

Node 22+, no dependencies:

```js
import {writeFileSync} from 'node:fs';

const host = process.argv[2];
const pages = await (await fetch(`http://${host}:9226/json/list`)).json();
const page = pages.find((p) => p.type === 'page');
if (!page) throw new Error('Open an app installed through DevKit');

const ws = new WebSocket(page.webSocketDebuggerUrl);
ws.onopen = () => ws.send(JSON.stringify({id: 1, method: 'Page.captureScreenshot', params: {format: 'jpeg', quality: 92}}));
ws.onmessage = ({data}) => {
  const reply = JSON.parse(data);
  if (reply.id !== 1) return;
  if (reply.result) writeFileSync('screen.jpg', Buffer.from(reply.result.data, 'base64'));
  else console.error(reply.error.message);
  ws.close();
};
```

## Not checked

- A screen with a video playing (only the FreeTV login screen was captured). Video pixels are not expected.
- Whether the port stays open after further power cycles.
- Store apps other than YouTube.
- Other DevTools features on 9226 (Console, Network, input).

## In the QA Tool

Branch `feat/vidaa-mqtt` (boris-sionov/qa-tool#95):
`src-tauri/src/plugins/vidaa_screenshot.rs`, button **Screenshot** on the VIDAA Apps screen.
