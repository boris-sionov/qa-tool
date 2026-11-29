# Installs Samsung's Tizen Studio command-line tools â€” the `tizen` CLI, its own Java and sdb, which
# QA Tool's signed install on Samsung TVs runs. The Windows setup program runs this after copying
# QA Tool's files (installer-hooks.nsh), so nothing has to be installed by hand afterwards.
#
# Samsung's licence does not allow redistributing the SDK, so the files are not inside QA Tool's
# installer: this downloads Samsung's own installer from download.tizen.org onto this PC and runs it
# with --accept-license (the setup asked the user to accept the licence first).
#
# Output is plain lines, which the setup program shows in its details list. Exit code 0 = installed
# (or already there), 1 = failed.
#
# Usage:  powershell -ExecutionPolicy Bypass -File install-samsung-tools.ps1 [-Dir C:\tizen-studio]

param([string]$Dir = "C:\tizen-studio")

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Version = "6.1"
$File    = "web-cli_Tizen_Studio_${Version}_windows-64.exe"
$Url     = "https://download.tizen.org/sdk/Installer/tizen-studio_$Version/$File"
$Tizen   = Join-Path $Dir "tools\ide\bin\tizen.bat"
$Work    = Join-Path $env:TEMP "qa-tool-tizen-setup"

function Say($Message) { Write-Host $Message }

# Certificate Manager (the window that creates and edits certificate profiles). Samsung's package
# manager would pull it with ~2 GB of other packages and fails behind a corporate proxy, so it is
# fetched the way the package manager does it, minus the rest: the package list names the zip and its
# SHA256, and the zip's `data` folder is copied into the Tizen Studio folder. ~90 MB.
function Install-CertificateManager {
    $Exe = Join-Path $Dir "tools\certificate-manager\eclipse.exe"
    if (Test-Path $Exe) { Say "Certificate Manager is already installed."; return }

    $Base = "https://download.tizen.org/sdk/tizenstudio/official"
    Say "Looking up Certificate Manager in Samsung's package list ..."
    $Raw   = (Invoke-WebRequest -Uri "$Base/pkg_list_windows-64" -UseBasicParsing).Content
    # Served without a text content type, so Windows PowerShell hands back bytes.
    $List  = if ($Raw -is [byte[]]) { [Text.Encoding]::UTF8.GetString($Raw) } else { [string]$Raw }
    $Block = ($List -split "(?:\r?\n){2,}") | Where-Object { $_ -match "(?m)^Package : certificate-manager-product\s*$" } | Select-Object -First 1
    if (-not $Block) { throw "certificate-manager-product is not in Samsung's package list." }
    $Path = [regex]::Match($Block, "(?m)^Path : (\S+)").Groups[1].Value
    $Sha  = [regex]::Match($Block, "(?m)^SHA256 : ([0-9a-fA-F]{64})").Groups[1].Value
    if (-not $Path -or -not $Sha) { throw "Samsung's package list has no path or checksum for Certificate Manager." }

    New-Item -ItemType Directory -Force -Path $Work | Out-Null
    $Zip = Join-Path $Work "certificate-manager.zip"
    Say "Downloading Certificate Manager ($(Split-Path $Path -Leaf)) ..."
    Invoke-WebRequest -Uri "$Base$Path" -OutFile $Zip -UseBasicParsing
    if ((Get-FileHash $Zip -Algorithm SHA256).Hash -ne $Sha.ToUpper()) { throw "The Certificate Manager download does not match Samsung's checksum." }

    Say "Installing Certificate Manager into $Dir ..."
    # tar, not Expand-Archive: some paths inside are longer than Windows PowerShell 5.1 copes with.
    & "$env:SystemRoot\System32\tar.exe" -xf $Zip -C $Dir --strip-components=1 data
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Exe)) { throw "Certificate Manager could not be unpacked into $Dir." }

    # Its eclipse.ini asks the JVM for `--add-modules=ALL-SYSTEM`, an option only Java 9+ knows. The
    # Tizen JDK it runs on is Java 8, which refuses it ("Could not create the Java Virtual Machine"), so
    # the window never opens. The option is meaningless for Java 8, so it is dropped.
    $Ini = Join-Path $Dir "tools\certificate-manager\eclipse.ini"
    if (Test-Path $Ini) {
        $Lines = Get-Content $Ini | Where-Object { $_.Trim() -ne "--add-modules=ALL-SYSTEM" }
        Set-Content -Path $Ini -Value $Lines -Encoding ASCII
    }
    Say "Certificate Manager installed."
}

