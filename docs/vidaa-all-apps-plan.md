# VIDAA: show and manage all installed apps

Implementation plan. Read `AGENTS.md` first; its VIDAA section and project rules apply.

## Goal

The VIDAA Apps screen lists **every app on the TV**, not only the DevKit (`debug-*`) ones, and can
launch, close and remove them. DevKit stays as it is; MQTT (port 36669) is added next to it.
Without MQTT the screen behaves exactly as today.

## Proven on a real TV

43E7QE, VIDAA 9.0, firmware V0000.09.60W.Q0612, 2026-12-31:

| What | Result |
|---|---|
| MQTT `applist` | Returns every installed app (49) |
| MQTT pairing with the 4-digit PIN | Works |
| MQTT `uninstallapp` | No effect |
| DevKit `UNINSTALL_APP` with a store app's `appId` | **Removes it** (49 to 48), although DevKit answers `resultCode` 6 (failed) |
| Page served from a computer | Has no `Hisense_installApp` / `Hisense_uninstallApp` |

Not checked: the home screen and the list after a TV restart, removing any store app other than
ToonGoggles, launching each `storeType`, other VIDAA versions.

## Actions per row

| Action | `debug-*` app | Other apps |
|---|---|---|
| Launch | DevKit, as today | MQTT `launchapp` |
| Close | DevKit, as today | same |
| Inspect | FreeTV builds, as today | not offered |
| Remove | DevKit, as today | DevKit `UNINSTALL_APP`, only where `isunInstalled` is true |

## MQTT protocol

Reference code (working): `appium-hisense-vidaa-driver/lib/mqtt/` (`credentials.js`, `constants.js`,
`topics.js`, `tv-link.js`, `token-store.js`).

**Transport:** TLS to `<tv-ip>:36669`, MQTT 3.1.1, clean session, keepalive 60. A client certificate
and key are required. The TV's certificate is self-signed (`CN=127.0.0.1`): skip verification for
this link only. One connection per client id: a second one disconnects the first.

**Credentials for pairing** (the three constants are in `AGENTS.md`; `ts` is Unix seconds, MD5 is
upper-case hex):

```
clientId = "{id}$his${MD5(PATTERN + '$' + id)[0..6]}_vidaacommon_001"
username = "his${ts XOR 0x569814772b03a968}"
password = MD5("{ts}$" + MD5("his{sumOfDigits(ts) % 10}{SUFFIX}")[0..6])
```

Test vector: id `AA:BB:CC:DD:EE:FF`, ts `1700000000` gives
`AA:BB:CC:DD:EE:FF$his$637064_vidaacommon_001`, `his$6239759786369374312`,
`E4B16BE39DA56468522CACF7411FB50F`.

`id` is MAC-shaped. The Appium driver uses the TV's own MAC there, so the QA Tool must use a
**different, random one** (generated once per TV and saved), or the two disconnect each other. That a
random id pairs is documented by other projects but not verified by us: check it in phase 2.

**Topics** (`tv` = `/remoteapp/tv`, `me` = `/remoteapp/mobile/{clientId}`):

| Purpose | Topic | Payload |
|---|---|---|
| Start pairing | `tv/ui_service/{clientId}/actions/vidaa_app_connect` | `{"app_version":2,"connect_result":0,"device_type":"Mobile App"}` |
| Send PIN | `tv/ui_service/{clientId}/actions/authenticationcode` | `{"authNum":1234}` |
| PIN result | `me/ui_service/data/authentication`, `me/ui_service/data/authenticationcode` | `result: 1` = accepted |
| Get / refresh token | `tv/platform_service/{clientId}/data/gettoken` | `{"refreshtoken":""}` or the saved one |
| Token reply | `me/platform_service/data/tokenissuance` | `accesstoken`, `refreshtoken`, `*_duration_day` |
| Close PIN dialog | `tv/ui_service/{clientId}/actions/authenticationcodeclose` | empty |
| Ask for apps | `tv/ui_service/{clientId}/actions/applist` | empty |
| Apps reply | `me/ui_service/data/applist` | JSON array |
| Launch | `tv/ui_service/{clientId}/actions/launchapp` | `{"appId","name","url"}` |

Rules learned the hard way:

- Before pairing, subscribe only to the PIN and token replies: the TV refuses the `applist` reply
  topic and the whole subscribe request fails.
- Later sessions connect with `password = accesstoken`. Refresh it before it expires. The TV can
  forget a token that is still in date: offer to pair again.
- The PIN expires within seconds: send it as soon as it is typed. A PIN starting with 0 is untested.
- The `applist` reply is large: raise the client's incoming packet limit well above 10 KB.
- App entry: `appId`, `name`, `url`, `storeType`, `isunInstalled`, `httpIcon`. `httpIcon` looks like
  `data:image/png;base64,iconDownload<https url>`: take the URL after `iconDownload`.

## Phases

Each phase ends with a check on a real TV.

### 1. MQTT link in Rust: `src-tauri/src/plugins/vidaa_mqtt.rs`

1. Add an MQTT client (`rumqttc`) with TLS, client certificate, no server verification.
2. Port the credential algorithm; unit test with the vector above.
3. The user picks the certificate and key files once; save only their paths. Never commit them.
4. Register the new commands everywhere the existing `vidaa_*` ones are (`lib.rs`, `build.rs`,
   permissions); the registration test in `vidaa.rs` shows the pattern.

### 2. Pairing and token

1. Ask for the TV IP and MAC; prefill from DevKit `TV_INFO` when connected.
2. PIN field that submits immediately.
3. Save tokens per TV in the app data folder, readable by the owner only.
4. Check: pair, restart the QA Tool, the app list loads without a PIN.

### 3. Apps screen

1. Show all apps with name, icon and URL; keep the search. FreeTV and `debug-*` rows first.
2. Merge with the DevKit list by app id (`debug-<name>`), so each app appears once.
3. Add a "Developer installs only" filter.
4. Launch for store apps over MQTT.
5. Check: the list matches the TV's home screen; launch one app of each `storeType`.

### 4. Remove for store apps

1. Show Remove where `isunInstalled` is true, only while DevKit and MQTT are both connected.
2. Confirm dialog with the app name, saying its data on the TV is lost.
3. Send DevKit `UNINSTALL_APP` (typeCode 10) with `{"Id": appId}`.
4. **Ignore `resultCode` for these apps.** Read `applist` again (retry for a few seconds) and report
   success only if the app is gone. `vidaa_uninstall` today turns code 6 into an error: store apps
   need a separate path.
5. Check: remove one store app; confirm on the home screen and again after a TV restart.

## Not in scope

Installing store apps, device logs, remote-control keys, TVs on another network for MQTT.
