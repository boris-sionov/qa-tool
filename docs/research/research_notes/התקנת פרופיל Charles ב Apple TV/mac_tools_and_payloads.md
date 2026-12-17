# Installing configuration profiles on an Apple TV from a Mac, and which payloads tvOS accepts unsupervised (researched 2026-12-17)

Local environment checked: Xcode `devicectl` 699.4; Apple TV "gen4" = Apple TV 4K (4th gen) AppleTV18,1, tvOS 27.3, paired through Xcode (CoreDevice), `tunnelState: connected`, unsupervised. Apple Configurator is installed (`/Applications/Apple Configurator.app/Contents/MacOS/cfgutil`). pymobiledevice3 is not installed.

## Apple Configurator / `cfgutil install-profile` on an unsupervised Apple TV

### Takeaway
On an unsupervised device, Configurator cannot install a profile silently: cfgutil fails with error 625, "User interaction on the device is required to install this profile". Configurator can only reach an Apple TV through its own network pairing, which Apple documents only from the Setup Assistant "Pair Your Remote" screen. That pairing is reported flaky on tvOS 26.4 and later. A TV paired only to Xcode / CoreDevice is not the same as a Configurator pairing.

### Cited Findings
- cfgutil error 625 is reported as "User interaction on the device is required to install this profile." — [Jamf Nation thread](https://community.jamf.com/general-discussions-2/loading-a-config-profile-from-configurator-16943). Another report: it "requires user interaction to install the profile 'Wifi' … because it is not supervised" — [Microsoft Tech Community](https://techcommunity.microsoft.com/t5/microsoft-intune/preparing-device-for-apple-business-manager/m-p/2751605). The same 625 code was seen on a supervised iPhone, and that thread has no answer — [Apple Community 250484378](https://discussions.apple.com/thread/250484378).
- The project's own AGENTS.md (Apple TV section) records that `cfgutil install-profile` answered 625 on this TV when given a Global HTTP Proxy profile.
- Apple's Configurator guide describes network pairing this way: the Apple TV is on Ethernet on the same LAN and at the first Setup Assistant screen ("Pair Your Remote"). Then Configurator → Paired Devices → Pair → enter the 6-digit PIN → Prepare. The guide does not say whether a TV that is already set up can be paired. — [Apple Configurator for Mac: Connect devices](https://support.apple.com/guide/apple-configurator-mac/cad9d4b2211e/mac)
- MDM vendors give the already-set-up path Settings → Remotes and Devices → Remote App and Devices for Configurator pairing — [Hexnode](https://www.hexnode.com/mobile-device-management/help/enroll-apple-tvs-in-hexnode-mdm.md), [SimpleMDM](https://simplemdm.com/enroll-appletv-mdm/)
- An Apple Developer Forums thread (Aug 2026) reports that since tvOS 26.4, Apple Configurator 2.20 has trouble discovering, pairing and supervising Apple TV 4K units. In some cases pairing appears to succeed and the TV then disappears from the device list, "making it impossible to supervise or install profiles". Ethernet during pairing helps only sometimes. FB22525540, 0 replies. — [Forum thread 841129](https://developer.apple.com/forums/thread/841129)
- Guides for proxying an Apple TV through Charles all say the profile is installed with Apple Configurator, and that the Apple TV "must first be supervised" — [Tealium docs](https://docs.tealium.com/platforms/ios-swift/proxy-appletv/), [Charles SSL docs](https://www.charlesproxy.com/documentation/using-charles/ssl-certificates/), [Thomas Abraham notes](https://thomas-abraham13.github.io/thomas-docs/docs/Application%20Deployment%20&%20Collated%20Information/appletvcharles)
- AGENTS.md (this repo) records that Apple Configurator's pairing is separate from Xcode's: `devicectl` does not see a TV paired only in Configurator. Local `cfgutil list` was run but did not list the TV. Its output was cut off in this session, so treat that as unconfirmed.

### Inferences
- 625 on an unsupervised Apple TV is expected behaviour, not a bug. tvOS has no on-screen prompt that cfgutil can hand the install to, so an unsupervised install via cfgutil cannot finish. This is inferred from the error text plus the supervision-only guides.
- Supervising through Configurator → Prepare erases the TV (stated in AGENTS.md).

### Gaps
- No Apple document says outright that "cfgutil install-profile on unsupervised tvOS is impossible". The conclusion comes from the error text and the community guides.
- Whether Configurator can see a TV paired only via Xcode / RemotePairing was not proven from a primary source.

## Xcode `xcrun devicectl device profile install` / `validate`

### Takeaway
`devicectl device profile install|list|remove|validate` exists in Xcode `devicectl` 699.4. It takes `.mobileconfig` files, but they must be CMS-signed. An unsigned file fails validation with CoreDeviceError 22104. Signing with an ordinary "Apple Development" identity via `security cms -S -N` is enough to pass `validate`. On this unsupervised tvOS 27.3 TV, a root-certificate-only profile is already installed through this path ("Charles certificate"). This research did not test whether a `com.apple.proxy.http.global` profile installs.

### Cited Findings (all from local runs on 2026-12-17; the help text is Apple's own)
- `devicectl help device profile`: "install, validate, remove, and list profiles … Configuration profiles (.mobileconfig): Manage device settings and policies including WiFi, VPN, email, certificates, and restrictions." Subcommands: `install`, `list`, `remove`, `validate`.
- `install` usage: `devicectl device profile install --device <id> <paths>... [--type provisioning|configuration] [--replace-existing|--no-replace-existing]` (replace is the default). "Each profile will be validated before installation."
- `validate`: "a local operation and does not require a device connection". For configuration profiles it checks "format, expiration … and payload validation".
- Unsigned test `.mobileconfig` (one `com.apple.proxy.http.global` payload) → `The provisioning profile CMS/PKCS#7 envelope is invalid. (com.apple.dt.CoreDeviceError error 22104 (0x5658))`, underlying `OSStatus -25257`. The result is the same with `--type configuration`. The message says "provisioning profile" even for a configuration profile.
- `security cms -S -N "Apple Development: <name> (<team>)" -i test.mobileconfig -o test-signed.mobileconfig` produced a 4.4 KB signed file. `devicectl device profile validate test-signed.mobileconfig` → "Profile is valid", Scope: User, Payloads: `com.apple.proxy.http.global`. Validation therefore does **not** enforce supervision-only payloads. It is local and does not know the device's supervision state. The keychain also holds an "Apple Configurator: …" identity that could sign the same way.
- `devicectl device profile list --device gen4` (read-only) shows, besides 6 provisioning profiles: Configuration Profiles (1): `Charles certificate`, identifier `freetv.qa.charles-cert`, Scope `System`, Status `Removable`, 1 payload. This proves an unsupervised tvOS 27.3 TV accepted a certificate profile through CoreDevice.

### Inferences
- devicectl uses the same MCInstall service as cfgutil and pymobiledevice3 (the `com.apple.mobile.MCInstall.shim.remote` RemoteXPC service, below). Supervision rules are enforced on the device, so a Global HTTP Proxy payload should still be refused on an unsupervised TV. The device's answer was not observed.
- `openssl smime -sign -signer cert.pem -inkey key.pem -nodetach -outform der` should produce an equivalent CMS envelope (standard practice). It was not tested here.

### Gaps
- No Apple documentation or forum thread about `devicectl device profile` was found online (searches returned only MDM InstallProfileCommand pages). The subcommand looks new and undocumented outside `--help`.
- Not tested: installing the signed Global HTTP Proxy profile, or a Wi-Fi payload with `ProxyType=Manual`, on gen4. Whether the TV shows an approval prompt was not observed either.
- Unknown whether the installed "Charles certificate" is trusted for TLS (see the trust gap below).

## Apple's per-payload supervision rules on tvOS (traffic interception)

### Takeaway
Per Apple's Device Management reference, retrieved 2026-12-17: **Global HTTP Proxy is supervised-only on tvOS.** Root/PEM certificates, Wi-Fi (which has `ProxyType`/`ProxyServer` keys), VPN (tvOS 17+) and Relay (tvOS 17+) need **no supervision**, and all of them allow manual install on tvOS. Encrypted DNS settings are not available on tvOS at all. So the unsupervised route to Charles is **Wi-Fi payload with Manual proxy + root cert payload**, not Global HTTP Proxy.

### Cited Findings
| Payload | tvOS | Allow manual install | Requires supervision | Source |
|---|---|---|---|---|
| `com.apple.proxy.http.global` | 9+ | iOS, macOS, **tvOS**, visionOS | **iOS, tvOS, visionOS** | [GlobalHTTPProxy](https://developer.apple.com/documentation/devicemanagement/globalhttpproxy) |
| `com.apple.wifi.managed` | 9+ | includes tvOS | N/A (none) | [WiFi](https://developer.apple.com/documentation/devicemanagement/wifi) |
| `com.apple.security.root` | 9+ | includes tvOS | N/A | [CertificateRoot](https://developer.apple.com/documentation/devicemanagement/certificateroot) |
| `com.apple.security.pem` | 9+ | includes tvOS | N/A | [CertificatePEM](https://developer.apple.com/documentation/devicemanagement/certificatepem) |
| `com.apple.vpn.managed` | **17+** | includes tvOS | N/A | [VPN](https://developer.apple.com/documentation/devicemanagement/vpn) |
| `com.apple.relay.managed` | 17+ | includes tvOS | N/A | [Relay](https://developer.apple.com/documentation/devicemanagement/relay) |
| `com.apple.dnsSettings.managed` | **not supported** (iOS, macOS, visionOS only; deprecated in 27) | — | N/A | [DNSSettings](https://developer.apple.com/documentation/devicemanagement/dnssettings) |
- Read from the JSON behind each page (`developer.apple.com/tutorials/data/documentation/devicemanagement/<name>.json`). The Global HTTP Proxy payload is also "only one … on the device at any time".
- The Wi-Fi payload defines `ProxyType` (`None`/`Manual`/`Auto`), `ProxyServer`, `ProxyServerPort`, `ProxyPACURL`, `ProxyPACFallbackAllowed`, `ProxyUsername`, `ProxyPassword`, with no separate supervision flag — [WiFi](https://developer.apple.com/documentation/devicemanagement/wifi). The per-key platform list was not exposed in the JSON fields parsed. The payload as a whole supports tvOS 9+.
- MDM vendors also list the tvOS Global HTTP Proxy as supervision-only — [Hexnode](https://www.hexnode.com/mobile-device-management/help/set-up-tvos-global-http-proxy-using-hexnode-uem.md), [ManageEngine (Aug 2026)](https://www.manageengine.com/mobile-device-management/help/profile_management/tvos/mdm_tvos_global_proxy.html)
- Certificate trust: a manually installed root certificate profile is **not** automatically trusted for SSL. The user must enable it in Settings → General → About → Certificate Trust Settings. Certificates deployed through **Apple Configurator, MDM or an MDM enrollment profile are trusted automatically**. The article (dated 2025-03-26) covers iOS, iPadOS and visionOS and does not mention tvOS — [Apple Support 102390](https://support.apple.com/en-us/102390)
- On tvOS 16.6 the Certificate Trust Settings item was missing from Settings → General → About. The Configurator-installed Charles profile installed "but it will not take effect". 0 replies — [Apple Developer Forums 734539](https://developer.apple.com/forums/thread/734539)
- Apple services refuse connections that use HTTPS interception (TLS inspection) — [Apple Platform Deployment](https://support.apple.com/guide/deployment/depf5ea47568)

### Inferences
- On an unsupervised Apple TV, the most promising profile is a Wi-Fi payload (the TV's SSID, `ProxyType=Manual`, Charles host and port), plus a `com.apple.security.root` Charles CA, signed and pushed with `devicectl device profile install`. Ethernet is not a Wi-Fi payload, so this only covers the TV on Wi-Fi. The TV is on Ethernet per AGENTS.md, so it would have to move to Wi-Fi. The tvOS Settings app also lets you set a manual HTTP proxy per network by hand (Settings → Network → network → Configure Proxy). That is not from a primary source here, so verify it.
- Even with the proxy working, HTTPS decryption needs the root to be **trusted**. Whether a devicectl-installed root counts as "Configurator / MDM" (auto-trusted) or "manual" (needs the trust toggle, which may be absent on tvOS) is the key unknown. Test it by proxying an HTTPS request and checking whether Charles decrypts it or the TV rejects the cert.

### Gaps
- No Apple document states how certificate trust works on tvOS specifically (102390 omits tvOS).
- Not verified whether tvOS 27 still has a Certificate Trust Settings screen.

## pymobiledevice3 and other open-source tools (tvOS 17+, RemoteXPC)

### Takeaway
pymobiledevice3 can talk to the same MCInstall service over RemoteXPC (`com.apple.mobile.MCInstall.shim.remote`). Its plain `install_profile` asks the device for interactive approval. `install_profile_silent` requires supervision: it escalates with the supervisor certificate and an unencrypted private key. Unsupervised, it offers nothing beyond what devicectl already does. Apple TVs need `remote pair` and then a tunnel (root/sudo).

### Cited Findings
- `MobileConfigService`: `SERVICE_NAME="com.apple.mobile.MCInstall"` (lockdown) and `RSD_SERVICE_NAME="com.apple.mobile.MCInstall.shim.remote"` (RemoteXPC). `install_profile` sends `RequestType: InstallProfile`. `install_profile_silent` first calls `escalate()` with a supervisor cert (DER) and an RSA/EC key (unencrypted), signs the challenge (SHA256 PKCS7), then sends `InstallProfileSilent` — [mobile_config.py](https://raw.githubusercontent.com/doronz88/pymobiledevice3/master/pymobiledevice3/services/mobile_config.py)
- Error mapping: 14002 → `CloudConfigurationAlreadyPresentError`; `DMCKeybagErrorDomain` 37002 → `PasscodeSetError` — same source.
- Devices that use remote pairing (Apple TVs, Corellium) must first run `remote pair` before starting a tunnel. Tunnels (`remote tunneld` / `start-tunnel`) create a TUN device and need root/admin. Commands then take `--tunnel ''` or `--rsd host port` — [pymobiledevice3 on PyPI](https://pypi.org/project/pymobiledevice3)

### Inferences
- The supervision gate lives on the device. pymobiledevice3 therefore cannot install a Global HTTP Proxy on an unsupervised TV either. Silent install needs the supervisor identity, which exists only after Configurator Prepare (erase).

### Gaps
- No issue or report was found confirming `pymobiledevice3 profile install` against tvOS 17+ specifically.

## MDM enrollment (unsupervised) as an alternative

### Takeaway
An MDM can push Wi-Fi (with proxy keys) and root-certificate payloads to an unsupervised Apple TV, because Apple marks both "Requires supervision: N/A" on the tvOS device channel. Certificates delivered by MDM are auto-trusted per Apple 102390, which is iOS-scoped. Global HTTP Proxy via MDM still needs supervision.

### Cited Findings
- Device channel for Wi-Fi, root and PEM certificates includes tvOS, with no supervision requirement — [WiFi](https://developer.apple.com/documentation/devicemanagement/wifi), [CertificateRoot](https://developer.apple.com/documentation/devicemanagement/certificateroot)
- Global HTTP Proxy requires supervision on tvOS, and Apple's deployment guide names Automated Device Enrollment for it — [GlobalHTTPProxy](https://developer.apple.com/documentation/devicemanagement/globalhttpproxy), [Apple Platform Deployment](https://support.apple.com/guide/deployment/dep7ba46fcd/)
- Certificates from MDM are trusted for SSL automatically — [Apple Support 102390](https://support.apple.com/en-us/102390)
- Vendor Apple TV enrollment pages pair through Configurator (Remote App and Devices) — [Hexnode](https://www.hexnode.com/mobile-device-management/help/enroll-apple-tvs-in-hexnode-mdm.md), [SimpleMDM](https://simplemdm.com/enroll-appletv-mdm/)

### Inferences
- Manual (non-ADE) MDM enrollment of an Apple TV normally goes through Configurator, so it hits the same Configurator pairing problem. Installing an enrollment profile via `devicectl device profile install` could be an alternative. Untested.

### Gaps
- No vendor doc was found that explicitly shows a tvOS Wi-Fi payload with a manual proxy being honoured on an unsupervised Apple TV.
