# Technical Specification — Affiliate Studio

## 1. Arsitektur 3 Perangkat

```text
[HP / Browser User]
       │ HTTPS
       ▼
[Cloudflare Edge + Cloudflare Access (Email OTP / SSO)]
       │ Encrypted Tunnel
       ▼
[STB #1: cloudflared] ──► http://127.0.0.1:8080 (loopback only)
                             │
                             ▼
                  [studio-api (1 Rust Binary)]
                  ├── Axum HTTP + SSE (keepalive 20s)
                  ├── SQLite WAL (rusqlite bundled)
                  ├── Embedded UI (React + Vite via rust-embed)
                  └── Local Media Dir (product_images, preview 720p, thumbs)
                             ▲
                             │ HTTPS + CF Service Token + Bearer WORKER_TOKEN
                             │ (Pull / Heartbeat tiap 4 detik)
                  [Laptop Istri (Windows)]
                  ├── C:\affiliate-worker\dist\daemon.js (Node.js LTS)
                  ├── Playwright Chromium (headed, persistent profile)
                  │    ├── Riset: TikTok Shop Affiliate / Shopee Affiliate (read-only)
                  │    ├── Prompt & Photo Vision: Gemini Web (gemini.google.com/app)
                  │    └── Render: Google Flow (labs.google/fx/tools/flow)
                  ├── FFmpeg (preview 720p +faststart, thumb, concat)
                  └── raw_videos/ (arsip .mp4 asli, auto-clean 7–14 hari)
```

## 2. Struktur Monorepo (`affiliate-studio`)
```text
affiliate-studio/
├── PRD.md
├── SPEC.md
├── AGENTS.md
├── .gitignore
├── studio-api/                  # Rust (Axum + rusqlite bundled + rust-embed)
│   ├── Cargo.toml
│   ├── migrations/
│   │   └── 001_init.sql
│   └── src/
│       ├── main.rs
│       └── scoring.rs           # Parser rb/jt, weighted_rating, velocity delta, auto-pick
├── studio-web/                  # Frontend React + Vite + Tailwind (build -> dist/)
└── worker-windows/              # TypeScript -> compile ke dist/ untuk laptop istri
    ├── package.json
    ├── tsconfig.json
    ├── config/
    │   ├── worker.env.example
    │   ├── auto_pick_config.json
    │   ├── gemini_prompt_template.txt
    │   ├── gemini_selectors.json
    │   ├── flow_selectors.json
    │   ├── tiktok_affiliate_selectors.json
    │   └── shopee_affiliate_selectors.json
    ├── src/
    │   ├── daemon.ts
    │   ├── media.ts
    │   └── adapters/
    │       ├── mock.ts
    │       ├── tiktok_affiliate.ts
    │       ├── shopee_affiliate.ts
    │       ├── gemini_web.ts
    │       └── google_flow.ts
    ├── start-worker.bat         # menjalankan `node dist\daemon.js`
    └── login-sekali.bat         # membuka Chromium profil khusus untuk login awal
```

