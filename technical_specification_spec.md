# Technical Specification — Affiliate Studio

## 1. Arsitektur 3 Perangkat

```text
[HP / Browser User]
       │ HTTPS
       ▼
[Cloudflare Edge (Tunnel + opsional Cloudflare Access Email OTP / Service Token)]
       │ Encrypted Tunnel
       ▼
[STB #1: cloudflared] ──► http://127.0.0.1:<PORT> (loopback only; default template 8787, aktif 8788)
                             │
                             ▼
                  [studio-api (1 Rust Binary, 7.68 MB di release/stb/)]
                  ├── Axum 0.8 HTTP + SSE (keepalive 20s) + 50 MB limit pada /api/worker/complete
                  ├── SQLite WAL (rusqlite 0.32 bundled)
                  ├── Embedded UI (React 18 + Vite 6 + Tailwind v4 via rust-embed)
                  └── Local Media Dir (product_images, preview 720p, thumbs)
                             ▲
                             │ HTTPS + Bearer WORKER_TOKEN (+ opsional CF Service Token)
                             │ (Pull / Heartbeat tiap 4 detik, tetap hidup saat render panjang)
                  [Laptop Istri (Windows) — C:\affiliate-worker]
                  ├── dist\daemon.js (Node.js LTS, WORKER_MODE=mock|hybrid|pro|live)
                  ├── shopee-collector v0.3.4 (Chrome harian normal, read-only Auto-Sync ke candidate_pool)
                  ├── gemini-webapi (via uv, scripts/gemini_bridge.py, cookie tanpa F12 via login-gemini.bat)
                  │    └── Prompt & Photo Vision: Gemini Web Pro (foto asli + JSON scene/caption terpisah)
                  ├── gflow-cli v0.120.0 (via uv, GFLOW_CLI_HOME=C:\affiliate-worker\gflow_home)
                  │    ├── Scene 1: `gflow video i2v` (9:16, veo-lite, headless/auto)
                  │    └── Scene 2..N: `gflow video extend` (headed, tanpa --ref/--aspect, in-place)
                  ├── FFmpeg (concatClips, preview 720p +faststart, thumb JPG)
                  └── raw_videos/ (arsip .mp4 asli, auto-clean 7–14 hari)
```

