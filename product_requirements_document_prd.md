# Product Requirements Document (PRD) — Affiliate Studio

## 1. Ringkasan Produk
**Affiliate Studio** adalah aplikasi web internal (*single-user*) untuk mengotomatiskan alur produksi konten video pendek affiliate **TikTok Shop** dan **Shopee Video** (vertikal 9:16), mulai dari **riset produk nyata otomatis**, **pemilihan toko terbaik (paling laris, paling laju, rating bagus)**, **ekstraksi link barang/affiliate**, **pemilihan foto asli terbersih**, pembuatan prompt per scene via **Gemini Web**, render video multi-scene (`generate` + `extend`) via **Google Flow**, hingga **Meja QC** (*human-in-the-loop*: Approve / Regen / Reject).

## 2. Latar Belakang & Tujuan
- Memangkas waktu kerja manual dari hulu ke hilir: riset toko, ambil foto, tulis prompt, paste per scene, tunggu render, dan unduh video.
- Memastikan barang yang tampil di video **100% identik** dengan listing rujukan nyata (tidak ada desain/gambar produk fiktif dari AI).
- Memanfaatkan aset yang sudah dimiliki tanpa biaya API video tambahan di tahap awal:
  - **STB #1 (ARM64)** yang menjalankan Hermes Agent (`CuanMania_bot`), 9Router, dan Cloudflare Tunnel.
  - **Langganan Google Pro** di **Gemini Web biasa** (bukan custom Gem) dan **Google Flow**.
  - **Laptop Dev (User)** untuk pengembangan di Antigravity dan *cross-compile*.
  - **Laptop Istri (Windows)** khusus sebagai **Browser Worker** ringan tanpa instalasi tools pemrograman.
- Menjaga kualitas konten dan keamanan akun dengan **1 gerbang QC manusia wajib** di **Meja QC** sebelum tayang.

## 3. Pembagian Peran 3 Perangkat
| Perangkat | Peran | Beban / Instalasi |
| :--- | :--- | :--- |
| **Laptop Dev (User)** | Ngoding di Antigravity, *build* UI, *cross-compile* binary Rust ARM64 (`cargo-zigbuild`), dan kemas ZIP worker. | Antigravity, Rust, Zig, Node.js, Git |
| **STB #1 (ARM64)** | Server utama (`studio-api` Rust + SQLite WAL + Embedded UI), `cloudflared`, Hermes Agent (`CuanMania_bot`), dan 9Router. | 1 binary statis Rust, RAM sangat ringan |
| **Laptop Istri (Windows)** | **Browser Worker** (`headed` Chromium terisolasi) untuk riset Affiliate Center + Gemini Web + Google Flow + `ffmpeg`. | Hanya Node.js LTS, FFmpeg, Playwright Chromium, dan folder `C:\affiliate-worker` |
| **HP / Browser User** | Akses dashboard lewat Cloudflare Tunnel untuk memantau antrean, klik *Jalankan Worker Browser*, dan melakukan QC. | Browser modern (responsif / PWA) |

## 4. Alur Utama End-to-End (Tanpa Approve #1 Manual)
```text
[1. Hermes STB (cron 6b6fd65052fe)]
     Kirim kata kunci tren ──► tabel research_keywords
[2. Worker Laptop Istri — Riset & Seleksi Otomatis]
     • Cari 10–15 kandidat terlaris di Affiliate Center (read-only)
     • Filter gugur + skor: Paling Laju (35%) + Paling Laris (25%)
       + Rating/Reputasi (25%) + Komisi (15%) -> Auto-Pick Toko #1
     • Ekstrak product_url kanonikal + affiliate_url (bila tersedia)
     • Unduh multi-foto galeri asli -> filter teknis + skor vision
       -> Auto-Pick Foto terbersih (fallback ke toko #2 jika foto #1 buruk)
[3. Worker Laptop Istri — Produksi Video Otomatis]
     • Tab Gemini Web  -> unggah foto asli terpilih -> JSON scene + caption
     • Tab Google Flow -> unggah foto yang sama -> Scene 1 + Extend -> .mp4
     • FFmpeg lokal    -> preview 720p (+faststart) + thumbnail -> STB
[4. Meja QC — Satu-Satunya Gerbang Review User]
     Tampil berdampingan: preview video 9:16 + foto asli terpilih + toko +
     rating/ulasan + velocity + komisi + product_url + affiliate_url.
     • Approve -> kunci antrean upload
     • Regen   -> ulang dari scene yang meleset (atau tombol opsional Ganti Toko/Foto)
     • Reject  -> hapus media, simpan ID produk + cooldown_until
```

## 5. Fitur Utama (MVP)