## 3. Skema Database SQLite (`001_init.sql`)
Wajib mengaktifkan:
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
```

### Tabel Inti
1. **`research_keywords`**:
   - `id`, `keyword`, `niche`, `platform_target` (`tiktok|shopee|both`), `status` (`PENDING|SEARCHING|SEARCHED|FAILED`), `source` (`hermes_cron|telegram|manual`), `created_at`.
2. **`products`**:
   - `id`, `fingerprint UNIQUE`, `source`, `title`, `physical_notes`, `cooldown_until`, `created_at`.
3. **`platform_listings`**:
   - `id`, `product_id REFERENCES products(id)`, `platform` (`tiktok|shopee`), `is_primary` (`0|1`), `match_status` (`PRIMARY|VERIFIED_MATCH|UNVERIFIED|NOT_MATCHED`),
   - `shop_name`, `product_url`, `affiliate_url`, `price_snapshot`,
   - `commission_snapshot`, `commission_pct REAL`, `commission_xtra INTEGER DEFAULT 0`,
   - `rating_snapshot REAL`, `review_count_snapshot INTEGER`, `shop_rating_snapshot REAL`, `shop_badge TEXT`,
   - `sold_total_snapshot INTEGER`, `sold_30d_snapshot INTEGER`, `rank_position INTEGER`,
   - `weighted_rating REAL`, `velocity_per_day REAL`, `velocity_source TEXT` (`delta_snapshot|sold_30d_proxy|bestseller_rank`),
   - `selection_score REAL`, `selection_reason TEXT`, `stock_ok INTEGER DEFAULT 1`, `snapshot_at`.
4. **`listing_snapshots`** (riwayat untuk menghitung laju penjualan riil antar sesi):
   - `id`, `platform`, `product_url`, `sold_total INTEGER`, `sold_30d INTEGER`, `review_count INTEGER`, `rating REAL`, `commission_pct REAL`, `captured_at`.
   - Index: `(platform, product_url, captured_at DESC)`.
5. **`product_images`**:
   - `id`, `product_id`, `listing_id`, `slide_no`, `local_path`, `width INTEGER`, `height INTEGER`, `quality_score REAL`, `quality_reason TEXT`, `is_selected INTEGER DEFAULT 0`.
6. **`content_items`**:
   - `id`, `product_id`, `primary_listing_id REFERENCES platform_listings(id)`,
   - `status` (`DRAFTED|RENDERING|PENDING_QC|APPROVED|UPLOADED|REJECTED|EXPIRED|RESEARCH_INCOMPLETE|RENDER_FAILED`),
   - `storyboard_mode` (`ai_recommend|custom`), `storyboard_input`, `qc_mode` (`full_chain|pause_after_scene_1`),
   - `gemini_chat_url`, `flow_project_url`,
   - `caption_tiktok`, `hashtags_tiktok`, `caption_shopee`, `hashtags_shopee`,
   - `preview_video_path`, `thumb_path`, `reject_reason`, `review_note`, `retry_count`, `created_at`, `updated_at`.
7. **`content_scenes`**:
   - `id`, `content_item_id`, `scene_no`, `mode` (`generate|extend`), `beat_summary_id`, `prompt_en`,
   - `status` (`PENDING|RENDERING|DONE|FAILED|STALE`), `clip_local_path`, `preview_path`, `error_code`, `retry_count`,
   - `UNIQUE(content_item_id, scene_no)`.
8. **`auto_pick_config`**:
   - `key PRIMARY KEY`, `value_json`, `updated_at` (menyimpan ambang rating, komisi, ulasan, resolusi foto, bobot skor toko, skor kebersihan foto minimum, dan daftar kata terlarang).
9. **`workers`**, **`worker_jobs`**, **`events_log`**:
   - `workers`: `id`, `status`, `desired_action`, `max_jobs_per_run`, `current_job_id`, `last_error_code`, `last_error_msg`, `last_screenshot_path`, `last_seen_at`.
   - `worker_jobs`: `id`, `content_item_id` (nullable untuk job `research`), `keyword_id` (nullable), `job_type` (`research|gemini_prompt|flow_render|upload`), `status`, `worker_id`, `payload_json`, `error_message`, `attempts`, `locked_at`, `created_at`.
   - `events_log`: `id`, `content_item_id`, `actor`, `action`, `detail_json`, `created_at`.

## 4. Algoritma Auto-Pick Toko & Foto (`studio-api/src/scoring.rs`)

### 4.1. Parser Angka Indonesia
- Wajib mengubah teks penjualan/ulasan menjadi integer: `"1,2 rb"` / `"1.2K"` → `1200`, `"3,5 jt"` / `"3.5M"` → `3500000`, `"12.400"` → `12400`.

### 4.2. Filter Gugur Otomatis (Configurable via `auto_pick_config`)
- Program affiliate aktif & `commission_pct >= min_commission_pct` (default `5.0`).
- `rating_snapshot >= min_product_rating` (default `4.6`).
- `shop_rating_snapshot >= min_shop_rating` (default `4.7`, bila tersedia di DOM).
- `review_count_snapshot >= min_review_count` (default `30`).
- `stock_ok == 1` & tidak sedang dalam `cooldown_until`.
- Tidak mengandung kata/kategori terlarang.

### 4.3. Weighted Rating (Bayesian)
$$W = \frac{v}{v + m} \cdot R + \frac{m}{v + m} \cdot C$$
Default: $m = 50$, $C = 4.6$. Memastikan produk rating `4.8` (`2000` ulasan) selalu mengalahkan rating `5.0` (`5` ulasan).

### 4.4. Skor Gabungan Akhir (`0–100`, dinormalisasi antar kandidat 1 keyword)
- **35% `velocity_score` (Paling Laju)**:
  - Prioritas 1 (`delta_snapshot`): `(sold_now - sold_prev) / delta_hari` dari `listing_snapshots` bila ada riwayat $\ge 24$ jam.
  - Prioritas 2 (`sold_30d_proxy`): `sold_30d / 30`.
  - Prioritas 3 (`bestseller_rank`): invers `rank_position` dari tab/filter terlaris.
- **25% `sold_score` (Paling Laris)**: normalisasi `log1p(sold_30d_snapshot || sold_total_snapshot)`.
- **25% `trust_score` (Rating & Reputasi)**: gabungan `weighted_rating` + `shop_rating` + bonus kecil badge tepercaya (`mall`, `star_plus`, `official`).
- **15% `commission_score` (Kelayakan Komisi)**: normalisasi `commission_pct` + bonus kecil bila `commission_xtra == 1`.

### 4.5. Auto-Pick Foto & Fallback Peringkat Toko
1. Worker mengunduh slide galeri asli (1–5 foto) dari kandidat terbaik lewat sesi browser login.
2. Filter teknis lokal: tolak file rusak (`0 byte`), resolusi sisi terpendek `< 600 px`, rasio ekstrem, dan duplikat.
3. Kirim foto tersisa ke **Gemini Web** / *vision* untuk skor kebersihan `0–10` (produk utuh, minim stiker promo/watermark, latar & cahaya jelas).
4. Jika foto terbaik skornya `< min_photo_quality` (default `6.0`), **otomatis fallback ke kandidat toko peringkat #2, #3, dst.**
5. **Validasi Gate**: Jika tidak ada `product_url` kanonikal valid atau tidak ada `product_images` dengan `is_selected = 1`, tandai item **`RESEARCH_INCOMPLETE`** dan **hentikan** sebelum masuk Gemini Web / Google Flow.

## 5. Kontrak API Utama (`studio-api`)
- Autentikasi terpisah: Admin (`Bearer ADMIN_TOKEN` + Cloudflare Access di edge) vs Worker (`Bearer WORKER_TOKEN` + `CF-Access-Client-Id` & `CF-Access-Client-Secret`).
- `GET /api/health` — cek hidup.
- `GET /api/events` — SSE stream (`keepalive` tiap 20 detik).
- `POST /api/keywords` — terima kata kunci baru dari cronjob Hermes (`6b6fd65052fe`) atau manual.
- `GET /api/items?status=...` — daftar item dengan filter + detail listing, foto terpilih, dan scene.
- `PATCH /api/items/{id}` — edit caption, hashtag, atau prompt scene.
- `POST /api/items/{id}/action` — transisi atomik (`WHERE status = 'PENDING_QC'`, `409 Conflict` bila dobel): `approve`, `regen` (`from_scene_no`, `review_note`, tandai `STALE`), `reject` (`reason`, `cooldown_days`, hapus media).
- `GET /api/media/{id}?kind=video|ref|thumb` — dukung **HTTP `Range`** (`206 Partial Content`), `Cache-Control: private`, anti *path traversal*.
- `GET /api/worker/status` & `POST /api/worker/control` (`START_BATCH|RESUME|STOP_GRACEFUL|STOP_NOW`).
- `POST /api/worker/heartbeat` — lapor status & terima `desired_action` atomik.
- `POST /api/worker/claim` — ambil 1 job `PENDING` atomik (`BEGIN IMMEDIATE`).
- `POST /api/worker/candidates` — setor kandidat hasil riset + `listing_snapshots` untuk dihitung skornya oleh backend Rust dan menerima pemenang peringkat #1, #2, dst.
- `POST /api/worker/complete` — unggah foto terpilih, JSON scene, `preview.mp4` 720p, `thumb.jpg`, atau `debug_screenshot.png`.

## 6. Target Build & Deployment
- **STB #1**: `cargo zigbuild --release --target aarch64-unknown-linux-musl` (`rusqlite` `bundled`, TLS `rustls`). Bind `127.0.0.1:8080`.
- **Laptop Istri (ZIP)**: compile `tsc` ke `dist/`; paket berisi `package.json`, `package-lock.json`, `dist/`, `config/`, `start-worker.bat`, `login-sekali.bat` (tanpa `node_modules/`, `chrome_profile/`, `raw_videos/`). Di laptop istri cukup `npm ci --omit=dev` dan `npx playwright install chromium`.