## 2. Struktur Monorepo (`affilate-studio`)
```text
affilate-studio/
├── README.md
├── product_requirements_document_prd.md
├── technical_specification_spec.md
├── agent_rules_guidelines_agents.md
├── .gitignore
├── studio-api/                  # Rust (Axum 0.8 + rusqlite bundled + rust-embed)
│   ├── Cargo.toml
│   ├── Cargo.lock
│   ├── migrations/
│   │   └── 001_init.sql
│   ├── src/
│   │   ├── main.rs              # Bind 127.0.0.1:<PORT>, graceful shutdown
│   │   ├── lib.rs               # build_router(), 50MB limit /api/worker/complete, SPA fallback
│   │   ├── config.rs            # Env loader (tolak HOST != 127.0.0.1)
│   │   ├── error.rs             # AppError -> HTTP status JSON
│   │   ├── auth.rs              # Constant-time Bearer + opsional CF Access token
│   │   ├── db.rs                # WAL pragmas + BEGIN IMMEDIATE helper
│   │   ├── models.rs            # DTO & AutoPickConfig defaults
│   │   ├── scoring.rs           # Parser rb/jt, weighted_rating, velocity delta, auto-pick + fallback
│   │   ├── state.rs             # AppState + SSE broadcast channel
│   │   └── routes/
│   │       ├── mod.rs
│   │       ├── health.rs
│   │       ├── events.rs
│   │       ├── keywords.rs
│   │       ├── candidates.rs    # candidate_pool list, bulk enqueue (1–5 video/produk), delete
│   │       ├── items.rs
│   │       ├── media.rs         # Admin & worker media route (Range 206, anti traversal)
│   │       ├── performance.rs   # performance_logs CRUD, CSV/JSON import, summary prompt_context
│   │       ├── settings.rs
│   │       ├── static_ui.rs     # rust-embed ../studio-web/dist
│   │       └── worker.rs        # heartbeat, claim, candidates, context, complete
│   └── tests/
│       └── api_and_scoring.rs   # 13 unit & integration tests
├── studio-web/                  # React 18 + TypeScript + Vite 6 + Tailwind v4 -> dist/
│   └── src/
│       ├── api.ts, types.ts, App.tsx, main.tsx, index.css
│       ├── hooks/ (useMediaUrl.ts, useStudioEvents.ts)
│       └── components/ (AuthGate, Badge, OverviewBar, QcDeskView, KeywordsView, QueueView, PerformanceView, SettingsView, TutorialView)
├── worker-windows/              # TypeScript -> dist/ untuk laptop istri
│   ├── package.json             # playwright & dotenv di dependencies
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── config/
│   │   ├── worker.env.example
│   │   ├── auto_pick_config.json
│   │   ├── gemini_prompt_template.txt
│   │   ├── gemini_selectors.json
│   │   ├── flow_selectors.json  # legacy (tidak dipakai; diganti gflow-cli)
│   │   ├── tiktok_affiliate_selectors.json
│   │   └── shopee_affiliate_selectors.json
│   ├── src/
│   │   ├── daemon.ts            # loop serial + background heartbeat interval saat render
│   │   ├── config.ts            # env loader (WORKER_MODE, GEMINI_*, GFLOW_* vars)
│   │   ├── api.ts               # heartbeat, claim, candidates, itemContext (+ primary_listing), downloadRef, complete
│   │   ├── lock.ts              # PID-based worker.lock
│   │   ├── browser.ts           # launchIsolatedBrowser() (mode cdp Chrome asli + fallback playwright) & disposeBrowser()
│   │   ├── capture.ts           # Dev tool sementara: rekam klik + JSON XHR (tersanitasi) untuk Milestone 4
│   │   ├── login_helper.ts      # Pembuka 4 tab login awal (Playwright)
│   │   ├── login_gemini.ts      # Login Gemini Web tanpa F12 -> config/gemini_cookies.json
│   │   ├── media.ts             # FFmpeg preview 720p +faststart, thumb, concat (path '/'), cleanup
│   │   ├── tts.ts               # Voiceover & subtitle ID gratis (edge-tts via uv + FFmpeg burn-in)
│   │   └── adapters/
│   │       ├── types.ts         # WorkerAdapter + AuthRequiredError
│   │       ├── mock.ts          # SELESAI
│   │       ├── google_flow.ts   # SELESAI & LIVE-VERIFIED (wrapper gflow-cli)
│   │       ├── gemini_web.ts    # SELESAI (wrapper gemini_bridge.py via uv, 5/5 unit test lulus)
│   │       ├── tiktok_affiliate.ts  # PENDING (Milestone 4b)
│   │       └── shopee_affiliate.ts  # digantikan shopee-collector/ v0.3.0 Auto-Sync
│   ├── scripts/
│   │   └── gemini_bridge.py     # Bridge headless ke HanaokaYuzu/Gemini-API (gemini_webapi)
│   ├── start-worker.bat         # menjalankan `node dist\daemon.js`
│   ├── login-gemini.bat         # login Gemini Web tanpa F12 -> config\gemini_cookies.json
│   ├── login-gflow.bat          # login Google Flow via `gflow auth login --browser chrome`
│   ├── login-sekali.bat         # login browser terisolasi (TikTok/Shopee/Gemini)
│   ├── capture-sekali.bat       # dev tool sementara: jalankan `node dist\capture.js`
│   └── tes-chrome-biasa.bat     # diagnostik sementara: uji CAPTCHA Shopee di Chrome manual
├── shopee-collector/            # Ekstensi Chrome MV3 v0.3.2 (read-only, Auto-Sync, tanpa CDP/Playwright/build)
│   ├── manifest.json            # MAIN world hook + background service worker + host_permissions https://*/*
│   ├── interceptor.js           # Read-only observer khusus /api/v3/offer/product/list & /api/v3/offer/product
│   ├── parser.js                # Normalisasi field Shopee (price/100000, komisi %, nominal, badge, 6 URL CDN foto), merge & dedup item_id
│   ├── background.js            # Service worker: POST /api/worker/shopee-import (Auto-Sync & manual)
│   ├── content.js               # Buffer chrome.storage.local + debounce Auto-Sync 2.5s per keyword
│   ├── popup.html               # UI ringkas: counter, filter keyword, Top 6, setting Auto-Sync, Kirim/JSON/Reset
│   └── popup.js                 # Kendali filter keyword, status sync terakhir, & trigger kirim manual
├── tiktok-collector/            # Ekstensi Chrome MV3 v0.1.0 (opsional / referensi; web TikTok ID mengarah ke Seller Center)
│   ├── manifest.json            # Match affiliate-id.tokopedia.com, affiliate.tiktok.com, seller-id/shop-id.tokopedia.com
│   ├── interceptor.js           # Read-only observer JSON produk (skip auth/cookie/telemetry)
│   ├── content.js               # Buffer chrome.storage.local dengan deduplikasi & batas 4 MB
│   ├── popup.html               # UI ringkas: counter, ukuran, daftar endpoint, Download JSON, Reset
│   └── popup.js                 # Export tiktok-affiliate-capture-*.json
├── android-helper/              # Helper ADB ringan (MuMu Player / HP Android fisik) untuk TikTok Shop Kreator
│   ├── common.mjs               # Auto-cari adb.exe (PATH / Android SDK / MuMu) + auto-connect port + deteksi CAPTCHA
│   ├── capture-tiktok.mjs       # Read-only screenshot PNG + uiautomator dump XML (list & detail)
│   ├── capture-tiktok.bat       # Launcher 1-klik discovery layout TikTok
│   ├── push-to-device.mjs       # adb push video Approved ke /sdcard/DCIM/AffiliateStudio + media scan
│   └── README.md                # Panduan singkat pemakaian & batasan aman
└── deploy/
    ├── README.md
    ├── build-stb-arm64.ps1      # build studio-web + cargo zigbuild ARM64 musl
    ├── pack-worker-zip.ps1      # build worker + ZIP bersih (24.6 KB)
    └── systemd/
        ├── studio-api.service
        ├── studio-api.env.example
        └── cloudflared-ingress.example.yml
```

