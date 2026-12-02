# Download Microsoft's Visual C++ 2013 Redistributables (x86 and x64) into src-tauri/binaries/ so the
# Windows installer can carry them. Tizen Studio's Device Manager and sdb.exe are 32-bit programs built
# with Visual C++ 2013 and will not start on a PC without the x86 runtime ("The code execution cannot
# proceed because MSVCR120.dll was not found"); the x64 one is installed too for 64-bit tools.
# Microsoft allows redistributing these packages; the installer runs them silently.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\download-vcredist.ps1

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BinDir    = Join-Path $ScriptDir "..\src-tauri\binaries"

# The packages winget's Microsoft.VCRedist.2013.x64 / .x86 manifests point at (version 12.0.40664.0).
$Packages = @(
    @{ File = "vcredist_x64.exe"; Url = "https://download.visualstudio.microsoft.com/download/pr/10912041/cee5d6bca2ddbcd039da727bf4acb48a/vcredist_x64.exe" },
    @{ File = "vcredist_x86.exe"; Url = "https://download.visualstudio.microsoft.com/download/pr/10912113/5da66ddebb0ad32ebd4b922fd82e8e25/vcredist_x86.exe" }
)

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

foreach ($Package in $Packages) {
    $Dst = Join-Path $BinDir $Package.File
    Write-Host "Downloading $($Package.File) from $($Package.Url) ..."
    Invoke-WebRequest -Uri $Package.Url -OutFile $Dst -UseBasicParsing

    # Never bundle something that is not Microsoft's: the file must carry a valid Microsoft signature.
    $Sig = Get-AuthenticodeSignature -FilePath $Dst
    if ($Sig.Status -ne "Valid" -or $Sig.SignerCertificate.Subject -notmatch "O=Microsoft Corporation") {
        Remove-Item -Force $Dst
        throw "$($Package.File) is not validly signed by Microsoft (status: $($Sig.Status)); deleted."
    }
    Write-Host "  placed at $Dst"
}

Write-Host ""
Write-Host "Done! Visual C++ 2013 runtimes (x86 and x64) are in $BinDir"
