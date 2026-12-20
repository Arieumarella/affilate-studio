# AGENTS.md — Aturan Pengembangan untuk Antigravity

Bacalah `PRD.md` dan `SPEC.md` secara menyeluruh sebelum mulai menulis atau mengubah kode.

## 1. Alur Kerja Bertahap (Wajib)
- **Jangan membangun seluruh proyek sekaligus.** Kerjakan per milestone berurutan dan tunggu konfirmasi user setiap selesai 1 milestone:
  1. `studio-api/` (Rust + migrasi SQLite + `scoring.rs` + `cargo test`)
  2. `studio-web/` (UI responsif + build statis + embed via `rust-embed`)
  3. `worker-windows/` (daemon, `media.ts`, `mock.ts`, `start-worker.bat`)
  4. Adapter `tiktok_affiliate.ts` & `shopee_affiliate.ts` (setelah user kirim selector F12)
  5. Adapter `gemini_web.ts` & `google_flow.ts` (setelah user kirim selector F12)
  6. Packaging (`cargo zigbuild` ARM64, template `systemd` STB, dan script kemas ZIP worker)

## 2. Aturan Keamanan & Arsitektur (Ketat)
- **Server Rust (`studio-api`) wajib bind ke `127.0.0.1:8080`**, dilarang bind ke `0.0.0.0`.
- **Dilarang hardcode secret/token** (`ADMIN_TOKEN`, `WORKER_TOKEN`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`).
- Gunakan **constant-time comparison** untuk validasi bearer token.
- Route `/api/media/{id}` wajib memvalidasi path kanonikal (*anti path traversal*), mendukung HTTP `Range`, dan mengirim header `Cache-Control: private`.
- **Jangan menyentuh `/root/.hermes-cuan/SENT_IDEAS.md`** (arsip B2C lama).
- **Dilarang mendesain/meng-generate gambar produk pengganti menggunakan AI.** Foto referensi yang dikirim ke Gemini Web & Google Flow wajib berasal dari file asli `product_images` (`is_selected = 1`).
- **Dilarang melewati validasi link & foto.** Jika `product_url` kosong atau foto terpilih belum lolos skor, set status **`RESEARCH_INCOMPLETE`**.
- **Jangan mengarang harga/diskon** di template prompt Gemini; wajib pisahkan caption & hashtag TikTok vs Shopee.

## 3. Aturan Kode `worker-windows` (Khusus Laptop Istri)
- Semua selector DOM untuk **TikTok Affiliate**, **Shopee Affiliate**, **Gemini Web**, dan **Google Flow** **wajib** disimpan di file JSON di dalam `config/`. Dilarang hardcode CSS selector/XPath di file `.ts`.
- Selalu jalankan `chromium.launchPersistentContext` dengan `headless: false` dan profil terisolasi (`CHROME_PROFILE_DIR`).
- Saat terdeteksi login/2FA/CAPTCHA (`AUTH_REQUIRED`), **jangan menutup jendela browser** agar user bisa menyelesaikannya langsung lalu klik *Lanjutkan*.
- Gunakan `worker.lock` untuk mencegah bentrok profil Chromium.
- `worker-windows/package.json` wajib menaruh `playwright` dan `dotenv` di `dependencies`, dan hasil `tsc` masuk ke `dist/` sehingga `start-worker.bat` di laptop istri cukup menjalankan `node dist\daemon.js`.

## 4. Aturan SQLite, Skoring & Pengujian Rust (`cargo test`)
- Aktifkan `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;` dan `busy_timeout`.
- Semua operasi `worker_claim`, `heartbeat` (`desired_action`), dan `/api/items/{id}/action` wajib memakai transaksi **`BEGIN IMMEDIATE`**.
- Gunakan `rusqlite` fitur `bundled` agar *cross-compile* ke `aarch64-unknown-linux-musl` berjalan mulus.
- Wajib menulis `cargo test` untuk:
  1. Parser angka Indonesia (`"1,2 rb"` → `1200`, `"3,5 jt"` → `3500000`).
  2. Perhitungan `weighted_rating` (memastikan `4.8` dengan `2000` ulasan mengalahkan `5.0` dengan `5` ulasan).
  3. Perhitungan `velocity_per_day` (`delta_snapshot` vs fallback `sold_30d_proxy` / `bestseller_rank`).
  4. Fallback peringkat toko `#1 -> #2` bila foto `#1` gagal skor kebersihan.
  5. *Double-tap* `approve` (`409 Conflict`) dan *regen* dari Scene 2 (`STALE` hanya pada scene `>= 2`).

## 5. `.gitignore` Wajib
Kecualikan: `.env`, `worker.env`, `*.db`, `*.db-wal`, `*.db-shm`, `target/`, `node_modules/`, `dist/`, `chrome_profile/`, `raw_videos/`, `debug_artifacts/`, `worker.lock`.