*(Folder `gflow-cli/` lokal di mesin dev adalah checkout pihak ketiga dan dikecualikan di `.gitignore`.)*

## 3. Skema Database SQLite (`001_init.sql`)
Aktif pada setiap koneksi:
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

### Tabel Inti
1. **`research_keywords`**: `id`, `keyword`, `niche`, `platform_target` (`tiktok|shopee|both`), `status` (`PENDING|SEARCHING|SEARCHED|FAILED`), `source` (`hermes_cron|telegram|manual`), `created_at`.
2. **`products`**: `id`, `fingerprint UNIQUE`, `source`, `title`, `physical_notes`, `cooldown_until`, `created_at`.
3. **`platform_listings`**: `id`, `product_id`, `platform` (`tiktok|shopee`), `is_primary`, `match_status`, `shop_name`, `product_url`, `affiliate_url`, `price_snapshot`, `commission_snapshot`, `commission_pct`, `commission_xtra`, `rating_snapshot`, `review_count_snapshot`, `shop_rating_snapshot`, `shop_badge`, `sold_total_snapshot`, `sold_30d_snapshot`, `rank_position`, `weighted_rating`, `velocity_per_day`, `velocity_source` (`delta_snapshot|sold_30d_proxy|bestseller_rank`), `selection_score`, `selection_reason`, `stock_ok`, `snapshot_at`.
4. **`listing_snapshots`**: `id`, `platform`, `product_url`, `sold_total`, `sold_30d`, `review_count`, `rating`, `commission_pct`, `captured_at`. Index: `(platform, product_url, captured_at DESC)`.
5. **`product_images`**: `id`, `product_id`, `listing_id`, `slide_no`, `local_path`, `width`, `height`, `quality_score`, `quality_reason`, `is_selected`.
6. **`content_items`**: `id`, `product_id`, `primary_listing_id`, `status` (`DRAFTED|RENDERING|PENDING_QC|APPROVED|UPLOADED|REJECTED|EXPIRED|RESEARCH_INCOMPLETE|RENDER_FAILED`), `storyboard_mode`, `storyboard_input`, `qc_mode`, `gemini_chat_url`, `flow_project_url`, `caption_tiktok`, `hashtags_tiktok`, `caption_shopee`, `hashtags_shopee`, `preview_video_path`, `thumb_path`, `reject_reason`, `review_note`, `retry_count`, `created_at`, `updated_at`.
7. **`content_scenes`**: `id`, `content_item_id`, `scene_no`, `mode` (`generate|extend`), `beat_summary_id`, `prompt_en`, `status` (`PENDING|RENDERING|DONE|FAILED|STALE`), `clip_local_path`, `preview_path`, `error_code`, `retry_count`, `UNIQUE(content_item_id, scene_no)`.
8. **`auto_pick_config`**: `key PRIMARY KEY`, `value_json`, `updated_at` (di-seed row `'default'`).
9. **`workers`**: `id PRIMARY KEY`, `status`, `desired_action`, `max_jobs_per_run`, `current_job_id`, `last_error_code`, `last_error_msg`, `last_screenshot_path`, `last_seen_at` (di-seed row `'default'`).
10. **`worker_jobs`**: `id`, `content_item_id`, `keyword_id`, `job_type` (`research|gemini_prompt|flow_render|upload`), `status` (`PENDING|LOCKED|DONE|FAILED|CANCELLED`), `worker_id`, `payload_json`, `error_message`, `attempts`, `locked_at`, `created_at`.
11. **`events_log`**: `id`, `content_item_id`, `actor`, `action`, `detail_json`, `created_at`.

