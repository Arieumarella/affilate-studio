# Product Requirements Document (PRD) — Affiliate Studio

## 1. Ringkasan Produk
**Affiliate Studio** adalah aplikasi web internal (*single-user*) untuk mengotomatiskan alur produksi konten video pendek affiliate **TikTok Shop** dan **Shopee Video** (vertikal 9:16), mulai dari **riset produk nyata otomatis**, **pemilihan toko terbaik (paling laris, paling laju, rating bagus)**, **ekstraksi link barang/affiliate**, **pemilihan foto asli terbersih**, pembuatan prompt per scene via **Gemini Web**, render video multi-scene (`i2v` + `extend`) via **Google Flow (`gflow-cli`)**, hingga **Meja QC** (*human-in-the-loop*: Approve / Regen / Reject).

## 2. Latar Belakang & Tujuan
- Memangkas waktu kerja manual dari hulu ke hilir: riset toko, ambil foto, tulis prompt, render per scene, tunggu render, dan unduh video.
- Memastikan barang yang tampil di video **100% identik** dengan listing rujukan nyata (tidak ada desain/gambar produk fiktif dari AI).
- Memanfaatkan aset yang sudah dimiliki tanpa biaya API video tambahan di tahap awal:
  - **STB #1 (ARM64)** yang menjalankan Hermes Agent (`CuanMania_bot`), 9Router, `cloudflared`, dan binary tunggal `studio-api`.
  - **Langganan Google Pro** di **Gemini Web biasa** (bukan custom Gem) dan **Google Flow** (diotomatiskan lewat **`gflow-cli`** agar lebih stabil tanpa selector DOM Flow).
  - **Laptop Dev (User)** untuk pengembangan dan *cross-compile* ARM64.
  - **Laptop Istri (Windows)** khusus sebagai **Browser & Render Worker** (menjalankan `worker-windows`, `gflow-cli`, dan `ffmpeg`).
- Menjaga kualitas konten dan keamanan akun dengan **1 gerbang QC manusia wajib** di **Meja QC** sebelum tayang.

## 3. Pembagian Peran 3 Perangkat
| Perangkat | Peran | Beban / Instalasi |
| :--- | :--- | :--- |
| **Laptop Dev (User)** | Ngoding (Antigravity / OpenCode), *build* UI, *cross-compile* binary Rust ARM64 (`cargo-zigbuild` + `zig`), dan kemas ZIP worker. | Rust, `w64devkit`, Zig, `cargo-zigbuild`, Node.js, FFmpeg, Git |
| **STB #1 (ARM64)** | Server utama (`studio-api` Rust `v0.2.0`, `7.24 MB` via `git pull` `release/stb/` + SQLite WAL + Embedded UI), `cloudflared`, Hermes Agent (`CuanMania_bot`), dan 9Router. **Tidak** menjalankan Python/Chromium/`gflow-cli`/FFmpeg. | 1 binary statis Rust, RAM & eMMC sangat ringan |
| **Laptop Istri (Windows)** | **Worker** (`C:\affiliate-worker`): Gemini Web Pro (**`gemini-webapi`** via `uv`, tanpa F12) + render Google Flow (**`gflow-cli`** via `uv`) + `ffmpeg` + ekstensi **`shopee-collector/` v0.3.0** di Chrome harian. | Node.js LTS, FFmpeg, Google Chrome, `uv` + `gflow-cli`, folder `C:\affiliate-worker` |
| **HP / Browser User** | Akses dashboard lewat Cloudflare Tunnel untuk memantau antrean, klik *Jalankan Worker Browser*, dan melakukan QC. | Browser modern (responsif / PWA-friendly) |

## 4. Alur Utama End-to-End (Tanpa Approve #1 Manual)
```text
[1. Hermes STB (cron 6b6fd65052fe)]
     Kirim kata kunci tren ──► tabel research_keywords
[2. Worker Laptop Istri — Riset & Seleksi Otomatis]  (Milestone 4 — PENDING selector F12)
     • Cari 10–15 kandidat terlaris di Affiliate Center (read-only)
     • Filter gugur + skor: Paling Laju (35%) + Paling Laris (25%)
       + Rating/Reputasi (25%) + Komisi (15%) -> Auto-Pick Toko #1
     • Ekstrak product_url kanonikal + affiliate_url (bila tersedia)
     • Unduh multi-foto galeri asli -> filter teknis + skor vision
       -> Auto-Pick Foto terbersih (fallback ke toko #2 jika foto #1 buruk)
[3. Worker Laptop Istri — Produksi Video Otomatis]
     • Gemini Web Pro via `gemini-webapi` 2.1.1 (Milestone 5b — SELESAI & VERIFIED PRO `gemini-helium`)
       -> kirim hingga 3 foto asli produk sekaligus (adaptif semua kategori + HALAL bila relevan)
       -> output 1 scene 8–10 detik (UGC handheld 3 beat `0–2s/2–6s/6–9s`) + `hook_banner_id` + `voiceover_id` + caption TikTok/Shopee terpisah
     • Google Flow via `gflow-cli` (SELESAI & LIVE-VERIFIED)
       -> default `gflow video r2v` multi-foto referensi (hingga 3 foto untuk `veo-lite`, fallback 1× ke `i2v`)
       -> FFmpeg ASS + `edge-tts` gratis (banner hook kuning 0–2.6s, subtitle pill, VO `+14%`, BGM opsional `8%`) -> preview 720p -> upload STB
[4. Meja QC — Satu-Satunya Gerbang Review User]  (SELESAI)
     Tampil berdampingan: preview video 9:16 + foto asli terpilih + toko +
     rating/ulasan + velocity + komisi + product_url + affiliate_url.
     • Approve -> kunci antrean upload
     • Regen   -> ulang dari scene yang meleset (scene >= X ditandai STALE)
     • Reject  -> hapus media, simpan ID produk + cooldown_until
```

