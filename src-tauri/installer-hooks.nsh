; Extra steps of the Windows (NSIS) installer, wired in by bundle.windows.nsis.installerHooks in
; tauri.windows.conf.json. The goal: after setup finishes, everything QA Tool needs is on the PC —
; nothing to install by hand, as with Android (adb ships inside) and LG.
;
; The installer is per-machine, so it runs elevated and neither step below raises another prompt.

!macro NSIS_HOOK_POSTINSTALL
  ; 1. The Visual C++ 2013 runtime that Tizen Studio's Device Manager needs (it dies with
  ;    "MSVCR120.dll was not found" without it). Device Manager and sdb.exe are 32-bit programs, so the
  ;    x86 runtime is the one that matters — the x64 one does not help them; both are installed.
  ;    Microsoft's packages ship inside this installer. Silent, and harmless when the runtime or a
  ;    newer one is already there (code 1638).
  ${If} ${FileExists} "$INSTDIR\vcredist_x86.exe"
    DetailPrint "Installing the Microsoft Visual C++ 2013 runtime, 32-bit (needed by Samsung Device Manager)..."
    ExecWait '"$INSTDIR\vcredist_x86.exe" /install /quiet /norestart' $0
    DetailPrint "Visual C++ 2013 runtime (x86): finished with code $0"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\vcredist_x64.exe"
    DetailPrint "Installing the Microsoft Visual C++ 2013 runtime, 64-bit..."
    ExecWait '"$INSTDIR\vcredist_x64.exe" /install /quiet /norestart' $0
    DetailPrint "Visual C++ 2013 runtime (x64): finished with code $0"
  ${EndIf}

  ; 2. Samsung's Tizen Studio command-line tools (the tizen CLI, its Java and sdb), which signing and
  ;    installing an app on a Samsung TV runs. Samsung's licence forbids redistributing them, so the
  ;    script downloads them from Samsung onto this PC. Choosing Yes accepts Samsung's licence, so it
  ;    is asked — a silent install (/S) counts as Yes. Failing does not fail the setup: QA Tool can
  ;    retry from Samsung > Requirements.
  ${If} ${FileExists} "$INSTDIR\install-samsung-tools.ps1"
    MessageBox MB_YESNO|MB_ICONQUESTION "QA Tool needs Samsung's Tizen Studio command-line tools to install apps on Samsung TVs (about 280 MB, downloaded from Samsung, installed into C:\tizen-studio).$\r$\n$\r$\nInstall them now?$\r$\n$\r$\nChoosing Yes accepts Samsung's Tizen SDK licence." /SD IDYES IDNO samsung_tools_skipped
    DetailPrint "Installing Samsung's Tizen Studio command-line tools (takes a few minutes)..."
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\install-samsung-tools.ps1"'
    Pop $0
    DetailPrint "Samsung tools: finished with code $0"
    samsung_tools_skipped:
  ${EndIf}

  ; 3. Windows Firewall: adb, sdb and QA Tool listen for connections (adb's server, the TV's reverse
  ;    tunnel, the VIDAA inspector), and without a rule Windows stops the user mid-work with
  ;    "Do you want to allow public and private networks to access this app?". Approved here
  ;    instead, only for the local network (never the internet side). Old rules go first so a
  ;    reinstall does not pile up duplicates.
  DetailPrint "Allowing QA Tool through Windows Firewall (local network only)..."
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (qa-tool.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (adb.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (sdb.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="QA Tool (qa-tool.exe)" dir=in action=allow program="$INSTDIR\qa-tool.exe" enable=yes profile=any remoteip=LocalSubnet'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="QA Tool (adb.exe)" dir=in action=allow program="$INSTDIR\adb.exe" enable=yes profile=any remoteip=LocalSubnet'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="QA Tool (sdb.exe)" dir=in action=allow program="$INSTDIR\sdb.exe" enable=yes profile=any remoteip=LocalSubnet'
  Pop $0
  DetailPrint "Windows Firewall rules added (last code $0)"
!macroend

; Uninstall: take the firewall rules back out, so nothing of QA Tool is left in Windows.
!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (qa-tool.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (adb.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (sdb.exe)"'
  Pop $0
!macroend