12. **`performance_logs`**: `id`, `content_item_id` (nullable FK), `product_title`, `platform` (`tiktok|shopee|ig_reels|yt_shorts|other`), `hook_note`, `views`, `clicks`, `orders`, `commission_idr`, `recorded_date`, `source` (`manual|csv|email_digest|hermes`), `created_at`. Index: `(recorded_date DESC, id DESC)`.
13. **`candidate_pool`**: `id`, `keyword_id`, `keyword`, `product_id`, `listing_id`, `platform`, `title`, `shop_name`, `product_url UNIQUE`, `affiliate_url`, `price`, `commission_snapshot`, `commission_pct`, `commission_xtra`, `rating`, `review_count`, `shop_rating`, `shop_badge`, `sold_total`, `sold_30d`, `selection_score`, `selection_reason`, `image_urls_json`, `created_at`, `updated_at`. Index: `idx_candidate_pool_score (keyword, selection_score DESC)`.

## 4. Algoritma Auto-Pick Toko & Foto (`studio-api/src/scoring.rs`)
- **Parser angka Indonesia:** `"1,2 rb"` / `"1.2K"` → `1200`, `"3,5 jt"` / `"3.5M"` → `3500000`, `"12.400"` → `12400`, `"10rb+ terjual"` → `10000`.
- **Filter gugur (via `auto_pick_config`):** affiliate aktif, **`commission_pct >= 10.0`**, **`require_commission_xtra == true`** (wajib label KOMISI XTRA), **`sold_total/sold_30d >= 100`**, `rating_snapshot >= 4.6`, `shop_rating_snapshot >= 4.7` (bila ada), `review_count_snapshot >= 30`, `stock_ok == 1`, tidak dalam `cooldown_until`, bebas kata terlarang.
- **Weighted Rating (Bayesian):** `W = (v / (v + m)) * R + (m / (v + m)) * C` (default `m = 50`, `C = 4.6`).
- **Skor Gabungan (`0–100`):** 35% `velocity_score` (`delta_snapshot` ≥ 24 jam → `sold_30d_proxy` → `bestseller_rank`), 25% `sold_score` (`ln_1p`), 25% `trust_score` (`weighted_rating` + `shop_rating` + bonus badge), 15% `commission_score` (`+0.10` bila XTRA).
- **Auto-Pick Foto & Fallback:** filter ukuran `> 0`, sisi terpendek `>= 600 px`, rasio `0.33..=3.0`, deduplikasi hash, `quality_score >= 6.0`; otomatis fallback kandidat `#1 → #2 → #3`. Bila URL tidak valid atau tidak ada foto lolos skor → `RESEARCH_INCOMPLETE`.

## 5. Integrasi Google Flow via `gflow-cli` (`worker-windows/src/adapters/google_flow.ts`)
Hasil verifikasi *live* pada akun `flow.google.com`:
- **Mode worker:**
  - `WORKER_MODE=mock` — seluruh alur tanpa browser/kredit.
  - `WORKER_MODE=hybrid` — riset & prompt Gemini mock + **render Google Flow asli via `gflow-cli`**.
  - `WORKER_MODE=pro` — riset mock (Shopee disuplai Auto-Sync ekstensi) + **Gemini Web Pro asli (`gemini-webapi`)** + **Google Flow asli (`gflow-cli`)**.
  - `WORKER_MODE=live` — penuh (akan diaktifkan setelah Milestone 4b selesai).
