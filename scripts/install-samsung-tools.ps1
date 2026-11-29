# Installs the parts of Samsung's Tizen Studio that QA Tool uses - the `tizen` CLI with its Java, sdb
# and the certificate tools (signing and installing an app on a Samsung TV), Device Manager and
# Certificate Manager - and nothing else. The Windows setup program runs this after copying QA Tool's
# files (installer-hooks.nsh), so nothing has to be installed by hand afterwards.
#
# Not Samsung's Tizen Studio installer: that one installs 51 packages (422 MB, platform files for
# phones and watches, a package manager, licence PDFs...), takes about 3 minutes and then never exits
# by itself. This takes the 10 packages QA Tool needs straight from Samsung's package list - the same
# list and zips the installer uses, each checked against the SHA256 the list gives - downloads them
# all at once and unpacks each zip's `data` folder into the Tizen Studio folder, which is all the
# installer does with them. About 290 MB to download; 69 s on 2026-11-29 instead of about 5 minutes.
#
# Everything goes INTO QA Tool's own folder (<install dir>\tizen-studio, with Samsung's data folder
# <install dir>\tizen-studio-data beside it), so uninstalling QA Tool removes it all.
#
# Samsung's licence does not allow redistributing the SDK, so the files are not inside QA Tool's
# installer: they are downloaded from download.tizen.org onto this PC (the setup asked the user to
# accept Samsung's licence first).
#
# Progress: every output line is "[ 42%] text" for the setup's log, and with -Gui a small window of
# its own shows two progress bars (see Show-ProgressWindow).
# Exit code 0 = installed (or already there), 1 = failed.
#
# Usage:  powershell -ExecutionPolicy Bypass -File install-samsung-tools.ps1 [-Dir <folder>] [-Gui]

param(
    [string]$Dir = (Join-Path $PSScriptRoot "tizen-studio"),
    [switch]$Gui
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$PkgBase = "https://download.tizen.org/sdk/tizenstudio/official"
$Work    = Join-Path $env:TEMP "qa-tool-tizen-setup"

# What QA Tool uses, by Samsung's package name. new-common-cli is the `tizen` CLI; it needs the five
# after it (its Install-dependency line in the package list). `tizen package -t wgt` also needs
# new-web-cli - without it signing fails with NoClassDefFoundError org/tizen/core/gputil/XMLUtil
# (gputil.jar is in new-web-cli). Signing a WGT with exactly this set was checked on 2026-11-29.
$Packages = @(
    "embedded-java",                # the Java everything below runs on
    "new-common-cli",               # tizen.bat: install, security profiles
    "new-web-cli",                  # tizen package -t wgt (signing a WGT)
    "sdb",                          # tools\sdb.exe, which `tizen install` connects through
    "certificate-generator",
    "certificate-encryptor",
    "sdk-utils",
    "sdk-utils-core",
    "device-manager-product",       # Device Manager
    "certificate-manager-product"   # Certificate Manager
)

# --- progress -----------------------------------------------------------------------------------

# With -Gui (the setup program passes it unless it runs silently) a small window of its own shows two
# progress bars: the whole Samsung install, and the step in progress (download, unpack), with a line
# of text. It is deliberately a separate window: the setup's own window cannot be touched from here -
# its progress bar belongs to a thread that is busy waiting for this script, and sending it a message
# makes both wait for each other for ever (seen 2026-11-29: the setup froze solid).
$script:Form = $null

function Show-ProgressWindow {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    [Windows.Forms.Application]::EnableVisualStyles()
    $f = New-Object Windows.Forms.Form
    $f.Text = "QA Tool Setup - Samsung tools"
    $f.StartPosition = "CenterScreen"
    $f.ClientSize = New-Object Drawing.Size(540, 200)
    $f.FormBorderStyle = "FixedDialog"
    $f.ControlBox = $false
    $f.MaximizeBox = $false
    $f.MinimizeBox = $false
    $f.TopMost = $true
    $f.Font = New-Object Drawing.Font("Segoe UI", 9)

    $title = New-Object Windows.Forms.Label
    $title.Text = "Installing Samsung's Tizen tools"
    $title.Font = New-Object Drawing.Font("Segoe UI", 11, [Drawing.FontStyle]::Bold)
    $title.SetBounds(20, 14, 500, 24)

    $status = New-Object Windows.Forms.Label
    $status.Text = "Starting..."
    $status.SetBounds(20, 44, 500, 20)

    $overallLabel = New-Object Windows.Forms.Label
    $overallLabel.Text = "Overall"
    $overallLabel.SetBounds(20, 76, 500, 18)
    $overall = New-Object Windows.Forms.ProgressBar
    $overall.Maximum = 100
    $overall.SetBounds(20, 96, 500, 20)

    $stepLabel = New-Object Windows.Forms.Label
    $stepLabel.Text = "Current step"
    $stepLabel.SetBounds(20, 126, 500, 18)
    $step = New-Object Windows.Forms.ProgressBar
    $step.Maximum = 100
    $step.SetBounds(20, 146, 500, 20)

    $f.Controls.AddRange(@($title, $status, $overallLabel, $overall, $stepLabel, $step))
    $f.Show()
    # The setup starts this script hidden (no console), and Windows applies "hidden" to the first
    # window a hidden-started process shows. Showing it a second time is honoured, so do that.
    Add-Type -Namespace QA -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);'
    [void][QA.Win]::ShowWindow($f.Handle, 5)
    $f.Activate()
    [Windows.Forms.Application]::DoEvents()
    $script:Form = @{ Form = $f; Status = $status; Overall = $overall; Step = $step }
}

