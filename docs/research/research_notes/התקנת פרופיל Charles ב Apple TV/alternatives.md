# Alternatives to a supervised Global HTTP Proxy for capturing HTTPS from an unsupervised Apple TV 4K (tvOS 17+, 2025-2026)

Research date: 2026-12-17. Most public guides are from the tvOS 10-16 era. None of the setups below was tested on our TV (gen4, tvOS 27.3).

## Proposed ranking (practical for a QA engineer on a Mac)

| # | Setup | Needs CA trusted on the TV | Works on Ethernet | Captures AVPlayer/HLS | Works with TestFlight build |
|---|---|---|---|---|---|
| 1 | Wi-Fi profile (manual proxy + CA), installed **without supervision** | yes, via the same profile | **no**: the TV must use Wi-Fi | probably yes, if tvOS honours the proxy (unverified) | yes |
| 2 | Atlantis (Proxyman) compiled into the FreeTV build | no | yes | no (URLSession only) | only if the team ships it in that build |
| 3 | tvOS VPN app (WireGuard client or Chute) → mitmproxy WireGuard mode, or Chute → Charles | yes (cert-only profile, unsupervised) | yes | probably (system-wide tunnel) | yes |
| 4 | Xcode Instruments, HTTP Traffic | no | yes | no | **no**: developer-signed, Xcode-installed builds only |
| 5 | Mac as the TV's gateway + transparent proxy (pf rdr → mitmproxy) | yes | yes (manual router IP, or Internet Sharing to a USB-Ethernet adapter) | probably | yes |
| 6 | DNS redirection | yes | yes | n/a | weak: needs a reverse proxy per host |

## Router/network-level interception (Mac as gateway, transparent mode, DNS)

### Takeaway
Transparent interception works without any proxy setting on the TV: make the Mac the TV's default gateway and redirect ports 80/443 with pf to mitmproxy in transparent mode. HTTPS still needs the proxy's root CA installed and trusted on the TV. On macOS this is fragile, and it does not handle UDP, so QUIC is lost.