> **Status uji coba saat ini:** `WORKER_MODE=hybrid` sudah **berhasil live end-to-end** (mock riset/Gemini + Google Flow asli + FFmpeg + upload STB + Meja QC). Mode **`WORKER_MODE=pro`** sudah siap dipakai dengan **Gemini Web Pro asli (`gemini-webapi`) + Google Flow asli (`gflow-cli`)** cukup dengan menjalankan `login-gemini.bat` sekali di laptop istri.

## 5. Fitur Utama (MVP)

### 5.1. Overview & Worker Control Bar (Selesai)
- Status real-time worker (`OFFLINE`, `IDLE_STANDBY`, `STARTING`, `RUNNING`, `PAUSED_AUTH`, `PAUSED_ERROR`, `STOPPING`) dengan **SSE Live** & background heartbeat saat render panjang.
- Input `max_jobs_per_run` (default `3`, rentang `1–10`).
- Tombol kendali: **Jalankan Worker Browser**, **Hentikan Setelah Job Ini**, **Stop Paksa**, dan **Sudah Beres, Lanjutkan** (saat `PAUSED_AUTH`/`PAUSED_ERROR`).
- Ringkasan jumlah antrean per status (`PENDING` keyword, `RENDERING`, `PENDING_QC`, `APPROVED`, `RESEARCH_INCOMPLETE`, `RENDER_FAILED`).

### 5.2. Antrean Riset & Kata Kunci (Selesai UI & API; Adapter Live Pending)
- Menerima kata kunci dari cronjob **Radar Affiliate (`6b6fd65052fe`)**, Telegram `CuanMania_bot`, atau tambah manual cadangan.
- Konfigurasi **Auto-Pick** (ambang rating, ulasan minimum, komisi minimum, resolusi foto minimum, skor kebersihan foto, parameter Bayesian, bobot skor, dan kata/kategori terlarang).

### 5.3. Meja QC (Layar Inti — Selesai)
- Preview video 9:16 (720p) berdampingan dengan **foto asli toko terpilih**.
- Menampilkan metadata transparan: `shop_name`, `product_url`, `affiliate_url`, `rating_snapshot`, `review_count_snapshot`, `sold_total_snapshot`, `velocity_per_day` (`velocity_source`), `commission_pct`, `selection_reason`, dan `quality_reason` foto.
- Daftar scene (`Scene 1: generate`, `Scene 2..N: extend`) + editor langsung **Caption & Hashtag TikTok** vs **Shopee** (terpisah).
- Aksi atomik: **Approve**, **Regen (dari Scene X)** + `review_note`, **Reject** + alasan (`cooldown_until` default 30 hari), dan perlindungan *double-tap* (`409 Conflict`).

### 5.4. Antrean & Distribusi (Selesai)
- Daftar item `APPROVED` siap posting dengan tombol *one-click copy* caption, hashtag, `product_url`, `affiliate_url`, dan unduh preview.
- Tab `RENDERING`, `REJECTED`, `EXPIRED`, `RESEARCH_INCOMPLETE`, dan `RENDER_FAILED` beserta sisa masa *cooldown* / alasan gagal.

### 5.5. Pengaturan Auto-Pick (Selesai)
- Pengaturan `auto_pick_config` langsung tersimpan ke SQLite STB via `GET/PUT /api/settings/auto-pick`.
- Template prompt Gemini disimpan di `worker-windows/config/gemini_prompt_template.txt`. *(Pencatatan manual performa/komisi produk direncanakan pasca-MVP.)*