- **Env konfigurasi (`worker.env`):**
  - `GFLOW_BIN=gflow`
  - `GFLOW_CLI_HOME=C:\affiliate-worker\gflow_home`
  - `GFLOW_PROFILE=<nama_folder_profile_tanpa_prefix>` *(otomatis dibuat `gflow auth login --browser chrome` dari akun Google)*
  - `GFLOW_MODEL=omni-1.2-flash`
  - `GFLOW_RENDER_MODE=r2v` *(default `r2v` multi-foto referensi asli; opsi `i2v`)*
  - `GFLOW_MAX_REFS=3` *(maks foto asli ke Gemini & Flow `r2v`: `omni-1.2-flash` maks `7`, `veo-lite` maks `3`)*
  - `GFLOW_DURATION=12` *(default `12s` untuk `omni-1.2-flash` 1 klip utuh 10–15s tanpa `extend`)*
  - `GFLOW_STRIP_AUDIO=1` *(default `1` — FFmpeg `-an` agar hasil video 100% bisu tanpa suara/musik)*
  - `ENABLE_ID_VOICEOVER=0` *(default `0` nonaktif; bisa diaktifkan lagi kapan saja)*
  - `GFLOW_MAX_CREDITS=20` *(opsional, batas aman kredit per scene)*
  - `GFLOW_BROWSER_VISIBILITY=auto` *(untuk `i2v`)*
  - `GFLOW_EXTEND_VISIBILITY=headed` *(default di kode; wajib `headed` untuk `extend` di `flow.google.com`)*
  - `GFLOW_EXTEND_WITH_REF=0` *(default `0`; jangan kirim `--ref` pada `extend`)*
  - `GFLOW_TIMEOUT_MS=600000`
- **Perilaku terverifikasi:**
  - `Scene 1`: `gflow video i2v <ref_image> <prompt_en> --aspect 9:16 --model veo-lite --out-file scene_1.mp4 --json`. Menghasilkan `veo_3_1_lite` portrait 9:16.
  - `Scene 2..N`: `gflow video extend <media_id> <prompt_en> --browser-visibility headed --yes --out-file scene_N.mp4 --json` (+ `--project`, `--max-credits`, **tanpa** `--ref` dan **tanpa** `--aspect`).
  - Pada akun Omni (`macaron_cookie_extend_4s`, ~12 kredit/segmen), klip tumbuh ***in-place*** pada `media_id` yang sama (`grewInPlace` → `concatClips` hanya menyalin file terakhir).
  - Parser JSON mendukung NDJSON bersarang (`error` / `problem`) dari `gflow` v0.120.0.
  - **Retry aman:** jeda `6s` sebelum membuka editor `extend`; auto-retry maks `3×` (backoff `10s`) **khusus** bila error menyebut `"nothing was clicked or submitted"` (mis. `Zzl0ze` 30s timeout — 0 kredit).
  - **Guard biaya & audio filter:** `google_flow.ts` selalu menjalankan `stripAudioTriggerWords` sebelum submit (termasuk item lama/retry) dan melakukan auto-retry `1×` dengan prompt visual yang disederhanakan khusus untuk `PUBLIC_ERROR_AUDIO_FILTERED` (`code 3`, dapat dimatikan via `GFLOW_RETRY_AUDIO_FILTER=0`). Untuk kasus selain itu, `charged === "maybe"` / `next_action === "reconcile"` tetap berhenti dengan `[NO_RETRY]` + detail error mentah. *(Tips akun Flow: aktifkan **`Return silent videos`** di Pengaturan proyek `flow.google.com` ikon gerigi kanan atas.)*
  - **Auth mapping:** `exit_code === 3` atau `next_action === "reauth"` (`exit_code === 2`) → `AuthRequiredError` (`PAUSED_AUTH`).

