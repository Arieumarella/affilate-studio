# Kemas worker-windows menjadi ZIP ringan untuk laptop istri (tanpa node_modules/chrome_profile/raw_videos/secret)
param(
    [string]$OutputZip = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$WorkerDir = Join-Path $RepoRoot "worker-windows"
$OutDir = Join-Path $RepoRoot "dist-packages"
if ([string]::IsNullOrWhiteSpace($OutputZip)) {
    $OutputZip = Join-Path $OutDir "affiliate-worker-windows.zip"
}

Write-Host "[1/3] Compile TypeScript worker-windows -> dist/..."
npm --prefix $WorkerDir run build
if ($LASTEXITCODE -ne 0) { throw "Build worker-windows gagal" }

$StageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("affiliate-worker-pack-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

try {
    Write-Host "[2/3] Menyalin file paket wajib..."
    $RequiredFiles = @(
        "package.json",
        "package-lock.json",
        "start-worker.bat",
        "login-sekali.bat",
        "login-gflow.bat",
        "login-gemini.bat"
    )
    foreach ($file in $RequiredFiles) {
        $src = Join-Path $WorkerDir $file
        if (-not (Test-Path $src)) {
            throw "File wajib tidak ditemukan: $src"
        }
        Copy-Item -Force $src (Join-Path $StageDir $file)
    }

    # Salin dist/ dan scripts/
    Copy-Item -Recurse -Force (Join-Path $WorkerDir "dist") (Join-Path $StageDir "dist")
    $ScriptsSrc = Join-Path $WorkerDir "scripts"
    if (Test-Path $ScriptsSrc) {
        $ScriptsDst = Join-Path $StageDir "scripts"
        New-Item -ItemType Directory -Force -Path $ScriptsDst | Out-Null
        Get-ChildItem -Path $ScriptsSrc -File | Where-Object {
            $_.Extension -ne ".pyc"
        } | ForEach-Object {
            Copy-Item -Force $_.FullName (Join-Path $ScriptsDst $_.Name)
        }
    }

    # Salin config/ TANPA worker.env, .env, dan gemini_cookies.json (agar secret tidak pernah ikut masuk ZIP)
    $ConfigSrc = Join-Path $WorkerDir "config"
    $ConfigDst = Join-Path $StageDir "config"
    New-Item -ItemType Directory -Force -Path $ConfigDst | Out-Null
    Get-ChildItem -Path $ConfigSrc -File | Where-Object {
        $_.Name -ne "worker.env" -and $_.Name -ne ".env" -and $_.Name -ne "gemini_cookies.json"
    } | ForEach-Object {
        Copy-Item -Force $_.FullName (Join-Path $ConfigDst $_.Name)
    }

    Write-Host "[3/3] Membuat ZIP: $OutputZip"
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OutputZip) | Out-Null
    if (Test-Path $OutputZip) {
        Remove-Item -Force $OutputZip
    }
    Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $OutputZip -CompressionLevel Optimal

    $SizeKb = [Math]::Round((Get-Item $OutputZip).Length / 1KB, 1)
    Write-Host "Selesai! Paket worker siap dikirim: $OutputZip ($SizeKb KB)" -ForegroundColor Green
} finally {
    if (Test-Path $StageDir) {
        Remove-Item -Recurse -Force $StageDir
    }
}
