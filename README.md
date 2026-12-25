# Affiliate Studio

Internal single-user web app to automate short vertical (9:16) affiliate video workflows for **TikTok Shop** and **Shopee Video** with human-in-the-loop QC.

## Current Status (Ready for OpenCode Handoff)

| Milestone | Scope | Status |
| :--- | :--- | :--- |
| **1** | `studio-api/` (Rust Axum + SQLite WAL + `scoring.rs` + `50 MB` upload + `candidate_pool` + prioritas `flow_render → gemini_prompt → research` + `action: retry` + **auto-recovery stale `LOCKED` jobs**) | **Done** (`23/23` `cargo test` passed) |
| **2** | `studio-web/` (React 18 + Vite 6 + Tailwind v4 + **Pilih Produk Lolos Filter** + **lightbox preview foto** + **1-klik `Buat N Video & Mulai`** auto-start worker + banner error/sukses inline di tab **Riset**, embedded via `rust-embed`) | **Done** (`vite build` + embedded UI test passed) |
| **3** | `worker-windows/` (`daemon.ts`, `media.ts`, `mock.ts`, `lock.ts`, `browser.ts` mode `cdp`, `.bat` launchers, `capture.ts` dev tool) | **Done** (E2E smoke test + FFmpeg verified) |
| **4a** | **Shopee Affiliate ID** (`shopee-collector/` MV3 v0.3.3 — Auto-Sync ke `candidate_pool`, filter **komisi ≥ 10% + KOMISI XTRA + terjual ≥ 100** selaras di `background.js` & `popup.js`, dedup `item_id`, user pilih manual + `1–5` video/produk) | **Done & verified** on 97 real items (0 CAPTCHA) |
| **4b** | **TikTok Shop untuk Kreator** (`android-helper/` ADB untuk MuMu Player / HP Android fisik — discovery `PNG + XML` & `push-to-device.mjs`, posting manual) | **In Progress** (siap capture begitu MuMu Player / HP fisik terhubung) |
| **5a** | **Google Flow render** via **`gflow-cli`** (`google_flow.ts`, default **`omni-1.2-flash` `r2v` 1 klip 12s** multi-foto + sanitasi kata audio sebelum kirim + auto-retry 1× `PUBLIC_ERROR_AUDIO_FILTERED` + fallback `i2v` + **video bisu murni `-an`**) | **Done & verified** (`6/6` r2v tests, `r2v` + fallback `i2v` + `-an`) |
| **5b** | **Gemini Web Pro** via **`gemini-webapi` 2.1.1** (`gemini_web.ts`, `gemini_bridge.py`, `login-gemini.bat`, `WORKER_MODE=pro`, **budget total `240s` + per-call `90s` + fallback `default_fallback`, sanitasi kata audio Flow, deteksi prompt-echo, retry jaringan 3×**) | **Done & verified PRO** (`tier=PRO`, `AVAILABLE`, `11/11` adapter + `6/6` bridge + `6/6` r2v tests) |
| **5c** | **Memori Performa Closed-Loop** (`performance_logs` SQLite, tab **Performa** manual/CSV + `GET /api/worker/performance-summary` → umpan balik Gemini/Hermes) | **Done** (`23/23` `cargo test` passed, siap dipakai) |
| **6** | Packaging (`deploy/build-stb-arm64.ps1` → `release/stb/` `7.69 MB` via `git pull`, `deploy/pack-worker-zip.ps1`, `systemd`) | **Done** (binary ARM64 terbaru di `release/stb/`, Worker ZIP bersih) |

## Architecture (3 Devices)
- **STB #1 (ARM64):** Single static Rust binary `studio-api` (`7.69 MB`, SHA256 `b636eae5...` in `release/stb/`, Axum + SQLite WAL + embedded UI) bound to loopback (`127.0.0.1:<PORT>`, deployed on `8788`, template default `8787`) behind Cloudflare Tunnel (`cloudflared`). Update via `git pull` (no manual GitHub Release upload).
- **Windows Worker Laptop (`C:\affiliate-worker`):** `worker-windows/` (`node dist\daemon.js`), **`gemini-webapi`** via `uv` (`scripts/gemini_bridge.py`, zero-F12 login `login-gemini.bat`), **`gflow-cli` v0.120.0** (via `uv`), FFmpeg preview encoder, isolated profiles (`chrome_profile` & `gflow_home`). Supports **`WORKER_MODE=hybrid`** (mock riset/Gemini + real Flow) and **`WORKER_MODE=pro`** (mock riset / Shopee Auto-Sync + **real Gemini Web Pro** + **real Google Flow**).
- **Phone / Browser:** Responsive dashboard & Meja QC (`Approve` / `Regen` / `Reject`).

## Docs in This Repo
- [`product_requirements_document_prd.md`](product_requirements_document_prd.md) — product scope, flow, MVP features, success criteria.
- [`technical_specification_spec.md`](technical_specification_spec.md) — architecture, SQLite schema, scoring algorithm, API contract, verified `gflow-cli` behavior.
- [`agent_rules_guidelines_agents.md`](agent_rules_guidelines_agents.md) — strict rules, dev-machine notes, milestone handoff status for AI coding agents.
- [`deploy/README.md`](deploy/README.md) — STB ARM64 build, `systemd`, Cloudflare Tunnel, and Windows worker setup.

## Next Steps
1. **Live test Milestone 5b di laptop istri:** ekstrak update worker (`dist\`, `scripts\`, `login-gemini.bat`), set `WORKER_MODE=pro` di `config\worker.env`, jalankan `login-gemini.bat` sekali (tanpa F12), lalu jalankan `start-worker.bat`.
2. **Milestone 4b:** Implement `worker-windows/src/adapters/tiktok_affiliate.ts` once ready to capture TikTok Affiliate Center ID. *(Shopee Affiliate ID is already solved via `shopee-collector/` v0.3.0 Auto-Sync!)*
3. **Optional:** enhance `studio-api/src/scoring.rs` to weight nominal commission, wire Hermes cronjob `6b6fd65052fe` / `CuanMania_bot` to `POST /api/keywords` (`ADMIN_TOKEN`), and enable Cloudflare Access (Email OTP for dashboard, Service Token for `/api/worker/*`).

## Monorepo Layout
- `studio-api/` — Rust backend, SQLite WAL migrations, scoring & auto-pick, embedded UI.
- `studio-web/` — React 18 + TypeScript + Vite 6 + Tailwind v4 frontend.
- `worker-windows/` — TypeScript worker daemon, FFmpeg helpers, `mock` / `hybrid` (`gflow-cli`) adapters, `.bat` launchers.
- `shopee-collector/` — Minimal Manifest V3 Chrome extension (*read-only*, no CDP/Playwright) to collect & deduplicate Shopee Affiliate ID JSON responses from normal daily Chrome.
- `tiktok-collector/` — Minimal Manifest V3 Chrome extension (*read-only*, discovery v0.1.0). *(Catatan: web `affiliate-id.tokopedia.com` di Indonesia mengarah ke Seller Center, sehingga jalur utama TikTok Kreator dialihkan ke `android-helper/`.)*
- `android-helper/` — Lightweight ADB helper (`capture-tiktok.bat`, `push-to-device.mjs`) for **MuMu Player** or a physical Android phone: read-only screenshot + `uiautomator dump` XML discovery (auto-stops on CAPTCHA/login) and media-scanned video push for safe manual posting.
- `deploy/` — `systemd` templates, Cloudflare Tunnel ingress example, ARM64 build & worker ZIP scripts.
- `gflow-cli/` — *gitignored* local checkout of upstream third-party tool (installed on worker via `uv tool install gflow-cli`).
