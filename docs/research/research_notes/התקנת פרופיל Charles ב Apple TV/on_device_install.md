# Installing a Charles CA / proxy profile on an UNSUPERVISED Apple TV from the TV itself

Research date: 2026-12-17. Most sources are third-party; Apple does not document the hidden "Add Profile" menu. Source dates are given where known.

## 1. The hidden "Add Profile" menu: path per tvOS version, does it still exist?

### Takeaway
Go to Settings → General → Privacy (on newer tvOS: **Privacy & Security**, section "Analytics and Improvements"). Highlight **Share Apple TV Analytics** without pressing it, then press **Play/Pause** to open a hidden Profiles screen with **Add Profile**. Reports confirm it on tvOS 13, 15 and 16, and a tvOS 18.6 beta guide (page updated June 2026) still uses it. I found no first-hand report for tvOS 26/27, and Apple does not document it.

### Cited Findings
- tvOS 13 (Apple TV 4K, article dated 2020-04-10): Settings > General > Privacy, select "Share Apple TV Analytics", press PLAY → hidden Profiles menu → Add Profile → enter URL → Done — [lucaslegname (mitmproxy cert on tvOS)](https://lucaslegname.github.io/mitmproxy/2020/04/10/certificate-tvos.html)
- NextDNS community thread: General → Privacy → hover "Share Apple TV Analytics" (don't click) → press Play → Add Profile → enter the public URL of the .mobileconfig. A user reports it worked on Apple TV 4K with tvOS 15 and tvOS 16 (post about 4 years old). Install shows three "install profile" prompts, then "done" — [NextDNS Help Center](https://help.nextdns.io/t/35hncsv/apple-tv-and-profiles-an-easy-install)
- tvOS 18.6 beta profile guide (page last updated 2026-06-03): Settings → General → Privacy → "Send Apple TV Analytics". Don't select it; press Play/Pause to open the Add Profile menu, press Play/Pause again on that option, type the URL, Done → Install → reboot when prompted. Its screenshots come from a YouTube video, so labels may differ — [Beta Profiles tvOS 18](https://betaprofiles.com/install/tvos-18/)
- udid.co also distributes tvOS 18 beta profiles with the same method — [udid.co](https://www.udid.co/confirmation/?mc_eid=fac7839b79)
- Apple's current Apple TV user guide (version path suggests tvOS 27) puts the analytics rows at Settings → General → **Privacy & Security** → "Analytics and Improvements": Share Apple TV Analytics, Share with App Developers, Improve Siri & Dictation, Analytics Data — [Apple Support: Adjust privacy settings](https://support.apple.com/guide/tv/adjust-privacy-settings-atvb66239fa1/tvos)
- The trick dates back to at least tvOS 11 (settings reorganised in tvOS 11) — [MacStories](https://www.macstories.net/ios/installing-tvos-betas-over-the-air-from-ios-with-icab-and-dropbox/) (old source)

### Inferences
- On tvOS 26/27 the path is most likely Settings → General → Privacy & Security → highlight "Share Apple TV Analytics" → Play/Pause. That is Apple's current menu plus the community trick. **Not verified on a device.**
- The label varies between sources ("Share" or "Send Apple TV Analytics"). Use whichever analytics row the TV shows.

### Gaps
- No dated 2025-2026 first-hand report (Reddit or forum) confirming the trick on tvOS 26 or 27. Search turned up none, and the Apple Developer Forums thread 670913 could not be fetched (HTTP 429).
- No Apple documentation of this menu.

## 2. What URL can be entered: https? Content-Type? raw .cer vs .mobileconfig? chls.pro/ssl?

### Takeaway
A **raw .cer works**: the tvOS 13 mitmproxy guide installed `mitmproxy-ca-cert.cer` straight from a Dropbox `?dl=1` link. A .mobileconfig also works. The URL must download the file directly, not open a web page that links to it. No source states a required Content-Type or that https is mandatory.

### Cited Findings
- mitmproxy CA installed as a bare `.cer` hosted on Dropbox (link changed `?dl=0` → `?dl=1`) via Add Profile, tvOS 13 — [lucaslegname](https://lucaslegname.github.io/mitmproxy/2020/04/10/certificate-tvos.html)
- URL must be a direct link to the file. Strip query strings like `?source=…`. iCloud share links fail because they open a web page. Dropbox `?dl=1` works, as does a public Backblaze B2 bucket. Stray spaces cause errors. Errors -1003/-1004 seen were caused by the network's DNS (Unbound), not the URL — [NextDNS Help Center](https://help.nextdns.io/t/35hncsv/apple-tv-and-profiles-an-easy-install)
- Short links (bit.ly) work. One guide says to type the URL by hand rather than paste it from an iPhone (one site's claim) — [Beta Profiles](https://betaprofiles.com/install/tvos-18/)
- Users enter the URL with the iPhone/iPad keyboard (Control Center remote) — [NextDNS Help Center](https://help.nextdns.io/t/35hncsv/apple-tv-and-profiles-an-easy-install)
- Charles's own tvOS documentation mentions only Apple Configurator 2. chls.pro/ssl appears only in its Firefox and iOS sections — [Charles SSL certificates docs](https://www.charlesproxy.com/documentation/using-charles/ssl-certificates/)

### Inferences
- **chls.pro/ssl from the TV is untested.** It only works when the device is already proxied through Charles, because Charles intercepts that host. So the TV would need the proxy set first. Hosting the exported `charles-ssl-proxying-certificate.cer` (Help → SSL Proxying → Save Charles Root Certificate) somewhere reachable is the documented-by-analogy route.
- A plain http URL on the LAN (e.g. `python3 -m http.server` on the Mac) is probably fine, since sources used http-less short links and Dropbox. **Unverified**; the cited cases are all public https hosts.

### Gaps
- No source on a required MIME type (`application/x-apple-aspen-config` or `application/x-x509-ca-cert`) for tvOS.
- No source on whether a PEM (.pem) works or only DER .cer.

## 3. Enabling full trust for the root certificate

### Takeaway
After installing, go to Settings → General → About → **Certificate Trust Settings**, select the CA, Continue, and confirm it shows "Trusted". This is the path on tvOS 12+. One tvOS 16.6 report (July 2023, unanswered) says the item was missing after a Configurator install.

### Cited Findings
- Settings > General > About > Certificate Trust Settings → OK on the mitmproxy cert → Continue → shows "Trusted" (tvOS 13) — [lucaslegname](https://lucaslegname.github.io/mitmproxy/2020/04/10/certificate-tvos.html)
- Same path. Install prompts warn about an unmanaged root certificate, network monitoring and an unsigned profile. Then switch the Charles Proxy CA from Not Trusted to Trusted (guide copyrighted 2026, tvOS version not stated) — [developerinsider](https://developerinsider.co/setup-apple-tv-for-charles-proxy/)
- Charles docs: "Settings > General > About > Certificates and enable trust" — [Charles docs](https://www.charlesproxy.com/documentation/using-charles/ssl-certificates/)
- tvOS 16.6 (July 2023): the trust option is missing in Settings > General > About. The profile installed with Configurator "will not take effect". The thread has 0 replies — [Apple Developer Forums 734539](https://developer.apple.com/forums/thread/734539)
- A tvOS 14 report says the field formerly at Settings>About>Profiles is not displayed — [Apple Developer Forums 670913 (via search snippet)](https://developer.apple.com/forums/thread/670913)

### Inferences
- In iOS, Certificate Trust Settings shows only once a root CA has been installed through a profile. The tvOS 16.6 "missing" report may mean the CA never installed. This is my analogy to iOS, not something a source says.

### Gaps
- No 2024-2026 report confirming the trust screen on tvOS 17/18/26.

## 4. Setting the HTTP proxy (Wi-Fi / Ethernet, PAC, coverage)

### Takeaway
**tvOS has no proxy field in Settings** (per the mitmproxy guide; one proxy-vendor page claims a Wi-Fi "Configure Proxy" item, unconfirmed). The proxy goes in a **Wi-Fi configuration profile** (Apple Configurator → Wi-Fi payload → Proxy Setup: Manual, host/port). Apple says the Wi-Fi payload does **not** need supervision on Apple TV, and it can be installed through the same hidden Add Profile menu. The Global HTTP Proxy payload needs supervision. **For Ethernet no proxy route was found.** The Charles guide says its method does not apply when the Apple TV is on Ethernet.

### Cited Findings
- "There is no sub-menu in the tvOS settings" for a proxy. Instead: Apple Configurator 2 → New Profile → Wi-Fi (SSID, security, password) → Proxy Setup: Manual, host = Mac IP, port → save .mobileconfig → host it (Dropbox `?dl=1`) → install via the hidden Add Profile menu → reboot if the proxy does not take effect (2020-04-10) — [lucaslegname (setting proxy on tvOS)](https://lucaslegname.github.io/mitmproxy/2020/04/10/setting-proxy-tvos.html)
- Apple TV payload list: Wi-Fi = supervision **No**, Certificates = **No**, Ethernet = **No**, Global HTTP Proxy = **Yes** — [Apple Platform Deployment: Payload list for Apple TV](https://support.apple.com/guide/deployment/payload-list-for-apple-tv-depf5ea47568/web)
- Wi-Fi payload supports tvOS and includes an optional "Network proxy configuration" — [Apple Deployment: Wi-Fi settings](https://support.apple.com/guide/deployment/wi-fi-settings-dep168e876c9/web)
- Ethernet payload supports tvOS, but its page lists only 802.1X/EAP fields and no proxy — [Apple Deployment: Ethernet settings](https://support.apple.com/guide/deployment/ethernet-settings-depc13d374c3/web)
- Charles guide (Wi-Fi payload with Manual proxy on port 8888 plus a Certificates payload in one profile) "does not apply if the Apple TV is connected via Ethernet"; the Apple TV must be on Wi-Fi — [developerinsider](https://developerinsider.co/setup-apple-tv-for-charles-proxy/)
- Charles's official tvOS instructions use a Global HTTP Proxy payload via Configurator, which on Apple TV needs supervision — [Charles docs](https://www.charlesproxy.com/documentation/using-charles/ssl-certificates/); [Apple payload list](https://support.apple.com/guide/deployment/payload-list-for-apple-tv-depf5ea47568/web)
- Proxy is per Wi-Fi network: it is not used on another SSID — [search summary of Charles/Apple TV guides; e.g. Telus Digital](https://www.telusdigital.com/insights/digital-experience/article/12-steps-for-setting-up-charles-proxy-with-tvos)
- A proxy-vendor blog claims Settings → Network → Wi-Fi → Configure Proxy → Manual exists on Apple TV (unverified, low-quality source) — [proxycove](https://proxycove.com/en/blog/proxy-settings-smart-tv-hostname-port-bypass)
- Project note (local evidence, not web): this repo's AGENTS.md records that `cfgutil install-profile` with a Global HTTP Proxy answered error 625 on the unsupervised test TV (tvOS 27.3, on Ethernet).

### Inferences
- **Recommended unsupervised recipe:** one .mobileconfig with (a) a Wi-Fi payload for the TV's SSID with Proxy Setup = Manual (Mac IP, 8888) and (b) a Certificates payload with the Charles root .cer. Host it, install it via Add Profile, then trust the CA under Certificate Trust Settings. The Apple TV must be moved from Ethernet to that Wi-Fi.
- Automatic (PAC URL) should be selectable in the Wi-Fi payload's proxy section since Configurator offers Manual/Automatic. **Not confirmed for tvOS.**
- An alternative for Ethernet, not from these sources: a transparent proxy or gateway. The TV's gateway or DNS would point at the Mac, as lan-proxy-gateway does with a static gateway, plus Charles/mitmproxy in transparent mode. With that route only the CA profile is needed — [lan-proxy-gateway Apple TV doc](https://github.com/Tght1211/lan-proxy-gateway/blob/main/docs/appletv-setup.md) (shows the static-gateway method, not Charles).

### Gaps
- Whether tvOS honours the Wi-Fi proxy for all URLSession traffic and AVPlayer/HLS: no source found. iOS behaviour (system proxy applies to CFNetwork/URLSession and AVPlayer HTTP) suggests yes, but this is unverified for tvOS.
- Whether an Ethernet payload can carry proxy settings on tvOS: Apple's page shows none.

## 5. Removing the profile afterwards

### Takeaway
Use the same hidden screen: highlight Share Apple TV Analytics → Play/Pause → the Profiles page lists installed profiles → select one → **Remove Profile**.

### Cited Findings
- Beta Profiles describes this Play/Pause route to the Profile page → click the installed profile → Remove Profile — [Beta Profiles (via search)](https://betaprofiles.dev/unenroll/)

### Gaps
- Not confirmed for a CA/Wi-Fi profile specifically or on tvOS 26/27. Removing the Wi-Fi profile presumably removes the proxy, and the TV may need to rejoin Wi-Fi (inference).

## 6. Known gotchas

### Takeaway
Pinning, network/DNS errors, per-SSID proxy, and Apple's own services can defeat or break interception. No tvOS-specific source on HTTP/3/QUIC was found.

### Cited Findings
- Apple TV uses a different method for the iTunes store, so intercepting all TLS breaks some playback (Plex forum, old) — [Plex forum](https://forums.plex.tv/t/help-with-http-proxy/56387)
- tvOS 14 reports of network errors even after the cert is installed — [Apple Developer Forums 670913 (via search)](https://developer.apple.com/forums/thread/670913)
- Add Profile errors -1003/-1004 caused by local DNS (Unbound) — [NextDNS Help Center](https://help.nextdns.io/t/35hncsv/apple-tv-and-profiles-an-easy-install)
- Charles must allow the TV's first connection (prompt in Charles). Restart both if the prompt does not appear — [developerinsider](https://developerinsider.co/setup-apple-tv-for-charles-proxy/)

### Inferences
- Apps that pin certificates (and Apple system daemons, which pin) will fail through Charles. Exclude their hosts from SSL Proxying. FairPlay key requests and HLS over HTTP/3 may bypass or break. General knowledge, **not sourced for tvOS**.

### Gaps
- No tvOS-specific source on QUIC/HTTP/3 bypassing an HTTP proxy, on ATS interplay with user-trusted CAs, or on which daemons ignore the proxy.