### 5.6. Memori Performa Closed-Loop (Selesai)
- Tab **Performa** menyimpan hasil tayangan, klik, order, komisi (Rp), dan catatan hook ke tabel `performance_logs` (input cepat manual, dropdown tautan ke item video studio, serta impor CSV mingguan koma/titik koma).
- Menampilkan KPI total, **Top 5 produk & hook paling cuan**, serta kotak **Memori AI** yang otomatis disuntikkan ke **Gemini Web Pro** (`GET /api/worker/performance-summary`) agar hook/angle skrip berikutnya makin tajam.
- Kolom `source` sudah mendukung `'manual'`, `'csv'`, `'email_digest'`, dan `'hermes'` untuk integrasi pembaca laporan Gmail/Hermes di masa depan.

### 5.7. Halaman Panduan / Tutorial & Penjelasan Proses Live (Selesai)
- Tab **Panduan** memuat alur visual 4 langkah (lengkap dengan tombol loncat ke tab terkait), fungsi setiap menu, aturan kualitas video 8–10s `r2v`, dan FAQ troubleshooting cepat (`OFFLINE`, `PAUSED_AUTH`, `Antrean kosong`, BGM, ganti suara pria/wanita).
- Panel **Proses Berjalan Sekarang** di Overview menampilkan spinner, *mini-stepper* (`Riset / Foto Asli → Gemini Pro → Flow r2v + VO → Meja QC`), estimasi waktu, dan keterangan jelas di setiap status/tombol/aksi.

## 6. Non-Functional Requirements & Batasan
- **Keamanan:** Server Rust wajib mengikat hanya ke `127.0.0.1:<PORT>` (template default `8787`, STB aktif saat ini memakai port kosong non-bentrok `8788`). Trafik publik melewati **Cloudflare Tunnel** (dan opsional **Cloudflare Access**: Email OTP untuk dashboard + Service Token untuk `/api/worker/*`). Endpoint worker selalu wajib `Bearer WORKER_TOKEN` (perbandingan *constant-time*).
- **Pengaman Kredit Flow:** Adapter `gflow-cli` mendukung `--max-credits`, auto-retry aman hanya bila `"nothing was clicked or submitted"` (0 kredit), dan `[NO_RETRY]` bila `charged=maybe` ambigu.
- **Anti-Spam / Risiko Akun:** Batch riset & render berjalan serial (`concurrency = 1`), batas kecil per sesi. Tidak ada *auto-upload* langsung ke TikTok/Shopee di MVP awal.
- **Isolasi Data Lama:** File `/root/.hermes-cuan/SENT_IDEAS.md` (163 entri B2C lama) **tidak boleh** dibaca, diubah, atau dihapus.
- **Umur eMMC STB:** SQLite mode `WAL`, file `.mp4` mentah disimpan di `raw_videos/` laptop worker (auto-clean `7–14` hari), hanya preview 720p + thumbnail JPG + foto referensi yang disimpan di STB.
- **Isolasi Laptop Istri:** Profil browser riset/Gemini terpisah di `C:\affiliate-worker\chrome_profile` dan sesi Google Flow terpisah di `C:\affiliate-worker\gflow_home` tanpa menyentuh Chrome harian istri. *(Untuk riset Shopee Affiliate ID, `shopee-collector/` v0.3.0 berjalan *read-only* di Chrome harian normal dengan **Auto-Sync background**: nol CAPTCHA, nol download JSON, deduplikasi `item_id`, filter keyword, dan otomatis mengirim kandidat + foto asli CDN ke `POST /api/worker/shopee-import`.)*

## 7. Kriteria Keberhasilan MVP
1. **[TERCAPAI]** `studio-api` terkompilasi statis ke `aarch64-unknown-linux-musl` (`v0.2.0`, `7.24 MB` di `release/stb/`, limit upload `50 MB`, update STB via `git pull`) dan berjalan stabil di loopback STB #1.
2. **[TERCAPAI]** Parser angka Indonesia (`rb`/`jt`), *weighted rating*, *velocity delta snapshot*, `POST /api/worker/shopee-import`, `performance_logs`, guard `ALREADY_QUEUED`, dan multi-ref `?image_id=`/`?slide=` + `voiceover_id` lulus seluruh `cargo test` (`17/17 passed`).
3. **[TERCAPAI]** Status worker berubah otomatis `OFFLINE` → `IDLE_STANDBY` (`Live`) saat `start-worker.bat` dijalankan di laptop istri.
4. **[SEBAGIAN TERCAPAI]** Pipeline `hybrid` sudah jalan *live*, **`shopee-collector/` v0.3.0** (Auto-Sync) & **Milestone 5b (`gemini-webapi`, `WORKER_MODE=pro`)** sudah selesai dan lulus unit test. Tinggal uji login live `login-gemini.bat` dan implementasi **Milestone 4b** (`tiktok_affiliate.ts`).
5. **[TERCAPAI]** Aksi `Approve`, `Regen`, dan `Reject` aman dari *double-tap* (`409 Conflict`).
