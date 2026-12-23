# Build & cross-compile Affiliate Studio (embedded UI + Rust static ARM64 musl binary)
param(
    [switch]$SkipWebBuild
)

$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$WebDir = Join-Path $RepoRoot "studio-web"
$ApiDir = Join-Path $RepoRoot "studio-api"
$Target = "aarch64-unknown-linux-musl"
$OutDir = Join-Path $RepoRoot "dist-packages"

Write-Host "[1/4] Cek prasyarat cross-compile ARM64..."
$missing = @()
if (-not (Get-Command zig -ErrorAction SilentlyContinue)) {
    $missing += "zig (mis. winget install zig.zig)"
}
if (-not (Get-Command cargo-zigbuild -ErrorAction SilentlyContinue)) {
    $missing += "cargo-zigbuild (cargo install cargo-zigbuild)"
}
$installedTargets = rustup target list --installed
if ($installedTargets -notcontains $Target) {
    $missing += "rust target $Target (rustup target add $Target)"
}

if ($missing.Count -gt 0) {
    Write-Host "[ERROR] Prasyarat belum lengkap:" -ForegroundColor Red
    foreach ($item in $missing) {
        Write-Host "  - $item" -ForegroundColor Yellow
    }
    exit 1
}

if (-not $SkipWebBuild) {
    Write-Host "[2/4] Build frontend statis studio-web..."
    npm --prefix $WebDir run build
    if ($LASTEXITCODE -ne 0) { throw "Build studio-web gagal" }
} else {
    Write-Host "[2/4] Melewati build studio-web (-SkipWebBuild)"
}

Write-Host "[3/4] Cross-compile studio-api -> $Target (release)..."
Push-Location $ApiDir
try {
    cargo zigbuild --release --target $Target
    if ($LASTEXITCODE -ne 0) { throw "cargo zigbuild gagal" }
} finally {
    Pop-Location
}

$BinarySrc = Join-Path $ApiDir "target\$Target\release\studio-api"
if (-not (Test-Path $BinarySrc)) {
    throw "Binary hasil build tidak ditemukan di $BinarySrc"
}

$OutDir = Join-Path $RepoRoot "release\stb"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$BinaryDest = Join-Path $OutDir "studio-api-aarch64-linux-musl"
Copy-Item -Force $BinarySrc $BinaryDest
$Hash = (Get-FileHash $BinaryDest -Algorithm SHA256).Hash.ToLower()
Set-Content -Path (Join-Path $OutDir "studio-api-aarch64-linux-musl.sha256") -Value "$Hash  studio-api-aarch64-linux-musl" -NoNewline -Encoding ascii

Write-Host "[4/4] Selesai!" -ForegroundColor Green
Write-Host "  Binary ARM64: $BinaryDest"
$SizeMb = [Math]::Round((Get-Item $BinaryDest).Length / 1MB, 2)
Write-Host "  Ukuran: $SizeMb MB"
Write-Host "  SHA256: $Hash"
