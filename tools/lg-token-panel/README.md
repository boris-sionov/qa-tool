# LG token panel

Shows the live playback token of channel 4924624 on the LG TV (UAT) and logs token changes after
network switches. The LG app only loads the hosted site, so the panel cannot be packaged into it:
`watcher.mjs` connects to the TV's Inspector (port 9998) and injects `panel.js` into the page on every
load. It runs as a macOS LaunchAgent (`com.smarttv.qa-tool.lg-token-panel`).

- Log: `~/Library/Logs/lg-token-panel.log`
- Needs: this Mac on the TV's network, LG in Developer Mode, TV address in `watcher.mjs` (`BASE`).
- A network switch of the TV drops the connection, not the panel; it is injected again after the TV is back.
- Remove: `launchctl bootout gui/$(id -u)/com.smarttv.qa-tool.lg-token-panel && rm ~/Library/LaunchAgents/com.smarttv.qa-tool.lg-token-panel.plist`