# Lets the window repaint and answer Windows; called wherever this script waits or loops.
function Pump { if ($script:Form) { [Windows.Forms.Application]::DoEvents() } }

function Wait-Pumping([int]$Milliseconds) {
    $until = (Get-Date).AddMilliseconds($Milliseconds)
    while ((Get-Date) -lt $until) { Pump; Start-Sleep -Milliseconds 50 }
}

# $Percent is the whole install, $Sub the step in progress (0-100; -1 leaves the second bar as it is).
function Step([int]$Percent, [string]$Text, [int]$Sub = -1) {
    if ($Percent -gt 100) { $Percent = 100 }
    # The window is refreshed every call; the log only gets a line when the text changes.
    if ($Text -ne $script:LastText) { Write-Host ("[{0,3}%] {1}" -f $Percent, $Text); $script:LastText = $Text }
    if ($script:Form) {
        $script:Form.Status.Text = $Text
        $script:Form.Overall.Value = $Percent
        if ($Sub -ge 0) { $script:Form.Step.Value = [Math]::Max(0, [Math]::Min(100, $Sub)) }
        Pump
    }
}

# --- Samsung's package list -----------------------------------------------------------------------

# Name -> @{ Path; Sha; Size } for the packages asked for, from Samsung's package list.
function Get-PackageInfo([string[]]$Names) {
    $Raw  = (Invoke-WebRequest -Uri "$PkgBase/pkg_list_windows-64" -UseBasicParsing).Content
    # Served without a text content type, so Windows PowerShell hands back bytes.
    $List = if ($Raw -is [byte[]]) { [Text.Encoding]::UTF8.GetString($Raw) } else { [string]$Raw }
    $Info = @{}
    foreach ($Block in ($List -split "(?:\r?\n){2,}")) {
        $Name = [regex]::Match($Block, "(?m)^Package : (\S+)\s*$").Groups[1].Value
        if (-not $Name -or $Names -notcontains $Name) { continue }
        $Path = [regex]::Match($Block, "(?m)^Path : (\S+)").Groups[1].Value
        $Sha  = [regex]::Match($Block, "(?m)^SHA256 : ([0-9a-fA-F]{64})").Groups[1].Value
        $Size = [regex]::Match($Block, "(?m)^Size : (\d+)").Groups[1].Value
        if (-not $Path -or -not $Sha) { throw "Samsung's package list has no file or checksum for $Name." }
        $Info[$Name] = @{ Path = $Path; Sha = $Sha.ToUpper(); Size = [long]("0$Size") }
    }
    # Only when sdb has to be downloaded (see Install-Packages): pinned to 4.2.25, whose sdb.exe is the
    # one QA Tool bundles, not the list's newest 4.2.36, which Smart App Control blocked here.
    if ($Names -contains "sdb") {
        $Info["sdb"] = @{ Path = "/binary/sdb_4.2.25_windows-64.zip"; Sha = "CAE1EE2E54F610B6C21BE3ECC9A94F9A41EEE651FA19A581AD22F309AB24A274"; Size = 1892988 }
    }
    foreach ($Name in $Names) { if (-not $Info.ContainsKey($Name)) { throw "$Name is not in Samsung's package list." } }
    return $Info
}

# --- install ------------------------------------------------------------------------------------

