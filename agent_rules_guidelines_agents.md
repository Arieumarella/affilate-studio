# AGENTS.md — Aturan Pengembangan untuk Coding Agent (Antigravity / OpenCode)

Bacalah `README.md`, `product_requirements_document_prd.md`, dan `technical_specification_spec.md` secara menyeluruh sebelum mulai menulis atau mengubah kode.

> **Catatan nama file:** Di root repo, nama file asli adalah `product_requirements_document_prd.md`, `technical_specification_spec.md`, dan `agent_rules_guidelines_agents.md` (bukan `PRD.md` / `SPEC.md` / `AGENTS.md`).

## 1. Status Milestone Terkini & Alur Kerja
Jangan merombak bagian yang sudah selesai & terverifikasi *live*. Lanjutkan hanya item yang masih `PENDING`:

### Aturan Wajib Setiap Selesai Perubahan / Fitur
- **Push langsung ke GitHub:** Setiap perubahan atau fitur yang sudah diverifikasi jalan/lulus build/test **wajib langsung di-commit dan di-push ke `origin main`** (tanpa menumpuk perubahan lokal).
- **Sinkronisasi dokumentasi:** Bila ada perubahan perilaku, config, env, endpoint, arsitektur, atau status milestone, **wajib langsung perbarui** `README.md`, `product_requirements_document_prd.md`, `technical_specification_spec.md`, dan `agent_rules_guidelines_agents.md` dalam commit yang sama (atau berurutan).
- **Kode efisien & anti-slop:** Tulis perubahan sekecil dan sejelas mungkin (tanpa duplikasi helper, tanpa abstraksi spekulatif, tanpa *dead code*, tanpa *over-commenting*), ikuti pola yang sudah ada agar mudah dirawat dan dikembangkan.

1. **[SELESAI]** `studio-api/` (Rust Axum `0.8` + SQLite WAL + `scoring.rs` filter wajib **komisi ≥ 10%, `require_commission_xtra: true`, `min_sold_total: 100`** + **`candidate_pool` / `routes/candidates.rs`** + prioritas `worker_claim` **`flow_render → gemini_prompt → research`** + **auto-recovery stale `LOCKED` jobs** (`gemini_prompt`/`research` > `15m` → `PENDING`; `flow_render` > `25m` → `FAILED` anti double-billing) + `action: retry` pintar di `RENDER_FAILED` + `max_jobs_per_run` `1–30` + limit upload `50 MB` + `23/23` `cargo test` lulus).
2. **[SELESAI]** `studio-web/` (React 18 + Vite 6 + Tailwind v4 + embed via `rust-embed`, SPA fallback + JSON `404` untuk `/api/*`, **Pilih Produk Lolos Filter** + `1–5` video & skenario kustom + **1-klik `Buat N Video & Mulai`** auto-start worker + **lightbox preview foto** + banner error/sukses inline di tab **Riset**, tab **Performa** & **Panduan/Tutorial**, panel spinner/stepper progres live).
3. **[SELESAI]** `worker-windows/` (daemon dengan background heartbeat saat render panjang, `media.ts` FFmpeg normalisasi path Windows, `mock.ts`, `lock.ts`, `browser.ts` dengan mode `cdp` Chrome asli + fallback Playwright, `login_helper.ts`, `start-worker.bat`, `login-sekali.bat`, `login-gflow.bat`, plus alat diagnostik capture sementara `capture.ts` / `capture-sekali.bat` / `tes-chrome-biasa.bat`).
4. **[SEBAGIAN SELESAI — Shopee collector beres]**
   - **4a. Shopee Affiliate ID (`shopee-collector/` v0.3.4) — [SELESAI & AUTO-SYNC]:** Ekstensi Chrome MV3 *read-only* di Chrome harian normal membaca `/api/v3/offer/product/list` & `/api/v3/offer/product`, filter `background.js` & `popup.js` selaras **komisi ≥ 10% + `KOMISI XTRA` + terjual ≥ 100**, `mergeProduct` konsisten (`commission_pct`/`commission_snapshot`/`sold`/`review_count`), background Auto-Sync `2.5s` ke `POST /api/worker/shopee-import` (`POOL_UPDATED`).
   - **4b. TikTok Shop untuk Kreator (`android-helper/` via ADB — MuMu Player / HP fisik) — [IN PROGRESS — DISCOVERY]:** web desktop `affiliate-id.tokopedia.com` mengarah ke Seller Center PT Tokopedia (buka toko), bukan Marketplace Produk Kreator. Jalur aktif adalah `android-helper/` (`common.mjs`, `capture-tiktok.mjs` + `.bat`, `push-to-device.mjs`): auto-scan port MuMu (`16384`/`7555`/`5555`/`5557`) atau USB HP fisik, ambil `PNG + XML` *read-only* (**auto-stop bila terdeteksi CAPTCHA/verifikasi/login**), dan `adb push` video `Approved` ke galeri untuk **posting manual** yang aman akun.
