# מעבירים את ה-Apple TV ל-Wi-Fi כדי ש-Charles יראה תעבורה

**המסלול שנשאר פתוח ב-Apple TV לא מפוקח: פרופיל Wi-Fi חתום עם proxy ידני ל-`<Mac IP>:8888`, שמותקן דרך `xcrun devicectl`. אחריו מעבירים את הטלוויזיה מ-Ethernet ל-Wi-Fi ומפעילים אמון בתעודה ב-Certificate Trust Settings.** Global HTTP Proxy הוא ה-payload היחיד שקשור ליירוט תעבורה ודורש supervision ב-tvOS. Wi-Fi (כולל שדות ה-proxy שלו), תעודת root, VPN ו-Relay לא דורשים supervision ([Apple: GlobalHTTPProxy](https://developer.apple.com/documentation/devicemanagement/globalhttpproxy), [Apple: WiFi](https://developer.apple.com/documentation/devicemanagement/wifi), [Apple: CertificateRoot](https://developer.apple.com/documentation/devicemanagement/certificateroot)). זה מסביר את מה שקרה היום ב-gen4. `cfgutil` נכשל עם 625. הפרופיל החתום עם Global HTTP Proxy "הועבר" ולא הופיע בטלוויזיה. לעומת זאת, פרופיל חתום עם תעודת root בלבד הותקן, אושר והופיע ברשימה. **חצי מהעבודה כבר נעשה: תעודת Charles מותקנת ב-gen4. חסר רק proxy.** את ה-proxy אפשר להגדיר רק דרך payload של Wi-Fi. ל-Ethernet אין payload עם proxy ([Apple: Ethernet settings](https://support.apple.com/guide/deployment/ethernet-settings-depc13d374c3/web)), ולכן הטלוויזיה חייבת לעבור ל-Wi-Fi. שלושה דברים עדיין לא נבדקו: האם tvOS 27.3 מכבד proxy שמגיע מ-payload של Wi-Fi, האם מסך Certificate Trust Settings עדיין קיים, והאם FreeTV עושה certificate pinning. אם אחד מהם נכשל, החלופה הבאה היא אפליקציית proxy/VPN לטלוויזיה (Chute או WG Connect). היא עובדת גם על Ethernet ומשתמשת בתעודה שכבר מותקנת.

## מה כבר נבדק ב-gen4 ב-2026-12-17

הבדיקות שנעשו היום ב-gen4 (Apple TV 4K מדור רביעי, tvOS 27.3, Ethernet, מוצמד דרך Xcode, לא מפוקח) גוברות על כל מקור ברשת. כל המדריכים שנמצאו נכתבו בתקופת tvOS 13–18.

| ניסיון | תוצאה ב-gen4 | פירוש |
|---|---|---|
| `cfgutil install-profile` עם root CA + Global HTTP Proxy | **error 625** | 625 פירושו שנדרשת פעולת משתמש במכשיר, ודיווחים מקשרים אותו ישירות למכשיר לא מפוקח ([Jamf Nation](https://community.jamf.com/general-discussions-2/loading-a-config-profile-from-configurator-16943), [Microsoft Tech Community](https://techcommunity.microsoft.com/t5/microsoft-intune/preparing-device-for-apple-business-manager/m-p/2751605)) |
| `cfgutil list` אחרי ההצמדה ב-Xcode Device Hub | **לא רואה את gen4, וגם הצמדה מחדש ב-Configurator נכשלה** | יש דיווח שמאז tvOS 26.4 ‏Configurator 2.20 מתקשה לגלות ולהצמיד Apple TV 4K, והטלוויזיה נעלמת מהרשימה. הדיווח פתוח, FB22525540 ([Forum 841129](https://developer.apple.com/forums/thread/841129)). **Configurator אינו מסלול מעשי כרגע** |
| `devicectl device profile install --type configuration` עם קובץ לא חתום | **CoreDeviceError 22104, "CMS/PKCS#7 envelope is invalid"** | devicectl מקבל רק פרופילים חתומים ב-CMS |
| חתימה עם `security cms -S -N "Apple Development: …"` | `validate` → "Profile is valid" | הבדיקה מקומית ולא יודעת אם המכשיר מפוקח, ולכן מאשרת גם Global HTTP Proxy |
| פרופיל חתום עם root CA + Global HTTP Proxy | "transferred to device", **לא הופיע בטלוויזיה** | המכשיר עצמו דחה אותו בשקט: Global HTTP Proxy דורש supervision |
| פרופיל חתום עם root CA בלבד (`com.apple.security.root`) | אושר בהגדרות tvOS. ב-`profile list`: **"Charles certificate", Scope System, Removable** | **tvOS 27.3 לא מפוקח מקבל פרופילי תעודה דרך devicectl** |
| Charles אחרי התקנת התעודה | **אין תעבורה מהטלוויזיה** | צפוי. התעודה לא מגדירה proxy, והטלוויזיה מחוברת ב-Ethernet |

המסקנה מהטבלה: **הבעיה כבר לא נמצאת בהתקנה, אלא בכך שהתעבורה לא מנותבת ל-Charles.** devicectl עם חתימת CMS מתקין כל payload שלא דורש supervision. מה שנשאר הוא לבחור payload שמנתב את התעבורה ול-tvOS מותר לקבל אותו ממכשיר לא מפוקח.

## המסלול המומלץ: פרופיל Wi-Fi חתום עם proxy ידני

לפי התיעוד של Apple, ה-payload `com.apple.wifi.managed` נתמך ב-tvOS 9 ומעלה, מותר להתקנה ידנית ב-tvOS ולא דורש supervision. הוא כולל את המפתחות `ProxyType` (`None`/`Manual`/`Auto`), `ProxyServer`, `ProxyServerPort` ו-`ProxyPACURL` ([Apple: WiFi](https://developer.apple.com/documentation/devicemanagement/wifi)). גם רשימת ה-payloads של Apple ל-Apple TV מסמנת את Wi-Fi ואת Certificates כ"לא דורש supervision", ואת Global HTTP Proxy כ"דורש" ([Apple Platform Deployment](https://support.apple.com/guide/deployment/payload-list-for-apple-tv-depf5ea47568/web)). מדריך עדכני מתאר בדיוק את השילוב הזה עבור Charles ב-Apple TV לא מפוקח: Wi-Fi עם Manual proxy על פורט 8888 ותעודת root, ומציין שהשיטה **לא עובדת כשהטלוויזיה על Ethernet** ([developerinsider](https://developerinsider.co/setup-apple-tv-for-charles-proxy/)). המדריך מתקין דרך Configurator. במקומו נשתמש ב-devicectl, שכבר עבד היום.

**בדיקה של 30 שניות לפני שבונים קובץ:** אחרי המעבר ל-Wi-Fi כדאי לחפש בטלוויזיה Settings → Network → (הרשת) → Configure Proxy. מדריך tvOS 13 כותב שאין בהגדרות מסך proxy ([lucaslegname](https://lucaslegname.github.io/mitmproxy/2020/04/10/setting-proxy-tvos.html)). רק אתר של ספק proxy, באיכות נמוכה, טוען שיש ([proxycove](https://proxycove.com/en/blog/proxy-settings-smart-tv-hostname-port-bypass)). אם המסך קיים, אפשר לדלג ישר לשלב 5.

**שלב 1: כתובת ה-Mac ותבנית הפרופיל.** התעודה כבר מותקנת, ולכן הפרופיל החדש מכיל Wi-Fi בלבד. בפרופיל קטן יותר יש פחות סיבות לדחייה.

```bash
ipconfig getifaddr en0   # כתובת ה-Mac ברשת שהטלוויזיה תתחבר אליה
```

`charles-wifi.mobileconfig` (ממלאים SSID, סיסמה וכתובת IP. **הקובץ מכיל את סיסמת ה-Wi-Fi: לא לשים אותו ב-git**, ולשמור אותו מחוץ ל-repo):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>freetv.qa.charles-wifi</string>
  <key>PayloadUUID</key><string>REPLACE-WITH-uuidgen-1</string>
  <key>PayloadDisplayName</key><string>Charles Wi-Fi proxy</string>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.wifi.managed</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>freetv.qa.charles-wifi.wifi</string>
      <key>PayloadUUID</key><string>REPLACE-WITH-uuidgen-2</string>
      <key>SSID_STR</key><string>OFFICE-SSID</string>
      <key>EncryptionType</key><string>WPA2</string>
      <key>Password</key><string>WIFI-PASSWORD</string>
      <key>AutoJoin</key><true/>
      <key>ProxyType</key><string>Manual</string>
      <key>ProxyServer</key><string>192.168.x.y</string>
      <key>ProxyServerPort</key><integer>8888</integer>
    </dict>
  </array>
</dict>
</plist>
```

**שלב 2: חתימה, בדיקה והתקנה**, באותה דרך שעבדה היום עם התעודה:

```bash
security find-identity -v -p codesigning            # השם המלא של זהות "Apple Development: …"
security cms -S -N "Apple Development: <identity>" \
  -i charles-wifi.mobileconfig -o charles-wifi-signed.mobileconfig
xcrun devicectl device profile validate charles-wifi-signed.mobileconfig
xcrun devicectl device profile install --device gen4 --type configuration charles-wifi-signed.mobileconfig
xcrun devicectl device profile list --device gen4 --type configuration
```

**שלב 3: אישור בטלוויזיה**, באותו מקום בהגדרות tvOS שבו אושר "Charles certificate". הפרופיל צריך להופיע ב-`profile list` לצד "Charles certificate". אם הוא "הועבר" ולא הופיע, כמו פרופיל ה-Global HTTP Proxy, המכשיר דחה אותו. במקרה כזה עוברים לחלופות.

**שלב 4: מעבר ל-Wi-Fi.** מנתקים את כבל ה-Ethernet, כדי ש-tvOS לא יעדיף אותו, ומוודאים שהטלוויזיה התחברה ל-SSID שבפרופיל. ה-proxy מוגדר לרשת אחת בלבד ולא חל על SSID אחר ([Telus Digital](https://www.telusdigital.com/insights/digital-experience/article/12-steps-for-setting-up-charles-proxy-with-tvos)). אם ה-proxy לא נכנס לתוקף, מאתחלים את הטלוויזיה ([lucaslegname](https://lucaslegname.github.io/mitmproxy/2020/04/10/setting-proxy-tvos.html)). ייתכן שההצמדה של Xcode תצטרך כמה שניות למצוא את הטלוויזיה בכתובת החדשה. זו הסקה, לא נבדק.

**שלב 5: אמון בתעודה.** בטלוויזיה: Settings → General → About → **Certificate Trust Settings** → Charles → Continue, עד שמופיע "Trusted" ([lucaslegname](https://lucaslegname.github.io/mitmproxy/2020/04/10/certificate-tvos.html), [Charles docs](https://www.charlesproxy.com/documentation/using-charles/ssl-certificates/)). כאן יש סיכון אמיתי. ב-tvOS 16.6 דווח שהפריט חסר, והפרופיל "לא נכנס לתוקף". הדיווח נשאר בלי תשובה ([Forum 734539](https://developer.apple.com/forums/thread/734539)). ב-iOS תעודה שהותקנה ידנית לא מקבלת אמון אוטומטית, ותעודה שהגיעה מ-Configurator או מ-MDM כן מקבלת. המאמר של Apple לא מזכיר את tvOS ([Apple Support 102390](https://support.apple.com/en-us/102390)). **לא ידוע אם tvOS מתייחס לתעודה שהותקנה דרך devicectl כ"ידנית" או כ"מנוהלת".** הבדיקה פשוטה: אם המסך חסר ו-Charles מפענח בכל זאת, התעודה קיבלה אמון אוטומטי. אם התעבורה מופיעה ב-Charles כ-CONNECT עם שגיאת SSL handshake, היא לא קיבלה.

**שלב 6: Charles.** מאשרים את בקשת החיבור הראשונה מהטלוויזיה ([developerinsider](https://developerinsider.co/setup-apple-tv-for-charles-proxy/)). ב-Proxy → SSL Proxying Settings מוסיפים את ה-hosts של FreeTV, או `*`, ומשאירים בחוץ את ה-hosts של Apple. שירותי Apple דוחים חיבורים עם TLS inspection ([Apple Platform Deployment](https://support.apple.com/guide/deployment/depf5ea47568)). לבסוף פותחים את FreeTV ומחפשים קריאות API מפוענחות.

כשמסיימים: `xcrun devicectl device profile remove` (התחביר המדויק נמצא ב-`xcrun devicectl device profile remove --help`, לא נבדק) עם ה-identifier ‏`freetv.qa.charles-wifi`. אחרי זה מחזירים את הכבל. אם ה-Mac לא מריץ Charles בזמן שהפרופיל עדיין מותקן, הטלוויזיה תאבד אינטרנט ברשת הזו.

## ארבע חלופות כשה-Wi-Fi לא מספיק

החלופות מסודרות לפי היחס בין המאמץ לסיכוי הצלחה ב-gen4. בשתיים הראשונות הטלוויזיה נשארת על Ethernet, כי tunnel של VPN פועל ברמת המכשיר ולא ברמת ממשק הרשת. tvOS 17 הוסיף תמיכה באפליקציות VPN ([MacRumors](https://www.macrumors.com/2023/06/09/apple-tv-vpn-apps-tvos-17/)), ו-`NEPacketTunnelProvider` נתמך ב-tvOS ([Apple forums 731537](https://developer.apple.com/forums/thread/731537)). **לאף אחת מהחלופות לא נמצא דיווח הצלחה עם Apple TV.**

| # | חלופה | Ethernet | תעודה בטלוויזיה | מה צריך | סיכון עיקרי |
|---|---|---|---|---|---|
| 1 | **Chute TV** → HTTP proxy ‏`<Mac IP>:8888` של Charles | כן | כן (כבר מותקנת) | אפליקציה ל-tvOS 17 ומעלה, חינם, Full Features ב-$5.99 ([App Store](https://apps.apple.com/app/id6450844707)) | מפתח לא מוכר בלי דירוגים. Charles נשאר הכלי לצפייה |
| 2 | **WG Connect** + `mitmweb --mode wireguard` | כן | כן (CA של mitmproxy) | WireGuard ב-userspace על 51820/udp, בלי הרשאות admin ([mitmproxy modes](https://docs.mitmproxy.org/stable/concepts/modes/), [WG Connect](https://apps.apple.com/app/id6760960925)) | הכלי לצפייה הוא mitmweb ולא Charles, אלא אם משרשרים upstream. צריך להתקין CA נוסף |
| 3 | **Atlantis** בבילד QA של FreeTV | כן | לא | הספרייה תומכת ב-tvOS 13 ומעלה ושולחת URLSession ל-Proxyman דרך Bonjour ([Atlantis](https://github.com/ProxymanApp/atlantis)) | תלוי בצוות הפיתוח. לא רואה AVPlayer, ‏WebKit או NWConnection |
| 4 | **ה-Mac כ-gateway** + transparent proxy (pf `rdr` → mitmproxy) | כן | כן | IP ידני בטלוויזיה, Router = ה-Mac ([mitmproxy transparent](https://docs.mitmproxy.org/stable/howto/transparent/)) | pf ב-macOS שביר, אין UDP ([mitmproxy modes](https://docs.mitmproxy.org/stable/concepts/modes/)) |

שתי אפשרויות שהן לא חלופה אמיתית ל-QA. **Instruments → HTTP Traffic** עובד ב-tvOS 15 ומעלה, אבל רק על תהליכים שנחתמו בפרופיל מפתח, כלומר לא על בילד TestFlight. הוא גם לא רואה תעבורת וידאו של AVFoundation ([Apple forums 699936](https://developer.apple.com/forums/thread/699936), [Apple docs](https://developer.apple.com/documentation/foundation/analyzing-http-traffic-with-instruments)). **Supervision** פותח את Global HTTP Proxy, אבל Prepare ב-Configurator מוחק את הטלוויזיה, וההצמדה ל-Configurator שבורה ב-gen4. לכן הדרך הזו חסומה כרגע.

## חמישה מסלולי התקנה, ורק אחד מהם עובד היום

| מסלול | מכשיר לא מפוקח | מצב ב-gen4 |
|---|---|---|
| `xcrun devicectl device profile install` + חתימת CMS | Wi-Fi ותעודות כן, Global Proxy לא | **עובד** (תעודה מותקנת) |
| תפריט Add Profile הנסתר בטלוויזיה | אותם כללים | לא נבדק. הנתיב הצפוי ב-tvOS 27 הוא Settings → General → Privacy & Security → לסמן את Share Apple TV Analytics בלי ללחוץ → Play/Pause → Add Profile → URL ישיר לקובץ. דווח עד tvOS 18.6 ([NextDNS](https://help.nextdns.io/t/35hncsv/apple-tv-and-profiles-an-easy-install), [Beta Profiles](https://betaprofiles.com/install/tvos-18/), [Apple Support](https://support.apple.com/guide/tv/adjust-privacy-settings-atvb66239fa1/tvos)) |
| Apple Configurator / `cfgutil` | התקנה שקטה נכשלת (625) | **לא עובד**: 625, וההצמדה אבדה |
| pymobiledevice3 | `install_profile` דורש אישור במכשיר. `install_profile_silent` דורש תעודת supervisor ([mobile_config.py](https://raw.githubusercontent.com/doronz88/pymobiledevice3/master/pymobiledevice3/services/mobile_config.py)) | לא נוסה. אותו שירות MCInstall, ולכן לא נותן יותר מ-devicectl |
| MDM (לא מפוקח) | יכול לשלוח Wi-Fi ו-root. תעודה מ-MDM מקבלת אמון אוטומטי ב-iOS ([102390](https://support.apple.com/en-us/102390)) | לא נוסה. ההרשמה הידנית עוברת בדרך כלל דרך Configurator, שחסום |

תפריט Add Profile שימושי כגיבוי אם devicectl יפסיק לעבוד, למשל אחרי עדכון Xcode. הוא מקבל גם קובץ `.cer` גולמי מקישור הורדה ישיר ([lucaslegname](https://lucaslegname.github.io/mitmproxy/2020/04/10/certificate-tvos.html)). הוא לא עוקף אף מגבלת supervision.

## גם עם proxy עובד, שלושה דברים יישארו מוסתרים

**Certificate pinning** חוסם כל אחד מהמסלולים שלמעלה. ב-tvOS 14, עם proxy מפרופיל, Apple TV+ עבד ורוב האפליקציות האחרות נכשלו ([Apple Community 253638357](https://discussions.apple.com/thread/253638357)). ל-tvOS אין מקבילה ל-`network_security_config`: pinning נקבע בקוד האפליקציה, ולכן ביטול שלו דורש בילד QA מצוות FreeTV. **לא נבדק אם FreeTV עושה pinning.** אם Charles מציג CONNECT ל-hosts של FreeTV ונכשל ב-handshake בזמן ש-hosts אחרים מפוענחים, זה pinning.

**QUIC/HTTP3** עובר ב-UDP, ולכן proxy HTTP ו-transparent proxy לא רואים אותו ([mitmproxy modes](https://docs.mitmproxy.org/stable/concepts/modes/)). בדרך כלל הלקוח חוזר ל-TCP כשאין proxy ל-UDP. אם תעבורה חסרה בדרך ה-gateway, חוסמים UDP 443 ב-pf. זו הסקה.

**AVPlayer ו-FairPlay:** הסגמנטים של HLS ושל ה-playlist נוצרים מחוץ ל-URLSession של האפליקציה. לכן Atlantis ו-Instruments לא רואים אותם ([Atlantis](https://github.com/ProxymanApp/atlantis), [Apple forums 699936](https://developer.apple.com/forums/thread/699936)). Proxy מערכתי כנראה כן יראה אותם, אבל זה לא אומת ב-tvOS. קריאות הרישיון (SPC/CKC) עוברות בדרך כלל דרך קוד האפליקציה, ולכן נראות. התוכן עצמו נשאר מוצפן ב-FairPlay גם כשהבקשה גלויה.

## מסקנה

היום הוכח ש-devicectl עם חתימת CMS מתקין פרופילים ב-Apple TV לא מפוקח, בלי Configurator ובלי למחוק את המכשיר. זה הופך את השאלה "איך מתקינים" לשאלה "איזה payload tvOS מקבל". התשובה לשאלה הזו מתועדת אצל Apple, והיא Wi-Fi ולא Global HTTP Proxy. לכן הניסוי הבא קצר: פרופיל Wi-Fi אחד, כבל מנותק, ובדיקה של Certificate Trust Settings. התוצאה שלו תכריע גם את השאלה הפתוחה החשובה ביותר: האם תעודה שהותקנה דרך devicectl מקבלת אמון אוטומטי.

אם ה-proxy עובד אבל FreeTV לא מפוענח, הבעיה היא pinning, ושום טריק ברשת לא יעזור. הפתרון הוא לבקש מצוות FreeTV בילד QA ב-TestFlight בלי pinning, ואפשר באותה בקשה להוסיף Atlantis מאחורי flag. בילד כזה פותר את הבעיה בכל המסלולים, גם על Ethernet. הוא גם מוריד את התלות ב-Wi-Fi ובמסך אמון שאולי כבר לא קיים ב-tvOS 27.
