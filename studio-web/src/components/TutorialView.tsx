import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  HelpCircle,
  ListChecks,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { Card } from './Badge';

export type TutorialTargetTab =
  | 'overview'
  | 'qc'
  | 'keywords'
  | 'queue'
  | 'performance'
  | 'settings'
  | 'tutorial';

export function TutorialView({
  onJumpToTab,
}: {
  onJumpToTab: (tab: TutorialTargetTab, queueFilter?: string) => void;
}) {
  const workflowSteps: Array<{
    step: string;
    title: string;
    where: string;
    desc: string;
    actionLabel: string;
    onClick: () => void;
  }> = [
    {
      step: '1',
      title: 'Cari Produk Asli di Shopee',
      where: 'Chrome harian istri (ekstensi Shopee Collector v0.3)',
      desc: 'Buka halaman Penawaran Produk Shopee Affiliate dan cari kata kunci barang (contoh: "tumbler estetik", "lampu meja", "wajan grill"). Ekstensi otomatis menyaring, membuang duplikat, dan mengirim produk terbaik + foto asli ke STB.',
      actionLabel: 'Lihat Antrean Riset',
      onClick: () => onJumpToTab('keywords'),
    },
    {
      step: '2',
      title: 'Jalankan Produksi Video Otomatis',
      where: 'Dashboard Overview + laptop istri (start-worker.bat)',
      desc: 'Pastikan status worker IDLE_STANDBY / Live, set Max job = 2 (1x Gemini Pro + 1x Google Flow), lalu klik Jalankan Worker Browser. Gemini membaca semua foto asli, lalu Google Flow merender video 8–10 detik lengkap dengan banner hook, voiceover, dan subtitle Bahasa Indonesia.',
      actionLabel: 'Buka Overview',
      onClick: () => onJumpToTab('overview'),
    },
    {
      step: '3',
      title: 'Cek & Setujui di Meja QC',
      where: 'Tab Meja QC',
      desc: 'Putar video 9:16 berdampingan dengan foto asli toko. Pastikan bentuk barang sama, suara jelas, dan tidak ada poster di awal video. Edit caption TikTok/Shopee bila perlu, lalu klik Approve, Regen, atau Reject.',
      actionLabel: 'Buka Meja QC',
      onClick: () => onJumpToTab('qc'),
    },
    {
      step: '4',
      title: 'Upload & Catat Hasil Performa',
      where: 'Tab Distribusi & Performa',
      desc: 'Di tab Distribusi (Approved), klik Unduh Preview dan salin caption/hashtag/link affiliate untuk upload aman dari HP. Setelah ada views/order, catat di tab Performa agar Gemini otomatis belajar hook mana yang paling cuan.',
      actionLabel: 'Buka Distribusi',
      onClick: () => onJumpToTab('queue', 'APPROVED'),
    },
  ];

  const menuGuides = [
    {
      icon: Sparkles,
      name: 'Overview',
      desc: 'Pusat kendali worker laptop Windows, status koneksi Live, spinner proses aktif (Riset → Gemini → Flow → QC), dan ringkasan jumlah antrean.',
    },
    {
      icon: Clapperboard,
      name: 'Meja QC',
      desc: 'Satu-satunya gerbang review sebelum upload. Bandingkan video 8–10 detik dengan foto asli toko, cek metadata komisi/rating, edit caption TikTok vs Shopee, lalu Approve / Regen / Reject.',
    },
    {
      icon: Search,
      name: 'Riset',
      desc: 'Daftar kata kunci yang sudah masuk dari Shopee Auto-Sync atau input manual cadangan, lengkap dengan ringkasan filter Auto-Pick aktif.',
    },
    {
      icon: ListChecks,
      name: 'Distribusi',
      desc: 'Arsip video per status: Approved (siap upload + tombol copy 1 klik), Rendering, Research Incomplete, Render Failed, Rejected (masa cooldown), dan Expired.',
    },
    {
      icon: TrendingUp,
      name: 'Performa',
      desc: 'Memori AI closed-loop. Catat views, klik, order, komisi (Rp), dan hook secara manual atau impor CSV mingguan. Top 5 pemenang otomatis dikirim ke Gemini saat membuat skrip baru.',
    },
    {
      icon: Settings,
      name: 'Pengaturan',
      desc: 'Atur batas minimum komisi, rating, ulasan, resolusi foto, bobot skor pemilihan toko terbaik, dan kata terlarang (mis. kw, palsu, replika).',
    },
  ];

  const faqs = [
    {
      q: 'Status worker masih OFFLINE?',
      a: 'Buka C:\\affiliate-worker\\start-worker.bat di laptop istri. Pastikan jendela hitam menampilkan "mode=pro" dan tidak ada teks yang ter-blok biru (kalau ter-blok, tekan ESC sekali agar proses tidak freeze).',
    },
    {
      q: 'Muncul PAUSED_AUTH (Gemini)?',
      a: 'Sesi cookie Gemini Web kedaluwarsa. Jalankan C:\\affiliate-worker\\login-gemini.bat, login akun Google Pro, kirim 1 pesan singkat ("hai") di Gemini Web, kembali ke terminal lalu tekan ENTER. Setelah itu klik "Sudah Beres, Lanjutkan" di dashboard.',
    },
    {
      q: 'Muncul PAUSED_AUTH (Google Flow)?',
      a: 'Jalankan C:\\affiliate-worker\\login-gflow.bat di laptop istri, pastikan akun Google Pro masuk ke Flow, lalu klik "Sudah Beres, Lanjutkan" di dashboard.',
    },
    {
      q: 'Klik Jalankan Worker tapi kembali ke IDLE_STANDBY / "Antrean job kosong"?',
      a: 'Artinya belum ada job PENDING di STB. Cari 1 kata kunci produk di Chrome harian (ekstensi Shopee Collector v0.3) atau klik "Kirim ke Studio" di popup ekstensi untuk produk yang gagal sebelumnya.',
    },
    {
      q: 'Kenapa video sekarang 10–15 detik, tanpa suara, & tanpa poster?',
      a: 'Sesuai setelan terbaru: video murni visual natural (tanpa hook, tanpa voiceover/musik, trek audio di-strip -an), karakter & tempat Indonesia, tidak terlihat seperti editan AI, dan diambil produk aslinya saja via gflow video r2v (~8s) + 1 extend (~4s) = ~12 detik pada veo-lite (atau 1 klip 10–15s pada omni-1.2-flash).',
    },
    {
      q: 'Cara menambahkan musik latar (BGM) atau ganti suara voiceover?',
      a: 'Untuk BGM bebas hak cipta, taruh file .mp3/.wav ke C:\\affiliate-worker\\bgm\\ (otomatis diputar pelan volume 8%). Untuk suara pria, ubah ID_VOICEOVER_VOICE=id-ID-ArdiNeural di config\\worker.env (default perempuan: id-ID-GadisNeural).',
    },
  ];

  return (
    <div className="space-y-4">
      <Card className="bg-slate-900 p-5 text-white">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-white/10 p-2.5">
            <BookOpen className="h-5 w-5 text-amber-300" />
          </div>
          <div>
            <h2 className="text-base font-bold">Panduan Penggunaan Affiliate Studio</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300">
              Alur kerja harian hanya 4 langkah sederhana: cari produk asli di Chrome harian,
              jalankan worker laptop untuk produksi otomatis (Gemini Helium PRO + Google Flow
              r2v + Voiceover/Subtitle Indonesia), cek sekali di Meja QC, lalu upload aman dari HP.
            </p>
          </div>
        </div>
      </Card>

      {/* 4-Step Workflow */}
      <div className="grid gap-3 md:grid-cols-2">
        {workflowSteps.map((s) => (
          <Card key={s.step} className="flex flex-col justify-between p-4">
            <div>
              <div className="mb-2 flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                  {s.step}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{s.title}</h3>
                  <div className="text-[11px] font-medium text-emerald-700">{s.where}</div>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">{s.desc}</p>
            </div>
            <div className="mt-3 pt-2">
              <button
                type="button"
                onClick={s.onClick}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-emerald-700"
              >
                {s.actionLabel}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </Card>
        ))}
      </div>

      {/* Menu Explanations */}
      <Card className="p-4">
        <h3 className="mb-3 text-sm font-semibold text-slate-900">Fungsi Setiap Menu</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {menuGuides.map((m) => {
            const Icon = m.icon;
            return (
              <div
                key={m.name}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
              >
                <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Icon className="h-3.5 w-3.5 text-slate-700" />
                  {m.name}
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600">{m.desc}</p>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Safe Mode Tips */}
      <Card className="border-emerald-200 bg-emerald-50/60 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          Aturan Kualitas Video Saat Ini
        </div>
        <ul className="grid gap-1.5 text-xs text-emerald-900/90 sm:grid-cols-2">
          <li>• Durasi 10–15 detik (default 2 scene mengalir ~12s).</li>
          <li>• Multi-foto asli produk (`r2v`, hingga 3 foto untuk `veo-lite`).</li>
          <li>• Tanpa hook, tanpa suara/musik (video bisu murni).</li>
          <li>• Tanpa layout poster/stiker marketplace di awal video.</li>
          <li>• Karakter, tempat &amp; properti natural Indonesia (tidak kaku/AI).</li>
          <li>• Filter wajib: Komisi ≥ 10%, KOMISI XTRA, terjual ≥ 100.</li>
        </ul>
      </Card>

      {/* Troubleshooting FAQ */}
      <Card className="p-4">
        <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <HelpCircle className="h-4 w-4 text-slate-600" />
          Tanya Jawab &amp; Solusi Cepat
        </div>
        <div className="divide-y divide-slate-100">
          {faqs.map((f) => (
            <details key={f.q} className="group py-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-slate-800 hover:text-slate-950">
                {f.q}
              </summary>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{f.a}</p>
            </details>
          ))}
        </div>
      </Card>
    </div>
  );
}