function Install-Packages([int]$From, [int]$To) {
    # sdb is not downloaded when QA Tool's own copy is here (the setup puts sdb.exe next to this
    # script): Samsung's sdb 4.2.25 package holds that very sdb.exe, byte for byte, plus a console
    # colouring helper nobody needs - and the corporate web gateway answered its download with
    # "Web Page Blocked" (403), having let the same file through an hour before (2026-11-29).
    $Bundled = Join-Path $PSScriptRoot "sdb.exe"
    $Wanted  = if (Test-Path $Bundled) { @($Packages | Where-Object { $_ -ne "sdb" }) } else { $Packages }

    Step $From "Looking up Samsung's packages" 0
    $Info  = Get-PackageInfo $Wanted
    $Total = ($Wanted | ForEach-Object { $Info[$_].Size } | Measure-Object -Sum).Sum
    New-Item -ItemType Directory -Force -Path $Work | Out-Null

    # Several downloads at once fill the line better than one after another; at most four at a time,
    # and a failed one is tried again, up to three times.
    $DownloadEnd = $From + [int](($To - $From) * 0.75)
    $Jobs = foreach ($Name in $Wanted) {
        @{ Name = $Name; Zip = (Join-Path $Work "$Name.zip"); Url = "$PkgBase$($Info[$Name].Path)"; Client = $null; Task = $null; Tries = 0; Done = $false }
    }
    $Started = Get-Date
    while (@($Jobs | Where-Object { -not $_.Done }).Count -gt 0) {
        if (((Get-Date) - $Started).TotalMinutes -gt 30) { throw "Downloading Samsung's packages took longer than 30 minutes." }
        foreach ($Job in $Jobs) {
            if ($Job.Task -and $Job.Task.IsCompleted) {
                $Job.Client.Dispose()
                if (-not $Job.Task.IsFaulted) { $Job.Done = $true }
                elseif ($Job.Tries -ge 3) { throw "Downloading $($Job.Name) failed: $($Job.Task.Exception.InnerException.Message)" }
                else { Write-Host "Download of $($Job.Name) failed ($($Job.Task.Exception.InnerException.Message)); trying again." }
                $Job.Task = $null
            }
        }
        $Running = @($Jobs | Where-Object { $_.Task }).Count
        foreach ($Job in $Jobs) {
            if ($Running -ge 4) { break }
            if ($Job.Done -or $Job.Task) { continue }
            Remove-Item -Force $Job.Zip -ErrorAction SilentlyContinue
            $Job.Tries++
            $Job.Client = New-Object Net.WebClient
            $Job.Task = $Job.Client.DownloadFileTaskAsync($Job.Url, $Job.Zip)
            $Running++
        }
        # The size is read through a handle: the folder listing (Get-Item) shows the size of a file
        # that is still being written only now and then, so progress would stall.
        $Have = 0
        foreach ($Job in $Jobs) {
            try {
                $h = [IO.File]::Open($Job.Zip, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
                $Have += $h.Length
                $h.Dispose()
            } catch { }
        }
        $Share = if ($Total -gt 0) { [Math]::Min(1.0, $Have / $Total) } else { 0 }
        Step ($From + 1 + [int](($DownloadEnd - $From - 1) * $Share)) ("Downloading Samsung's Tizen tools: {0} of {1} MB" -f [int]($Have / 1MB), [int]($Total / 1MB)) ([int](100 * $Share))
        Wait-Pumping 500
    }
    Step $DownloadEnd "Downloaded Samsung's Tizen tools" 100

    # Check, then unpack. Each zip holds a `data` folder laid out like the Tizen Studio folder.
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $i = 0
    foreach ($Job in $Jobs) {
        $i++
        $Done = $DownloadEnd + [int](($To - $DownloadEnd) * ($i - 1) / $Jobs.Count)
        Step $Done "Installing $($Job.Name)" ([int](100 * ($i - 1) / $Jobs.Count))
        if ((Get-FileHash $Job.Zip -Algorithm SHA256).Hash -ne $Info[$Job.Name].Sha) { throw "$($Job.Name) does not match the checksum in Samsung's package list." }
        # tar, not Expand-Archive: some paths inside are longer than Windows PowerShell 5.1 copes with.
        & "$env:SystemRoot\System32\tar.exe" -xf $Job.Zip -C $Dir --strip-components=1 data
        if ($LASTEXITCODE -ne 0) { throw "$($Job.Name) could not be unpacked into $Dir." }
        Remove-Item -Force $Job.Zip -ErrorAction SilentlyContinue
        Pump
    }
    if ($Wanted -notcontains "sdb") {
        New-Item -ItemType Directory -Force -Path (Join-Path $Dir "tools") | Out-Null
        Copy-Item -Force $Bundled (Join-Path $Dir "tools\sdb.exe")
    }
}

# What Samsung's installer writes after unpacking: sdk.info, which tizen.bat, Device Manager and
# Certificate Manager read to find the install and the data folder (profiles, logs).
function Write-SdkInfo {
    $DataDir = Join-Path (Split-Path $Dir -Parent) "tizen-studio-data"
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    Set-Content -Path (Join-Path $Dir "sdk.info") -Encoding ASCII -Value @(
        "TIZEN_SDK_INSTALLED_PATH=$Dir",
        "TIZEN_SDK_DATA_PATH=$DataDir"
    )
    return $DataDir
}

# Certificate Manager's eclipse.ini asks the JVM for `--add-modules=ALL-SYSTEM`, an option only Java 9+
# knows. Samsung's Java is 8, which refuses it ("Could not create the Java Virtual Machine"). QA Tool
# starts Certificate Manager without that option; this keeps Certificate Manager's own .exe working.
function Repair-CertificateManagerIni {
    $Ini = Join-Path $Dir "tools\certificate-manager\eclipse.ini"
    if (Test-Path $Ini) {
        $Lines = Get-Content $Ini | Where-Object { $_.Trim() -ne "--add-modules=ALL-SYSTEM" }
        Set-Content -Path $Ini -Value $Lines -Encoding ASCII
    }
}

# The setup runs elevated, and Program Files is writable only by administrators, but QA Tool and
# Samsung's tools run as the normal user and write in two places: Samsung's data folder (certificate
# profiles, logs) and Certificate Manager's folder (its workspace and lock file). Only those are
# opened up - never the programs.
function Set-Permissions([string]$DataDir) {
    foreach ($Folder in @($DataDir, (Join-Path $Dir "tools\certificate-manager"))) {
        if (Test-Path $Folder) { & icacls.exe $Folder /grant "*S-1-5-32-545:(OI)(CI)M" /T /C /Q | Out-Null }
    }
}

# --- main ---------------------------------------------------------------------------------------

try {
    if ($Gui) { Show-ProgressWindow }
    Step 1 "Preparing the Samsung tools install" 0

    # Tizen Studio cannot live in a path with spaces: tizen.bat leaves its classpath and the sdk.info
    # path unquoted and fails with "The system cannot find the file C:\Program." (seen 2026-11-29). QA
    # Tool is in Program Files, which always has a space, so the tools are installed through the
    # folder's Windows short name (C:\PROGRA~1\QATOOL~1\tizen-studio) - the same folder, spelled
    # without spaces. QA Tool refers to it the same way (bundled_studio_dir in samsung_tizen.rs).
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $Dir = (New-Object -ComObject Scripting.FileSystemObject).GetFolder($Dir).ShortPath
    if ($Dir -match " ") { throw "Windows has no short name for $Dir (8.3 names are turned off on this drive), and Tizen Studio does not work from a folder whose path has spaces." }

    $Tizen = Join-Path $Dir "tools\ide\bin\tizen.bat"
    $Ready = (Test-Path $Tizen) -and (Test-Path (Join-Path $Dir "tools\certificate-manager\plugins")) -and (Test-Path (Join-Path $Dir "tools\device-manager"))
    if ($Ready) {
        Step 90 "Samsung's Tizen tools are already installed in $Dir" 100
    } else {
        Install-Packages 2 90
    }
    Step 92 "Setting up" 0
    $DataDir = Write-SdkInfo
    Repair-CertificateManagerIni
    Set-Permissions $DataDir

    Step 96 "Checking the Tizen CLI" 50
    $Out = (& $Tizen version 2>&1 | Select-Object -First 1)
    if ("$Out" -notmatch "Tizen CLI") { throw "The Tizen CLI was installed but does not run: $Out" }
    Step 100 "Samsung's Tizen tools are installed ($Out)" 100
    exit 0
} catch {
    Write-Host "The Samsung tools were not installed: $($_.Exception.Message)"
    Write-Host "Run the QA Tool setup again to retry."
    exit 1
} finally {
    if ($script:Form) { $script:Form.Form.Close(); $script:Form.Form.Dispose() }
    Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
}