if (Test-Path $Tizen) {
    Say "Tizen Studio is already installed in $Dir."
    try { Install-CertificateManager; exit 0 }
    catch { Say "Certificate Manager was not installed: $($_.Exception.Message)"; exit 1 }
    finally { Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue }
}

try {
    New-Item -ItemType Directory -Force -Path $Work | Out-Null
    $Exe = Join-Path $Work $File

    Say "Downloading $File from Samsung ..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $Response = [Net.HttpWebRequest]::Create($Url).GetResponse()
    $Total    = $Response.ContentLength
    $In       = $Response.GetResponseStream()
    $Out      = [IO.File]::Create("$Exe.part")
    $Buffer   = New-Object byte[] 262144
    $Done     = 0
    $NextStep = 10
    while (($Read = $In.Read($Buffer, 0, $Buffer.Length)) -gt 0) {
        $Out.Write($Buffer, 0, $Read)
        $Done += $Read
        if ($Total -gt 0 -and [int](100 * $Done / $Total) -ge $NextStep) {
            Say ("  downloaded {0}% ({1} of {2} MB)" -f $NextStep, [int]($Done / 1MB), [int]($Total / 1MB))
            $NextStep += 10
        }
    }
    $Out.Close(); $In.Close(); $Response.Close()
    if ($Total -gt 0 -and $Done -ne $Total) { throw "The download is incomplete ($Done of $Total bytes)." }
    Move-Item -Force "$Exe.part" $Exe

    Say "Installing the Tizen Studio command-line tools into $Dir (about 3 minutes) ..."
    # Not -Wait: run from a hidden window, Samsung's installer finishes copying (about a minute) and
    # then never exits â€” its Java process idles forever (seen 2026-11-29: 9 minutes at 0% CPU with the
    # files complete). So this watches the folder instead: once the tools are there and the folder has
    # stopped growing for a minute, the install is done and the leftover process is closed.
    $Info      = Join-Path $Dir "sdk.info"
    $Installer = Start-Process -FilePath $Exe -ArgumentList "--accept-license", $Dir -PassThru -WindowStyle Hidden
    $Started   = Get-Date
    $LastSize  = -1
    $StableAt  = $null
    $Closed    = $false
    while (-not $Installer.HasExited) {
        Start-Sleep -Seconds 5
        if (((Get-Date) - $Started).TotalMinutes -gt 15) {
            & taskkill.exe /T /F /PID $Installer.Id | Out-Null
            throw "Samsung's installer did not finish within 15 minutes."
        }
        if ((Test-Path $Tizen) -and (Test-Path $Info)) {
            $Size = (Get-ChildItem $Dir -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
            if ($Size -ne $LastSize) { $LastSize = $Size; $StableAt = $null }
            elseif (-not $StableAt) { $StableAt = Get-Date }
            elseif (((Get-Date) - $StableAt).TotalSeconds -ge 60) {
                Say "The files are in place; closing Samsung's installer, which does not exit by itself."
                & taskkill.exe /T /F /PID $Installer.Id | Out-Null
                $Closed = $true
                break
            }
        }
    }
    if (-not $Closed -and $Installer.ExitCode -ne 0) { throw "Samsung's installer failed (exit code $($Installer.ExitCode))." }
    if (-not (Test-Path $Tizen)) { throw "Samsung's installer finished but $Tizen is missing." }
    $Version = (& $Tizen version 2>&1 | Select-Object -First 1)
    if ("$Version" -notmatch "Tizen CLI") { throw "The Tizen CLI was installed but does not run: $Version" }
    Say "Tizen CLI works: $Version"

    # The installer runs elevated and creates the data folder (certificate profiles, logs) with
    # administrator-only write rights. QA Tool runs as the normal user and signs with profiles there.
    $DataDir = "C:\tizen-studio-data"
    $Info = Join-Path $Dir "sdk.info"
    if (Test-Path $Info) {
        $Line = Get-Content $Info | Where-Object { $_ -like "TIZEN_SDK_DATA_PATH=*" } | Select-Object -First 1
        if ($Line) { $DataDir = ($Line -split "=", 2)[1].Trim() }
    }
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    & icacls.exe $DataDir /grant "*S-1-5-32-545:(OI)(CI)M" /T /C /Q | Out-Null

    Say "Tizen Studio command-line tools installed."
    Install-CertificateManager
    exit 0
} catch {
    Say "The Samsung tools were not installed: $($_.Exception.Message)"
    Say "QA Tool can retry it later: Samsung > Requirements > Install it for me."
    exit 1
} finally {
    Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
}
