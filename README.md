# Affiliate Studio

Internal single-user web app to automate short vertical (9:16) affiliate video workflows for **TikTok Shop** and **Shopee Video** with human-in-the-loop QC.

## Architecture (3 Devices)
- **STB #1 (ARM64):** Single static Rust binary `studio-api` (Axum + SQLite WAL + embedded React UI via `rust-embed`) behind Cloudflare Tunnel + Access (`127.0.0.1:8080`).
- **Windows Worker Laptop:** `worker-windows/` (`node dist\daemon.js`), `gflow-cli` (Google Flow via `uv`), FFmpeg preview encoder, isolated Chromium profile.
- **Phone / Browser:** Responsive dashboard & Meja QC (`Approve` / `Regen` / `Reject`).

## Monorepo Layout
- `studio-api/` — Rust backend, SQLite WAL migrations, scoring & auto-pick, embedded UI.
- `studio-web/` — React + TypeScript + Vite + Tailwind v4 frontend.
- `worker-windows/` — TypeScript worker daemon, FFmpeg helpers, `mock` / `hybrid` (`gflow-cli`) adapters, `.bat` launchers.
- `deploy/` — `systemd` templates, Cloudflare Tunnel ingress example, ARM64 build & worker ZIP scripts.

See [`deploy/README.md`](deploy/README.md) for deployment steps.