### Cited Findings
- mitmproxy transparent mode (`mitmdump --mode transparent`, Linux and macOS): no client proxy setting is needed. The simplest setup is to make the mitmproxy machine the client's default gateway, then install the mitm.it certificate. Traffic must keep its original destination IP, so no NAT may be applied before mitmproxy. ICMP redirects are a common cause of failure, and transparent mode does not support UDP-based protocols. — [mitmproxy Proxy Modes](https://docs.mitmproxy.org/stable/concepts/modes/)
- The macOS recipe: enable IP forwarding, then add a pf `rdr` rule that sends inbound TCP on ports 80/443 to local port 8080. The device uses the Mac as its default gateway and has the mitmproxy CA installed. `rdr` applies to inbound traffic only. — [mitmproxy transparent how-to](https://docs.mitmproxy.org/stable/howto/transparent/); [mitmproxy discourse: PF settings on macOS](https://discourse.mitmproxy.org/t/pf-settings-on-macos-for-transparent-proxy/907)
- One project reports that a macOS Monterey update broke the pf routing used to redirect traffic to mitmproxy. The related Apple bug had no response as of November 2024. — (search summary of [trans_proxy](https://madeye.github.io/trans_proxy/); not opened directly)
- mitmproxy's newer `--mode local` / osproxy capture on macOS covers apps on the same Mac only, not devices behind it. — [Intercepting macOS Applications](https://www.mitmproxy.org/posts/local-capture/macos/)
- I found no official Charles page on transparent proxying with SNI. Charles's documented transparent option is SOCKS, added in 3.1. — [Charles proxy settings](https://www.charlesproxy.com/documentation/configuration/proxy-settings/); the transparent-proxying URL returned 404.
- tvOS has no Settings menu for a proxy (as of tvOS 13). — [lucaslegname, 2020](https://lucaslegname.github.io/mitmproxy/2020/04/10/setting-proxy-tvos.html)

### Inferences
- Ethernet steps: on the TV, Settings → Network → Ethernet → Configure IP → Manual, and set Router to the Mac's LAN IP. The Mac keeps its own normal gateway, so no Internet Sharing (and no NAT before mitmproxy) is needed. Alternatively, plug the TV into a USB-Ethernet adapter on the Mac and use Internet Sharing (Wi-Fi → adapter). Internet Sharing does NAT, which may conflict with mitmproxy's "no NAT before mitmproxy" rule, depending on rule order. I did not verify either on tvOS.
- Charles has an "Enable transparent HTTP proxying" checkbox (Proxy → Proxy Settings → Proxies), from general knowledge of the app. Without SNI-aware HTTPS handling documented, mitmproxy is the safer choice for transparent mode. Charles can sit behind it as an upstream proxy if QA wants the Charles UI.
- To keep QUIC/HTTP3 traffic visible, block UDP 443 at the Mac (pf `block` rule) so apps fall back to TCP/TLS.
- DNS redirection (pointing hostnames at the Mac) only helps with mitmproxy `reverse:` instances per host. It is impractical for an app talking to many hosts (API, CDN, DRM, analytics).

### Gaps
- No source confirms a working Apple TV + Mac-gateway + transparent mitmproxy setup on tvOS 17+, or a working Charles transparent HTTPS setup on a current macOS.

## VPN/WireGuard route (tvOS 17 VPN support, mitmproxy WireGuard mode, Chute)

### Takeaway
tvOS 17 added VPN apps (Network Extension packet tunnels). Third-party tvOS WireGuard clients exist, so in principle the TV can tunnel to `mitmweb --mode wireguard` on the Mac with no profile, on Ethernet too. HTTPS still needs the CA trusted on the TV. "Chute" is a tvOS 17+ system-wide proxy app that can forward to an HTTP or SOCKS proxy such as Charles. Neither route has a public tvOS success report.

### Cited Findings
- tvOS 17 (WWDC 2023) added third-party VPN app support. — [MacRumors, 2023-06-09](https://www.macrumors.com/2023/06/09/apple-tv-vpn-apps-tvos-17/); [9to5Mac](https://9to5mac.com/2023/06/09/tvos-17-apple-tv-vpn/)
- Apple DTS: Network Extension providers (e.g. `NEPacketTunnelProvider`) support tvOS. Personal VPN (`NEVPNManager`) is listed for iOS, visionOS and macOS, not tvOS. — [Apple forums 731537](https://developer.apple.com/forums/thread/731537); [733884](https://developer.apple.com/forums/thread/733884)
- The official WireGuard app lists iPhone, iPad and Vision, not Apple TV. — [App Store: WireGuard](https://apps.apple.com/us/app/wireguard/id1441195209)
- **WG Connect** is a free, tvOS-only WireGuard client that imports `.conf` files by QR code. It requires tvOS 17.0+. — [App Store: WG Connect](https://apps.apple.com/app/id6760960925) (via search summary)
- mitmproxy WireGuard mode: run `mitmweb --mode wireguard`, install a standard WireGuard client on the device, and import the configuration mitmproxy shows. The server runs in userspace, with no routing changes or admin rights needed. It listens on 51820/udp, keeps its keys in `~/.mitmproxy/wireguard.conf`, and supports `AllowedIPs`/`Endpoint` overrides. IPv6 is incomplete, so generated configs are IPv4 only. — [mitmproxy Proxy Modes](https://docs.mitmproxy.org/stable/concepts/modes/); [mitmproxy blog: WireGuard mode](https://mitmproxy.org/posts/wireguard-mode)
- **Chute TV - Network Proxy** (S. Smart Rabbit LLC): a system-wide proxy for tvOS 17.0+. It supports HTTP, HTTPS, SOCKS5, WireGuard, SSH and more, and has live connection view, HAR download, rewrites and mocks. It supplies no servers of its own. The app is free; Full Features costs $5.99. — [App Store: Chute](https://apps.apple.com/app/id6450844707)

### Inferences
- Steps (mitmproxy): `brew install mitmproxy` → `mitmweb --mode wireguard` → on the TV, install WG Connect and scan the QR or import the conf shown by mitmweb. Install the mitmproxy CA (`~/.mitmproxy/mitmproxy-ca-cert.cer`) on the TV through a profile (see the next section), trust it, and open the app.
- Steps (Charles): in Chute, add an HTTP proxy `<Mac IP>:8888` as the outbound for all traffic. Charles receives the traffic as an ordinary proxy, and SSL Proxying works once the Charles CA is trusted on the TV.
- A VPN tunnel is per device, not per network interface, so it works on Ethernet. This is the main advantage over the Wi-Fi-payload profile.
- Charles itself has no WireGuard mode. To keep Charles as the viewer, use Chute → Charles, or mitmproxy `--mode wireguard` chained to Charles as upstream.

### Gaps
- I found no report of either route working with an Apple TV. Chute's update year and reputation (no ratings shown) are unknown. Whether AVFoundation/mediaserver traffic goes through the tunnel was not confirmed.

## Installing a proxy and the CA without supervision (the profile route itself)

### Takeaway
An **unsupervised** Apple TV can take a profile with a Wi-Fi payload (manual proxy) and a Certificates payload. Install it with Apple Configurator or through the hidden "Add Profile" screen. Only the **Global HTTP Proxy** payload needs supervision. A Wi-Fi payload's proxy applies to Wi-Fi only, so the TV must be moved off Ethernet. Trusting the CA happens in Settings → General → About → Certificate Trust Settings, which some users report missing on newer tvOS.

### Cited Findings
- A current guide (2026 copyright) proxies an Apple TV "without supervising" it, with no reset. Apple Configurator profile = Wi-Fi payload (SSID, Proxy Setup: Manual, `<Mac IP>:8888`) + Certificates payload (Charles root). Add it to the TV in Configurator, accept the "Unmanaged Root Certificate / Network Monitoring / Unsigned Profile" warnings, then trust it in Settings → General → About → Certificate Trust Settings. — [developerinsider.co](https://developerinsider.co/setup-apple-tv-for-charles-proxy/)
- Profile install without Configurator: Settings → General → Privacy (newer: Privacy & Security), highlight **Share Apple TV Analytics**, press **Play/Pause** on the remote. A hidden Profiles screen appears → Add Profile → enter the URL of a hosted `.mobileconfig` or `.cer` (a Dropbox link with `?dl=1`). Reboot if needed. — [lucaslegname: proxy, 2020 (tvOS 13)](https://lucaslegname.github.io/mitmproxy/2020/04/10/setting-proxy-tvos.html); [lucaslegname: certificate](https://lucaslegname.github.io/mitmproxy/2020/04/10/certificate-tvos.html)
- That trick worked in the tvOS 15.2 Simulator after a restart. — [Apple forums 696926](https://developer.apple.com/forums/thread/696926). One user got a list of nearby Apple TVs instead. — [Apple Community 251140907](https://discussions.apple.com/thread/251140907)
- Global HTTP Proxy for tvOS (10.2+) requires supervision. — [Hexnode](https://www.hexnode.com/mobile-device-management/help/configuration-profile-to-set-global-http-proxy-for-tvos/)
- tvOS 16.6: "Certificate Trust Settings" was missing and the profile "will not take effect". No replies (July 2023). — [Apple forums 734539](https://developer.apple.com/forums/thread/734539). A similar report exists for tvOS 14. — [Apple forums 670913](https://developer.apple.com/forums/thread/670913)
- iOS 18 bug: trust settings for some private roots did not appear (FB15517899). tvOS impact is unknown. — [Apple forums 764673](https://developer.apple.com/forums/thread/764673)
- A tvOS 14 profile-proxy user: Apple TV+ worked, but most other apps did not (pinning or ignoring the proxy suspected). — [Apple Community 253638357](https://discussions.apple.com/thread/253638357)
- Proxyman's own docs call a physical Apple TV "quite tricky" and link to a third-party Medium article (2024). The Simulator is supported through its certificate installer. — [Proxyman tvOS & watchOS](https://docs.proxyman.io/debug-devices/tvos-and-watchos)

### Inferences
- This matches the AGENTS.md note that `cfgutil install-profile` failed with error 625 for a Global HTTP Proxy profile: the Wi-Fi-payload variant should not hit the supervision check. Worth one try: a Wi-Fi payload for the office SSID plus the Charles CA, with the TV temporarily on Wi-Fi.
- A **cert-only** profile (no proxy) installed this way is also what routes 3 and 5 need.

### Gaps
- Not confirmed on tvOS 17-27 that the Wi-Fi payload proxy plus the trust toggle still work unsupervised. No Ethernet-payload proxy was found for unsupervised tvOS.

## App-side options for the team's own app (FreeTV via TestFlight)

### Takeaway
Two options need no proxy or CA. **Atlantis** (Proxyman) supports tvOS 13+ and streams URLSession traffic to Proxyman on the Mac over Bonjour. It works in any build that includes it, including a TestFlight build if the team adds it behind a flag. **Instruments HTTP Traffic** supports tvOS 15+ devices, but only for developer-signed builds installed from Xcode, never TestFlight or App Store builds. Neither sees AVFoundation (HLS/AVPlayer) or WebKit traffic.

### Cited Findings
- Atlantis supports tvOS 13.0+. It needs `NSLocalNetworkUsageDescription` and `_Proxyman._tcp` in `NSBonjourServices`, and physical devices on the same network or USB. `Atlantis.start(hostName:)` is the fallback when discovery fails. Examples wrap it in `#if DEBUG`. It does not capture `NWConnection`, SwiftNIO or `WKWebView`. Map Local, Breakpoint and Scripting are unavailable. It captures `URLSessionWebSocketTask`. — [GitHub ProxymanApp/atlantis](https://github.com/ProxymanApp/atlantis)
- Atlantis needs no certificate or Wi-Fi proxy setup and works alongside VPNs. — [proxyman.com/atlantis](https://proxyman.com/atlantis)
- HTTP Traffic instrument: Product → Profile → Network template. Device only; the Simulator is not supported. Name sessions with `sessionDescription`. Export a trace with `xcrun xctrace export --input <trace> --har`. — [Apple: Analyzing HTTP traffic with Instruments](https://developer.apple.com/documentation/foundation/analyzing-http-traffic-with-instruments); [WWDC21 10212](https://developer.apple.com/videos/play/wwdc2021/10212/)
- It requires iOS 15 / tvOS 15 / macOS 12 / watchOS 8 or later. — (search summary of [Apple forums 769235](https://developer.apple.com/forums/thread/769235))
- Apple engineer (Feb 2022): it records only processes signed with a developer profile, so not App Store builds; Xcode-installed builds work. It cannot see traffic done on the app's behalf by WebKit or by "video streaming handled by AVFoundation". — [Apple forums 699936](https://developer.apple.com/forums/thread/699936)

### Inferences
- A TestFlight build is distribution-signed (no `get-task-allow`), so the Instruments route needs a developer build from the FreeTV team, or a dev-signed IPA installed with `devicectl device install app`. QA Tool already runs devicectl.
- The most practical ask to the FreeTV team: include Atlantis in internal/TestFlight QA builds behind a build flag or a hidden setting. QA then sees API traffic in Proxyman with zero device setup, Ethernet included. Proxyman is the viewer here, not Charles.
- Alternatively, a debug build could trust a user CA or skip pinning. tvOS has no `network_security_config` equivalent: pinning is app code, so turning it off is an app change.

### Gaps
- Whether Atlantis's Bonjour discovery works on a wired Apple TV with no extra setup was not confirmed.

## Limitations: pinning, HTTP/3/QUIC, AVPlayer/HLS, FairPlay DRM

### Takeaway
Every proxy route fails for hosts the app pins. QUIC is invisible to TCP-based interception unless UDP 443 is blocked. AVPlayer/HLS requests are made outside the app's URLSession, so app-side tools miss them. FairPlay content stays encrypted even when the requests are visible.

### Cited Findings
- mitmproxy transparent mode does not support UDP. HTTP/3/QUIC interception is described only for reverse mode. — [mitmproxy Proxy Modes](https://docs.mitmproxy.org/stable/concepts/modes/)
- Instruments cannot see AVFoundation video streaming or WebKit traffic. — [Apple forums 699936](https://developer.apple.com/forums/thread/699936)
- Atlantis captures only URLSession-based traffic. — [Atlantis GitHub](https://github.com/ProxymanApp/atlantis)
- With a profile proxy on tvOS 14, most apps other than Apple TV+ failed, with pinning suspected. — [Apple Community 253638357](https://discussions.apple.com/thread/253638357)

### Inferences
- FairPlay: SPC/CKC license calls usually go through the app's own URLSession (`AVContentKeySession` delegate), so Atlantis and Instruments see them. The segments and keys are still encrypted. The proxy routes see the HLS playlists and segments (if the CA is trusted) but cannot decrypt the media.
- For FreeTV the team controls pinning, so a QA build without pinning settles that issue for every route.

### Gaps
- Not confirmed whether tvOS's media stack honours a Wi-Fi-payload proxy and a user-trusted CA for HLS on tvOS 17+.
