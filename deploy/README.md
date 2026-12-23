# Panduan Build & Deploy — Affiliate Studio

> **Catatan keamanan:** Jangan pernah menyentuh, membaca, atau mengubah arsip lama `/root/.hermes-cuan/SENT_IDEAS.md` di STB #1.

## 1. Build Binary STB #1 (ARM64 statis)

Prasyarat satu kali di laptop dev Windows:
```powershell
winget install zig.zig
cargo install cargo-zigbuild
rustup target add aarch64-unknown-linux-musl
```

Jalankan build (otomatis build `studio-web/dist/` lalu `cargo zigbuild --release`):
```powershell
powershell -ExecutionPolicy Bypass -File deploy\build-stb-arm64.ps1
```
Output: `release\stb\studio-api-aarch64-linux-musl` + `.sha256` (langsung di-commit & di-push ke `main` — **tanpa** perlu publish GitHub Release manual!).

## 2. Pasang / Update di STB #1 (`git pull`, tanpa compile di STB)

1. Pull repo & verifikasi checksum:
   ```bash
   cd /opt/affiliate-studio-src && git pull
   cd release/stb && sha256sum -c studio-api-aarch64-linux-musl.sha256
   ```
2. Pasang / ganti binary & restart:
   ```bash
   sudo mkdir -p /opt/affiliate-studio/data/media /etc/affiliate-studio
   sudo systemctl stop studio-api || true
   sudo cp studio-api-aarch64-linux-musl /opt/affiliate-studio/studio-api
   sudo chmod +x /opt/affiliate-studio/studio-api
   sudo systemctl start studio-api
   ```
2. Salin & isi environment (buat token acak dengan `openssl rand -hex 32`):
   ```bash
   sudo cp deploy/systemd/studio-api.env.example /etc/affiliate-studio/studio-api.env
   sudo chmod 600 /etc/affiliate-studio/studio-api.env
   sudo nano /etc/affiliate-studio/studio-api.env
   ```
3. Pasang service `systemd`:
   ```bash
   sudo cp deploy/systemd/studio-api.service /etc/systemd/system/studio-api.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now studio-api
   sudo systemctl status studio-api
   curl http://127.0.0.1:8787/api/health
   ```
   *(Cek port kosong dulu di STB dengan `ss -tlnp`. Jika `8787` sudah terpakai, ubah `PORT` di `/etc/affiliate-studio/studio-api.env` dan samakan di ingress `cloudflared`.)*
4. Tambahkan ingress pada `~/.cloudflared/config.yml` mengacu pada `deploy/systemd/cloudflared-ingress.example.yml`, lalu aktifkan **Cloudflare Access**:
   - Dashboard web (`/` & `/api/*` admin): **Email OTP / SSO**.
   - Endpoint worker (`/api/worker/*`): **Service Token** (`CF-Access-Client-Id` & `CF-Access-Client-Secret`).

## 3. Kemas & Pasang Worker di Laptop Istri (Windows + `gflow-cli`)

Di laptop dev:
```powershell
powershell -ExecutionPolicy Bypass -File deploy\pack-worker-zip.ps1
```
Output: `dist-packages\affiliate-worker-windows.zip`.

Di laptop istri (cukup Node.js LTS, FFmpeg, dan Google Chrome terpasang):
1. Ekstrak ZIP ke `C:\affiliate-worker`.
2. Pasang `uv` & `gflow-cli` (otomatis mengunduh Python 3.11+, tidak perlu instal Python manual):
   ```powershell
   powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
   # Tutup & buka ulang PowerShell agar perintah `uv` masuk PATH
   uv tool install gflow-cli
   uv tool run --from gflow-cli playwright install chromium
   gflow doctor
   ```
   *(Jika instal dari folder checkout lokal `gflow-cli`, wajib pin Playwright: `uv tool install --force --with playwright==1.66.0 <path-ke-gflow-cli>`.)*
3. Pasang dependency worker Node.js di `C:\affiliate-worker`:
   ```powershell
   cd C:\affiliate-worker
   npm ci --omit=dev
   npx playwright install chromium
   ```
4. Salin `config\worker.env.example` menjadi `config\worker.env`, lalu isi:
   - `STUDIO_API_URL` (URL Cloudflare Tunnel STB Anda)
   - `WORKER_TOKEN` (sama dengan STB)
   - `CF_ACCESS_CLIENT_ID` & `CF_ACCESS_CLIENT_SECRET` (bila diaktifkan)
   - `WORKER_MODE=hybrid` (riset/Gemini mock + render **Google Flow asli via `gflow-cli`**)
   - Opsional `GFLOW_MAX_CREDITS` (mis. `20` untuk batas pengaman kredit per scene)
5. Login Google Flow sekali (profil terisolasi di `C:\affiliate-worker\gflow_home`):
   - Klik dua kali **`login-gflow.bat`**.
   - *(Opsional bila memakai `video extend` dari file lokal)* jalankan `set GFLOW_CLI_HOME=C:\affiliate-worker\gflow_home && gflow auth accept-upload-terms`.
6. Untuk pemakaian harian, klik dua kali **`start-worker.bat`**.
