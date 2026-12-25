# Android Helper (ADB — MuMu Player / HP Android Fisik)

Helper ringan & *read-only* untuk discovery layout **TikTok Shop untuk Kreator** (`Marketplace Produk` + `Detail Produk`) dan kirim video `Approved` ke galeri HP/MuMu Player (posting tetap manual agar akun aman).

## Menjalankan
1. Pastikan **MuMu Player** menyala (ADB aktif; auto-scan port `16384`, `7555`, `5555`, `5557`) **atau** HP Android fisik terhubung USB (`USB Debugging` aktif).
2. Double-click **`capture-tiktok.bat`** (atau jalankan `node capture-tiktok.mjs --label list`).
3. File `.png` dan `.xml` otomatis tersimpan di `captures/` (dikecualikan di `.gitignore`).
4. Untuk kirim video hasil QC ke galeri: `node push-to-device.mjs C:\path\video.mp4`.

> Helper ini **berhenti otomatis** bila mendeteksi layar login/verifikasi/CAPTCHA — selesaikan manual terlebih dahulu.