## 6. Integrasi Gemini Web Pro via `gemini-webapi` (`worker-windows/src/adapters/gemini_web.ts`)
Menggunakan `HanaokaYuzu/Gemini-API` (`gemini_webapi`) via `uv` agar tidak bergantung pada selector DOM F12 dan mendapatkan kualitas output penuh (model Pro eksplisit, upload foto asli resolusi penuh, JSON mentah):
- **Login tanpa F12 (`login-gemini.bat`):** `src/login_gemini.ts` membuka Chrome terisolasi ke `https://gemini.google.com/app`, menunggu user login lalu menekan `ENTER`, dan mengekspor `__Secure-1PSID` & `__Secure-1PSIDTS` dari domain `gemini.google.com` / `google.com` ke `config/gemini_cookies.json` (gitignored, dikecualikan dari ZIP).
- **Env konfigurasi (`worker.env`):**
  - `GEMINI_BRIDGE_BIN=uv` (pin `--python 3.12` lewat `GEMINI_PYTHON_VERSION` opsional agar wheel Windows `pydantic-core`/`orjson` tidak mencoba build Rust; bisa juga path Python langsung)
  - `GEMINI_MODEL=gemini-helium` (model live terdaftar pada akun Pro: `gemini-otomatis`, `gemini-helium`, `gemini-neon`; fallback 1× ke default bila tidak dikenali)
  - `GEMINI_COOKIES_FILE=C:\affiliate-worker\config\gemini_cookies.json`
  - `GEMINI_TIMEOUT_MS=360000`
- **Alur `gemini_bridge.py`:** isolasi `GEMINI_COOKIE_PATH` ke `config/.gwa_cache` → baca seluruh cookie (`cookies` map incl. `__Secure-1PSID`, `__Secure-1PSIDTS`, `__Secure-1PSIDCC`) → inject via `target.set(k, v, domain=".google.com", path="/", secure=True)` pada `curl_cffi` Cookies → `client.init(timeout=180, watchdog_timeout=120, auto_refresh=False)` dalam `asyncio.wait_for(45s)` → **total budget `240s` (`GEMINI_TOTAL_BUDGET_S`, di bawah `360s` Node kill)**, `generate_content` dibungkus `asyncio.wait_for(GEMINI_GENERATE_TIMEOUT_S=90s)` dengan **fallback otomatis 1× ke `default_fallback` bila model timeout/stall di `[Recovery]`** → bila terdeteksi *prompt echo*/JSON kosong, retry cepat 1× (`75s`) di sesi yang sama → simpan atomik rotasi cookie via `jar.jar` → emit 1 baris JSON (`ok`, `text`, `model_used`, `cookie_source`, `tier`, `url`) tanpa pernah mencetak cookie. Di sisi TS, `stripAudioTriggerWords` otomatis membersihkan kata pemicu `PUBLIC_ERROR_AUDIO_FILTERED`.
- **Validasi & Retry:** `parseAndValidateGeminiJson` menerima JSON murni atau *markdown fenced*, memaksa `scene 1 = generate` & `scene 2..N = extend`, mewajibkan `caption_tiktok` & `caption_shopee` terpisah, melakukan `1×` retry perbaikan JSON otomatis, dan memetakan `exit_code === 3` / `AUTH_REQUIRED` → `AuthRequiredError` (`PAUSED_AUTH`).