5. **[SELESAI — 5a live, 5b siap uji live]**
   - **5a. Google Flow (`google_flow.ts` via `gflow-cli`) — [SELESAI & LIVE-VERIFIED]:** default **`GFLOW_MODEL=omni-1.2-flash` + `GFLOW_DURATION=12`** (**1 klip `r2v` 12 detik utuh tanpa `extend`**, multi-foto referensi hingga `7` untuk Omni). Selalu jalankan `stripAudioTriggerWords()` sebelum kirim ke `gflow` (termasuk item lama/retry), **auto-retry 1× prompt visual yang disederhanakan khusus untuk `PUBLIC_ERROR_AUDIO_FILTERED` (`code 3`, dapat dimatikan via `GFLOW_RETRY_AUDIO_FILTER=0`)**, sementara timeout/ambigu `charged=maybe` tetap wajib **`[NO_RETRY]`**. **Video bisu murni (`GFLOW_STRIP_AUDIO=1` → FFmpeg `-an`, `ENABLE_ID_VOICEOVER=0` default).**
   - **5b. Gemini Web Pro (`gemini_web.ts` + `scripts/gemini_bridge.py` + `login-gemini.bat` via `HanaokaYuzu/Gemini-API` / `gemini-webapi 2.1.1`) — [SELESAI & VERIFIED PRO]:** multi-foto asli dikirim sekaligus (`--image` berulang), mendukung **`variant_index`/`variant_total`/`scenario_hint`** (dipertahankan saat `retry`), **total budget `240s` (< `360s` Node kill) + `asyncio.wait_for(90s)` per `generate_content` + fallback 1× ke `default_fallback`**, **deteksi prompt-echo & placeholder JSON + retry cepat 1× (`75s`)**, **sanitasi otomatis kata pemicu `PUBLIC_ERROR_AUDIO_FILTERED`**, **auto-retry jaringan/stall 3×**. `6/6` bridge + `11/11` adapter + `6/6` r2v tests lulus.
   - **5c. Memori Performa Closed-Loop (`performance_logs` + `routes/performance.rs` + tab `PerformanceView.tsx`) — [SELESAI]:** input cepat manual & impor CSV mingguan (koma/titik koma) di dashboard + `GET /api/worker/performance-summary` untuk Gemini Web Pro & Hermes.
6. **[SELESAI]** Packaging (`deploy/build-stb-arm64.ps1` menulis binary ARM64 `7.69 MB` SHA256 `b636eae5...` + `.sha256` langsung ke `release/stb/` untuk update via `git pull`, `deploy/pack-worker-zip.ps1` menyertakan `scripts/` & `login-gemini.bat` tanpa secret/`.pyc`, template `systemd`, Cloudflare ingress).