### 5.1. Overview & Worker Control Bar
- Status real-time worker (`OFFLINE`, `IDLE_STANDBY`, `STARTING`, `RUNNING`, `PAUSED_AUTH`, `PAUSED_ERROR`, `STOPPING`).
- Input `max_jobs_per_run` (default `3`, rentang `1–10`).
- Tombol kendali: **Jalankan Worker Browser**, **Hentikan Setelah Job Ini**, **Stop Paksa**, dan **Sudah Beres, Lanjutkan** (saat `PAUSED_AUTH`).
- Ringkasan jumlah antrean per status (`PENDING` keyword, `RENDERING`, `PENDING_QC`, `APPROVED`, `RESEARCH_INCOMPLETE`, `RENDER_FAILED`).

### 5.2. Antrean Riset & Kata Kunci (Otomatis)
- Menerima kata kunci dari cronjob **Radar Affiliate (`6b6fd65052fe`)** dan Telegram `CuanMania_bot`.
- Tombol tambah manual disediakan hanya sebagai opsi cadangan kecil.
- Konfigurasi **Auto-Pick** (ambang rating, ulasan minimum, komisi minimum, resolusi foto minimum, skor kebersihan foto, dan kata/kategori terlarang).

### 5.3. Meja QC (Layar Inti)
- Preview video 9:16 (720p) berdampingan dengan **foto asli toko terpilih**.
- Menampilkan metadata transparan: `shop_name`, `product_url`, `affiliate_url`, `rating_snapshot`, `review_count_snapshot`, `sold_total_snapshot`, `velocity_per_day` (`velocity_source`), `commission_pct`, `selection_reason`, dan `quality_reason` foto.
- Daftar scene (`Scene 1: generate`, `Scene 2..N: extend`) + editor langsung **Caption & Hashtag TikTok** vs **Shopee** (terpisah).
- Aksi atomik: **Approve**, **Regen (dari Scene X)** + `review_note`, **Reject** + alasan (`cooldown_until` default 30 hari), serta tombol opsional **Ganti Toko/Foto** untuk kasus pengecualian.

### 5.4. Antrean & Distribusi
- Daftar item `APPROVED` siap posting dengan tombol *one-click copy* caption, hashtag, `product_url`, `affiliate_url`, dan unduh preview.
- Tab `REJECTED`, `EXPIRED`, dan `RESEARCH_INCOMPLETE` beserta sisa masa *cooldown* / alasan gagal.

### 5.5. Pengaturan & Performa
- Pengaturan template prompt Gemini, `auto_pick_config`, durasi *cooldown*, dan retensi auto-cleanup media.
- Pencatatan manual performa/komisi per produk.

## 6. Non-Functional Requirements & Batasan
- **Keamanan:** Server Rust wajib mengikat hanya ke `127.0.0.1:8080`. Trafik publik wajib melewati **Cloudflare Tunnel + Cloudflare Access**. Endpoint worker memakai **Cloudflare Access Service Token** + `WORKER_TOKEN`.
- **Anti-Spam / Risiko Akun:** Batch riset & render berjalan serial (`concurrency = 1`), batas kecil per sesi. Tidak ada *auto-upload* langsung ke TikTok/Shopee di MVP awal.
- **Isolasi Data Lama:** File `/root/.hermes-cuan/SENT_IDEAS.md` (163 entri B2C lama) **tidak boleh** dibaca, diubah, atau dihapus.
- **Umur eMMC STB:** SQLite mode `WAL`, file `.mp4` mentah disimpan di `raw_videos/` laptop worker, hanya preview 720p + thumbnail JPG + foto referensi yang disimpan di STB.
- **Isolasi Laptop Istri:** Profil browser worker wajib terpisah di `C:\affiliate-worker\chrome_profile` tanpa menyentuh Chrome harian istri.

## 7. Kriteria Keberhasilan MVP
1. `studio-api` terkompilasi statis ke `aarch64-unknown-linux-musl` dan berjalan stabil di `127.0.0.1:8080` pada STB #1.
2. Parser angka penjualan/ulasan Indonesia (`rb`/`jt`), rumus *weighted rating*, dan *velocity delta snapshot* lulus seluruh `cargo test`.
3. Status worker berubah otomatis dari `OFFLINE` → `IDLE_STANDBY` saat `start-worker.bat` dijalankan di laptop istri.
4. Satu kata kunci uji berhasil diproses otomatis: *Auto-Pick Toko* → *Auto-Pick Foto* → *Validasi Link* → *Gemini Web* → *Google Flow (Scene 1 + Extend)* → `ffmpeg` → `PENDING_QC`.
5. Aksi `Approve`, `Regen`, dan `Reject` aman dari *double-tap* (`409 Conflict`).