## 7. Kontrak API Utama (`studio-api`)
- Autentikasi terpisah: Admin (`Bearer ADMIN_TOKEN`) vs Worker (`Bearer WORKER_TOKEN` + opsional `CF-Access-Client-Id` & `CF-Access-Client-Secret`).
- `GET /api/health` — publik, cek hidup.
- `GET /api/events` — Admin, SSE stream (`keepalive` 20 detik).
- `GET/POST /api/keywords` — Admin, daftar/tambah kata kunci (otomatis enqueue job `research`).
- `GET /api/candidates?keyword=...&limit=100`, `POST /api/candidates/enqueue`, `DELETE /api/candidates/{id}` — Admin, daftar produk lolos filter (`candidate_pool`), antre massal `1–5` video per produk (`variant_index`, `variant_total`, `scenario_hint` di `payload_json`), serta hapus kandidat.
- `GET /api/items?status=...`, `GET/PATCH /api/items/{id}` — Admin.
- `POST /api/items/{id}/action` — Admin, transisi atomik (`BEGIN IMMEDIATE`, `409 Conflict` bila status tidak cocok): `approve`, `regen` (`from_scene_no`, `review_note`, tandai `STALE`), `reject` (`reason`, `cooldown_days`, hapus media), `cancel` (`DRAFTED`/`RENDERING` → `RENDER_FAILED`), dan `retry` (`RENDER_FAILED` → `RENDERING`/`flow_render` bila `prompt_en` sudah ada, atau `DRAFTED`/`gemini_prompt` bila belum).
- `GET /api/media/{id}?kind=video|ref|thumb` — Admin, HTTP `Range` (`206`), `Cache-Control: private`, anti path traversal.
- `GET/POST /api/performance`, `POST /api/performance/import`, `DELETE /api/performance/{id}` — Admin, kelola log performa manual / impor CSV/JSON (koma/titik koma) & ringkasan Top 5 + `prompt_context`.
- `GET /api/worker/performance-summary` — Worker (`WORKER_TOKEN`), ambil ringkasan `prompt_context` performa historis untuk disuntikkan ke `{{PERFORMANCE_MEMORY}}` pada Gemini Web Pro / Hermes.
- `GET/PUT /api/settings/auto-pick` — Admin.
- `GET /api/worker/status` & `POST /api/worker/control` (`START_BATCH|RESUME|STOP_GRACEFUL|STOP_NOW`) — Admin.
- `POST /api/worker/heartbeat` — Worker, lapor status & terima/hapus `desired_action` atomik.
- `POST /api/worker/claim` — Worker, auto-recover job `LOCKED` basi (`gemini_prompt`/`research` > `15m` → `PENDING`; `flow_render` > `25m` → `FAILED`/`RENDER_FAILED` anti double-billing), lalu ambil 1 job `PENDING` atomik (`BEGIN IMMEDIATE`) dengan urutan prioritas **`flow_render` → `gemini_prompt` → `research`**.
- `POST /api/worker/candidates` — Worker, setor kandidat + `listing_snapshots` untuk dihitung skor oleh Rust.
- `POST /api/worker/shopee-import` — Worker (`WORKER_TOKEN`), Auto-Sync dari `shopee-collector` v0.3.2: auto-upsert `research_keywords`, skor kandidat, simpan seluruh kandidat lolos filter (dengan URL CDN Shopee ter-allowlist) ke **`candidate_pool`** dan kembalikan `status: "POOL_UPDATED"` tanpa auto-queue job (`auto_queue: false` default). Bila `auto_queue: true`, unduh hingga 3 foto asli (anti-SSRF, validasi magic bytes JPEG/PNG/WebP, maks 5 MB) & antrekan `gemini_prompt`.
- `GET /api/worker/items/{id}/context` — Worker, ambil metadata item + daftar scene (`prompt_en`, `mode`, `flow_project_url`, `selected_image`).
- `GET /api/worker/media/{id}?kind=ref[&image_id=N|&slide=N]` — Worker, unduh 1 atau multi foto referensi asli produk sebelum Gemini / `gflow video r2v`.
- `POST /api/worker/complete` — Worker (`DefaultBodyLimit` **`50 MB`**), unggah foto terpilih, JSON scene, `preview.mp4` 720p, `thumb.jpg`, atau `debug_screenshot.png`.

## 8. Target Build & Deployment
- **STB #1:** `powershell -ExecutionPolicy Bypass -File deploy\build-stb-arm64.ps1` → `release/stb/studio-api-aarch64-linux-musl` (`7.69 MB`, SHA256 `b636eae56906f82505f1984605e9e629f943dae94ad1d0c06e726085ee9bdb56`) + `.sha256` di-commit ke `main` agar STB cukup `git pull` & verifikasi `sha256sum -c` (tanpa manual GitHub Release UI). Bind `127.0.0.1:<PORT>` (template `8787`, STB aktif `8788`).
- **Laptop Istri (ZIP):** `powershell -ExecutionPolicy Bypass -File deploy\pack-worker-zip.ps1` → `dist-packages\affiliate-worker-windows.zip` (berisi `package.json`, `package-lock.json`, `dist/`, `scripts/` tanpa `.pyc`, `config/` tanpa `worker.env`/`.env`/`gemini_cookies.json`, `start-worker.bat`, `login-gemini.bat`, `login-gflow.bat`, `login-sekali.bat`). Di laptop istri: `npm ci --omit=dev` + `uv tool install gflow-cli` + `login-gflow.bat` sekali + `login-gemini.bat` sekali + `start-worker.bat` harian.
- **GitHub:** `https://github.com/Arieumarella/affilate-studio.git` (branch `main`, tag `v0.1.0`, `v0.1.1`, `v0.2.0`).