## 2. Aturan Keamanan & Arsitektur (Ketat)
- **Server Rust (`studio-api`) wajib bind ke `127.0.0.1:<PORT>`**, dilarang bind ke `0.0.0.0` (`config.rs` menolak startup bila `HOST != 127.0.0.1`). Port default template adalah `8787`, STB aktif saat ini memakai port kosong yang tidak bentrok (`8788`).
- **Dilarang hardcode secret/token** (`ADMIN_TOKEN`, `WORKER_TOKEN`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`).
- Gunakan **constant-time comparison** (`subtle::ConstantTimeEq`) untuk validasi bearer token & CF Access service token.
- Route `/api/media/{id}` dan `/api/worker/media/{id}` wajib memvalidasi path kanonikal (*anti path traversal*), mendukung HTTP `Range` (`206 Partial Content`), dan mengirim header `Cache-Control: private`.
- Limit body JSON `/api/worker/complete` wajib tetap besar (`50 MB` via `DefaultBodyLimit::max(50 * 1024 * 1024)`) karena upload preview video 3 scene dalam base64 melebihi batas default Axum `2 MB`.
- **Jangan menyentuh `/root/.hermes-cuan/SENT_IDEAS.md`** (arsip B2C lama).
- **Jangan pernah compile Rust/Node di STB #1.** Cross-compile ARM64 selalu di laptop dev (`deploy\build-stb-arm64.ps1`).
- **Dilarang mendesain/meng-generate gambar produk pengganti menggunakan AI.** Foto referensi yang dikirim ke Gemini Web & Google Flow (`gflow video i2v`) wajib berasal dari file asli `product_images` (`is_selected = 1`).
- **Dilarang melewati validasi link & foto.** Jika `product_url` kosong atau foto terpilih belum lolos skor, set status **`RESEARCH_INCOMPLETE`**.
- **Jangan mengarang harga/diskon** di template prompt Gemini; wajib pisahkan caption & hashtag TikTok vs Shopee.
- **Jangan meng-commit folder `gflow-cli/`** (repo pihak ketiga bersarang, sudah masuk `.gitignore`) atau arsip kerja lokal di `dist-packages/`. Binary siap pakai STB ARM64 **`release/stb/studio-api-aarch64-linux-musl`** (+ `.sha256`) **di-commit langsung ke `main`** agar STB cukup `git pull` tanpa publish GitHub Release manual.

## 3. Aturan Kode `worker-windows` (Khusus Laptop Istri)
- Semua selector DOM untuk **TikTok Affiliate** **wajib** disimpan di file JSON di dalam `config/`. Dilarang hardcode CSS selector/XPath di file `.ts`. (**Shopee** sudah memakai ekstensi `shopee-collector/` v0.3.0; **Gemini Web** memakai `gemini-webapi` via `scripts/gemini_bridge.py` tanpa F12 selector.)
- **Gemini Web Pro (`gemini_web.ts` + `scripts/gemini_bridge.py`):**
  - Dijalankan lewat `uv run --no-project --python 3.12 --with gemini-webapi python scripts/gemini_bridge.py` (`GEMINI_BRIDGE_BIN`, default `uv`; pin Python `3.12` wajib di Windows agar `pydantic-core`/`orjson` memakai *wheel* siap pakai tanpa compile Rust).
  - **Dilarang mencetak/log/commit** nilai `__Secure-1PSID` / `__Secure-1PSIDTS` atau file `gemini_cookies.json`.
  - Cookie dirotasi otomatis oleh `gemini_bridge.py` saat Gemini Web memperbarui `__Secure-1PSIDTS`.
  - `exit_code === 3` atau `error_code === "AUTH_REQUIRED"` wajib dipetakan ke `AuthRequiredError` (`PAUSED_AUTH`).
  - Wajib validasi JSON ketat (`scenes` tidak kosong, scene 1=`generate`, 2..N=`extend`, `caption_tiktok` & `caption_shopee` terpisah) dengan maks `1×` retry perbaikan JSON otomatis.
- **Google Flow menggunakan `gflow-cli` (`worker-windows/src/adapters/google_flow.ts`)**, bukan selector Playwright (`flow_selectors.json` tidak dipakai untuk render; dibiarkan hanya sebagai referensi lama).
  - Wajib selalu pakai `GFLOW_CLI_EXIT_CODES=2`, `GFLOW_CLI_HOME` terisolasi, dan profil dari `GFLOW_PROFILE` *(catatan: `gflow auth login --browser chrome` menamai folder profil otomatis dari akun Google, mis. `profile_<nama>`, bukan selalu `profile_default`)*.
  - **`video extend` di `flow.google.com`:** **jangan kirim `--ref`** (picu `ReferenceNotFoundError` di media picker), **jangan kirim `--aspect`** (mengikuti klip sumber), dan **wajib default `--browser-visibility headed`** (`GFLOW_EXTEND_VISIBILITY=headed`) untuk mencegah timeout headless `charged=maybe`.
  - **Omni extend** menumbuhkan klip *in-place* pada `media_id` yang sama (`macaron_cookie_extend_4s`, ~12 kredit/segmen); pertahankan logika `grewInPlace` agar tidak menggandakan klip.
  - **Auto-retry aman:** ulang otomatis maks `3×` (jeda awal `6s`, backoff `10s`) **hanya** bila output secara eksplisit menyebut `"nothing was clicked or submitted"` (seperti timeout RPC `Zzl0ze` 30s — 0 kredit terpakai).
  - **Anti double-billing:** selain kasus di atas, bila `charged === "maybe"` atau `next_action === "reconcile"`, wajib berhenti dengan error **`[NO_RETRY]`** dan menyertakan detail error mentah (`stderr`/`stdout`/`problem.detail`).
  - **Auth mapping:** `exit_code === 3` **atau** `error.next_action === "reauth"` (termasuk `exit_code === 2` `ProfileDirectoryNotFound`) wajib dipetakan ke `AuthRequiredError` (`PAUSED_AUTH`).
- Untuk adapter Playwright (**TikTok/Shopee/Gemini**), selalu jalankan browser **`headed`** dengan profil terisolasi (`CHROME_PROFILE_DIR`) via `launchIsolatedBrowser()` di `src/browser.ts` (default `CHROME_LAUNCH_MODE=cdp` menjalankan Chrome asli + `connectOverCDP` agar CAPTCHA Shopee tidak terpicu flag otomasi Playwright; fallback ke `launchPersistentContext` dengan `channel: 'chrome'`). Selalu panggil `disposeBrowser()` saat menutup proses yang di-spawn sendiri.
- Saat terdeteksi login/2FA/CAPTCHA (`AUTH_REQUIRED`), **jangan menutup jendela browser** agar user bisa menyelesaikannya langsung lalu klik *Sudah Beres, Lanjutkan*.
- Gunakan `worker.lock` (`src/lock.ts`) untuk mencegah bentrok profil Chromium.
- Pertahankan **background heartbeat timer** di `daemon.ts` selama job panjang berjalan agar status dashboard tetap `RUNNING`/`Live` dan perintah `STOP_NOW`/`STOP_GRACEFUL` tetap diterima.
- `worker-windows/package.json` wajib menaruh `playwright` dan `dotenv` di `dependencies`, dan hasil `tsc` masuk ke `dist/` sehingga `start-worker.bat` cukup menjalankan `node dist\daemon.js`.
- **Saat update worker di laptop istri**, cukup timpa folder **`C:\affiliate-worker\dist\`**, **`scripts\`**, dan file **`login-gemini.bat`** (jangan timpa `config\worker.env`, `config\gemini_cookies.json`, `gflow_home\`, `chrome_profile\`, atau `node_modules\`).

## 4. Aturan SQLite, Skoring & Pengujian Rust (`cargo test`)
- Aktifkan `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;` dan `busy_timeout = 5000`.
- Semua operasi `worker_claim`, `heartbeat` (`desired_action`), dan `/api/items/{id}/action` wajib memakai transaksi **`BEGIN IMMEDIATE`**.
- Gunakan `rusqlite` fitur `bundled` agar cross-compile ke `aarch64-unknown-linux-musl` berjalan mulus.
- `cargo test` wajib mencakup:
  1. Parser angka Indonesia (`"1,2 rb"` → `1200`, `"3,5 jt"` → `3500000`).
  2. Perhitungan `weighted_rating` (`4.8` dengan `2000` ulasan mengalahkan `5.0` dengan `5` ulasan).
  3. Perhitungan `velocity_per_day` (`delta_snapshot` vs fallback `sold_30d_proxy` / `bestseller_rank`).
  4. Fallback peringkat toko `#1 → #2` bila foto `#1` gagal skor kebersihan.
  5. *Double-tap* `approve` (`409 Conflict`) dan *regen* dari Scene 2 (`STALE` hanya pada scene `>= 2`).
  6. Auth isolation + CF Access service token, gate `RESEARCH_INCOMPLETE`, path traversal (`403`), embedded UI + JSON `404`, worker context & ref media, dan upload `/api/worker/complete` > `2 MB`.

## 5. Catatan Lingkungan Laptop Dev (Windows)
- Host Rust adalah `stable-x86_64-pc-windows-gnu`; C compiler/linker ada di **`C:\w64devkit\w64devkit\bin`** (tambahkan ke `PATH` sesi saat menjalankan `cargo test` / `build-stb-arm64.ps1`).
- Toolchain cross-compile ARM64 sudah terpasang: **`zig 0.17.1`**, **`cargo-zigbuild 0.25.1`**, target **`aarch64-unknown-linux-musl`**.
- Deploy binary STB **tanpa GitHub Release UI manual**: setelah `deploy\build-stb-arm64.ps1`, binary & checksum langsung ditulis ke `release/stb/` → commit & push ke `main` → STB cukup `git pull` lalu verifikasi `sha256sum -c`.
- Repo GitHub: `https://github.com/Arieumarella/affilate-studio.git` (branch `main`, tag `v0.1.0` & `v0.1.1`).
- FFmpeg dan Node.js v24 tersedia di laptop dev; Python sistem laptop dev adalah 3.10.6 (di laptop worker istri, `gflow-cli` diinstal via `uv` yang otomatis mengunduh Python 3.11+).

## 6. `.gitignore` Wajib
Kecualikan: `.env`, `worker.env`, `gemini_cookies.json`, `.gwa_cache/`, `*.db`, `*.db-wal`, `*.db-shm`, `target/`, `node_modules/`, `dist/`, `dist-packages/`, `*.tsbuildinfo`, `chrome_profile/`, `gflow_home/`, `raw_videos/`, `debug_artifacts/`, `android-helper/captures/`, `worker.lock`, `gflow-cli/`, `__pycache__/`, `*.pyc`.
