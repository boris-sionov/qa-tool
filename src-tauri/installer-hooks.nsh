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

  ; 2. The parts of Samsung's Tizen Studio QA Tool uses: the tizen CLI with its Java, sdb and the
  ;    certificate tools, Device Manager and Certificate Manager (10 packages, not the whole SDK).
  ;    They go into QA Tool's own folder ($INSTDIR\tizen-studio), so uninstalling QA Tool removes them
  ;    too (see the uninstall hook). Samsung's licence forbids redistributing them, so the script
  ;    downloads them from Samsung onto this PC. Choosing Yes accepts Samsung's licence, so it is asked —
  ;    a silent install (/S) counts as Yes. Failing does not fail the setup: running it again retries.
  ${If} ${FileExists} "$INSTDIR\install-samsung-tools.ps1"
    MessageBox MB_YESNO|MB_ICONQUESTION "QA Tool needs Samsung's Tizen tools to install apps on Samsung TVs (about 290 MB, downloaded from Samsung, installed inside QA Tool's own folder).$\r$\n$\r$\nInstall them now? It takes a minute or two; a small window shows the progress.$\r$\n$\r$\nChoosing Yes accepts Samsung's Tizen SDK licence." /SD IDYES IDNO samsung_tools_skipped
    DetailPrint "Installing Samsung's Tizen tools (a minute or two)..."

    ; The script opens a small window of its own with two progress bars (the whole Samsung install and
    ; the step in progress) and a line of text. It is not drawn into this window: the bar here belongs to
    ; a thread that waits for the script, and a message sent to it from the script froze the setup.
    ; A silent install (/S) has no one to look at it, so it gets no window.
    Push $R0
    StrCpy $R0 "-Gui"
    IfSilent 0 +2
    StrCpy $R0 ""
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\install-samsung-tools.ps1" -Dir "$INSTDIR\tizen-studio" $R0'
    Pop $0
    Pop $R0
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
  ; The tizen CLI starts its own copy, tizen-studio\tools\sdb.exe, when it installs on a TV — without
  ; a rule for it Windows asked "allow sdb?" the first time (seen 2026-11-29).
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (Samsung sdb.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="QA Tool (Samsung sdb.exe)" dir=in action=allow program="$INSTDIR\tizen-studio\tools\sdb.exe" enable=yes profile=any remoteip=LocalSubnet'
  Pop $0
  DetailPrint "Windows Firewall rules added (last code $0)"
!macroend

; Uninstall, first: Samsung's tools were installed into QA Tool's folder by the setup, which does not
; know their files, so the folder would be left behind (and keep QA Tool's folder from being removed).
; Deleting them is what "uninstall QA Tool" means here, including Samsung's data folder next to
; them (certificate profiles, logs). Their programs are closed first, since a running Java holds files.
!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Removing Samsung's Tizen tools..."
  ; Only programs that run from inside the Samsung folder — another Java program is left alone. QA Tool
  ; starts them through the folder's short name (C:\PROGRA~1\QATOOL~1\tizen-studio, since Tizen Studio
  ; cannot run from a path with spaces), and Windows then reports that spelling, so both are matched.
  ; The path comes from WMI, not Get-Process: the uninstaller is 32-bit, so this is the 32-bit
  ; PowerShell, which sees no path for a 64-bit process like Samsung's javaw.exe — the first version
  ; matched nothing, and the folder stayed behind with the tools still open (2026-11-29).
  Push $R1
  GetFullPathName /SHORT $R1 "$INSTDIR\tizen-studio"
  nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and ($$_.ExecutablePath -like $\'$INSTDIR\tizen-studio\*$\' -or $$_.ExecutablePath -like $\'$R1\*$\') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }"'
  Pop $0
  Pop $R1
  Sleep 1000
  RMDir /r "$INSTDIR\tizen-studio"
  RMDir /r "$INSTDIR\tizen-studio-data"
!macroend

; Uninstall, last: take the firewall rules back out, so nothing of QA Tool is left in Windows.
!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (qa-tool.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (adb.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (sdb.exe)"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall delete rule name="QA Tool (Samsung sdb.exe)"'
  Pop $0
!macroend
