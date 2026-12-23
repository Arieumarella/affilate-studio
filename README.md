# Affiliate Studio

Internal single-user web app to automate short vertical (9:16) affiliate video workflows for **TikTok Shop** and **Shopee Video** with human-in-the-loop QC.

## Current Status (Ready for OpenCode Handoff)

| Milestone | Scope | Status |
| :--- | :--- | :--- |
| **1** | `studio-api/` (Rust Axum + SQLite WAL + `scoring.rs` + `50 MB` upload + `POST /api/worker/shopee-import` CDN auto-download) | **Done** (`14/14` `cargo test` passed) |
| **2** | `studio-web/` (React 18 + Vite 6 + Tailwind v4 + embedded via `rust-embed`) | **Done** (`vite build` + embedded UI test passed) |
| **3** | `worker-windows/` (`daemon.ts`, `media.ts`, `mock.ts`, `lock.ts`, `browser.ts` mode `cdp`, `.bat` launchers, `capture.ts` dev tool) | **Done** (E2E smoke test + FFmpeg verified) |
| **4a** | **Shopee Affiliate ID** (`shopee-collector/` MV3 v0.3.0 — Auto-Sync background, keyword filter, dedup `item_id`, 6 foto CDN, auto-import STB) | **Done & verified** on 97 real items (0 CAPTCHA) |
| **4b** | `tiktok_affiliate.ts` (TikTok Shop Affiliate ID research adapter) | **Pending** (waiting capture / F12 selectors) |
| **5a** | **Google Flow render** via **`gflow-cli`** (`worker-windows/src/adapters/google_flow.ts`) | **Done & live-verified** (`i2v` + `extend` `headed` + auto-retry) |
| **5b** | `gemini_web.ts` (real photo vision + JSON scene/caption prompt) | **Pending** (waiting F12 selectors) |
| **6** | Packaging (`deploy/build-stb-arm64.ps1`, `deploy/pack-worker-zip.ps1`, `systemd`) | **Done & deployed** (STB `v0.1.1`, Worker ZIP `24.6 KB`) |

## Architecture (3 Devices)
- **STB #1 (ARM64):** Single static Rust binary `studio-api` (`4.95 MB`, Axum + SQLite WAL + embedded UI) bound to loopback (`127.0.0.1:<PORT>`, deployed on `8788`, template default `8787`) behind Cloudflare Tunnel (`cloudflared`). Currently running **`v0.1.1`**.
- **Windows Worker Laptop (`C:\affiliate-worker`):** `worker-windows/` (`node dist\daemon.js`), **`gflow-cli` v0.120.0** (via `uv`), FFmpeg preview encoder, isolated profiles (`chrome_profile` & `gflow_home`). Currently live in **`WORKER_MODE=hybrid`** (mock riset/Gemini + **real Google Flow**).
- **Phone / Browser:** Responsive dashboard & Meja QC (`Approve` / `Regen` / `Reject`).

## Docs in This Repo
- [`product_requirements_document_prd.md`](product_requirements_document_prd.md) — product scope, flow, MVP features, success criteria.
- [`technical_specification_spec.md`](technical_specification_spec.md) — architecture, SQLite schema, scoring algorithm, API contract, verified `gflow-cli` behavior.
- [`agent_rules_guidelines_agents.md`](agent_rules_guidelines_agents.md) — strict rules, dev-machine notes, milestone handoff status for AI coding agents.
- [`deploy/README.md`](deploy/README.md) — STB ARM64 build, `systemd`, Cloudflare Tunnel, and Windows worker setup.

## Next Steps (for OpenCode)
1. **Milestone 4:** Implement `worker-windows/src/adapters/tiktok_affiliate.ts` & `shopee_affiliate.ts` once user supplies F12 selectors into `worker-windows/config/tiktok_affiliate_selectors.json` & `shopee_affiliate_selectors.json`.
2. **Milestone 5b:** Implement `worker-windows/src/adapters/gemini_web.ts` once user supplies F12 selectors into `worker-windows/config/gemini_selectors.json`. *(Do NOT rewrite Google Flow — `google_flow.ts` via `gflow-cli` is already live-verified!)*
3. Wire `WORKER_MODE=live` in `worker-windows/src/daemon.ts` and update `C:\affiliate-worker\config\worker.env`.
4. Optional: connect Hermes cronjob `6b6fd65052fe` / `CuanMania_bot` to `POST /api/keywords` (`ADMIN_TOKEN`), and enable Cloudflare Access (Email OTP for dashboard, Service Token for `/api/worker/*`).

## Monorepo Layout
- `studio-api/` — Rust backend, SQLite WAL migrations, scoring & auto-pick, embedded UI.
- `studio-web/` — React 18 + TypeScript + Vite 6 + Tailwind v4 frontend.
- `worker-windows/` — TypeScript worker daemon, FFmpeg helpers, `mock` / `hybrid` (`gflow-cli`) adapters, `.bat` launchers.
- `shopee-collector/` — Minimal Manifest V3 Chrome extension (*read-only*, no CDP/Playwright) to collect & deduplicate Shopee Affiliate ID JSON responses from normal daily Chrome.
- `deploy/` — `systemd` templates, Cloudflare Tunnel ingress example, ARM64 build & worker ZIP scripts.
- `gflow-cli/` — *gitignored* local checkout of upstream third-party tool (installed on worker via `uv tool install gflow-cli`).
