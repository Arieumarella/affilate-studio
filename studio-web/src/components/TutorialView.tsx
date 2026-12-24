import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  HelpCircle,
  Laptop,
  Server,
  Smartphone,
} from 'lucide-react';
import { Card, StatusBadge } from './Badge';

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
  const timeline = [
    {
      no: '1',
      title: 'Cari & Pilih Produk di Tab Riset',
      actor: 'Chrome Harian Istri + Tab Riset',
      icon: Laptop,
      time: '±30 detik',
      doWhat:
        'Cari kata kunci di Penawaran Produk Shopee Affiliate (Shopee Collector v0.3.2), lalu buka tab Riset untuk memilih sendiri barang yang mau dibuatkan video + tentukan jumlah video (1–5) dan skenario berbeda.',
      whatHappens:
        'Seluruh produk yang lolos filter (Komisi ≥ 10%, KOMISI XTRA, terjual ≥ 100) masuk ke daftar pilih tanpa langsung memotong kredit. Saat kamu klik Buat Video, STB mengunduh 3 foto asli dan membuat antrean variasi berbeda.',
      successSign: 'Popup menampilkan "Masuk daftar pilih" & produk tampil di tab Riset.',
      cta: 'Buka Tab Riset',
      onClick: () => onJumpToTab('keywords'),
    },
    {
      no: '2',
      title: 'Mulai Worker untuk Membuat Video',
      actor: 'Tab Overview + start-worker.bat',
      icon: Server,
      time: '1× klik',
      doWhat:
        'Pastikan jendela start-worker.bat di laptop istri terbuka (mode=pro, tanpa teks ter-blok biru). Di dashboard, set Max job = 2 lalu klik Jalankan Worker Browser.',
      whatHappens:
        'Worker sengaja tidak langsung jalan sendiri sebelum kamu klik tombol ini, supaya kredit Google Flow tidak pernah terpotong tanpa izinmu.',
      successSign: 'Badge berubah dari IDLE_STANDBY → STARTING → RUNNING (spinner biru muncul).',
      cta: 'Buka Overview',
      onClick: () => onJumpToTab('overview'),
    },
    {
      no: '3',
      title: 'Produksi Otomatis (Gemini + Google Flow)',
      actor: 'Laptop Worker (otomatis)',
      icon: Clock,
      time: '±3–5 menit',
      doWhat:
        'Cukup tunggu & jangan tutup jendela start-worker.bat. (Jika muncul PAUSED_AUTH, login ulang Gemini / Flow lalu klik "Sudah Beres, Lanjutkan".)',
      whatHappens:
        'Gemini Helium PRO membaca hingga 3 foto asli produk dan menulis skrip 1 klip utuh natural ala Indonesia (tanpa hook, tanpa suara/musik, anti-poster). Lalu Google Flow merender video 10–15 detik bisu murni.',
      successSign: 'Terminal menampilkan Job selesai dengan item_status: "PENDING_QC".',
      cta: 'Pantau di Overview',
      onClick: () => onJumpToTab('overview'),
    },
    {
      no: '4',
      title: 'Review di Meja QC',
      actor: 'Kamu (HP / Laptop)',
      icon: CheckCircle2,
      time: '±30 detik',
      doWhat:
        'Putar video berdampingan dengan foto asli produk. Jika bagus → klik Approve. Jika kurang cocok → klik Regen (lalu klik Jalankan Worker Browser lagi untuk memproses antrean Regen). Jika produk tidak layak → Reject.',
      whatHappens:
        'Catatan penting: menekan Regen menaruh job baru di antrean (RENDERING) dan tetap menunggu kamu klik Jalankan Worker Browser agar kredit tetap aman.',
      successSign: 'Item berpindah ke tab Distribusi → Approved (Siap Post).',
      cta: 'Buka Meja QC',
      onClick: () => onJumpToTab('qc'),
    },
    {
      no: '5',
      title: 'Upload Aman dari HP & Catat Hasil',
      actor: 'HP Kamu',
      icon: Smartphone,
      time: '±1 menit',
      doWhat:
        'Buka tab Distribusi → Approved, klik Unduh Preview, lalu salin caption, hashtag, dan affiliate URL untuk upload ke TikTok Shop / Shopee Video. Setelah ada views/order, catat di tab Performa.',
      whatHappens:
        'Data produk & performa terbaik yang kamu catat di tab Performa disimpan sebagai Memori AI untuk membantu strategi konten berikutnya.',
      successSign: 'Total views, order, dan komisi tercatat di tab Performa.',
      cta: 'Buka Distribusi',
      onClick: () => onJumpToTab('queue', 'APPROVED'),
    },
  ];

  const statusGlossary = [
    { code: 'IDLE_STANDBY', text: 'Worker hidup & siap, menunggu kamu klik Jalankan Worker Browser.' },
    { code: 'RUNNING', text: 'Worker sedang aktif mengerjakan job (jangan tutup terminal).' },
    { code: 'PAUSED_AUTH', text: 'Sesi login Gemini/Flow habis. Jalankan login-gemini.bat atau login-gflow.bat.' },
    { code: 'DRAFTED', text: 'Produk sudah masuk, menunggu giliran penulisan skrip di Gemini Pro.' },
    { code: 'RENDERING', text: 'Sedang menunggu / proses render video di Google Flow (termasuk antrean Regen).' },
    { code: 'PENDING_QC', text: 'Video sudah jadi! Silakan review di tab Meja QC.' },
    { code: 'APPROVED', text: 'Sudah disetujui, siap diunduh & upload dari HP.' },
    { code: 'RENDER_FAILED', text: 'Gagal atau dibatalkan. Bisa kirim ulang produk dari Shopee Collector.' },
  ];

  const faqs = [
    {
      q: 'Kenapa setelah klik Regen, worker masih IDLE_STANDBY dan tidak langsung jalan?',
      a: 'Memang sengaja begitu demi keamanan kredit Flow: tombol Regen hanya menaruh job baru ke antrean (status item menjadi RENDERING). Untuk langsung menjalankannya, buka Overview lalu klik "Jalankan Worker Browser" (Max job = 1 untuk 1 render ulang).',
    },
    {
      q: 'Kenapa ada item DRAFTED / RENDERING padahal worker IDLE_STANDBY?',
      a: 'Artinya item tersebut sedang menunggu kamu klik "Jalankan Worker Browser", atau itu item lama yang nyangkut sebelum update. Kamu bisa langsung klik tombol "Batalkan" di sebelah item tersebut di Overview untuk membersihkannya.',
    },
    {
      q: 'Kenapa sempat muncul error HTTP 502 Bad Gateway di terminal worker?',
      a: 'Itu normal bila terjadi tepat beberapa detik saat STB sedang restart / update binary studio-api. Selama heartbeat berikutnya kembali normal (Live), worker otomatis lanjut seperti biasa.',
    },
    {
      q: 'Kenapa video sekarang 10–15 detik, tanpa suara, tanpa hook, dan natural?',
      a: 'Sesuai setelan terbarumu: video murni visual natural karakter/tempat Indonesia (anti-poster, tidak terlihat editan AI), tanpa hook dan tanpa trek audio (-an). Default veo-lite membuat ~8s (r2v multi-foto) + ~4s (extend) = ~12 detik.',
    },
    {
      q: 'Apa syarat filter produk otomatis saat ini?',
      a: 'Komisi minimal 10%, wajib label KOMISI XTRA, terjual ≥ 100, rating produk ≥ 4.6, ulasan ≥ 30. Semua bisa diubah kapan saja di tab Pengaturan lalu klik Simpan Pengaturan.',
    },
  ];

  return (
    <div className="space-y-5">
      <Card className="bg-slate-900 p-5 text-white">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-white/10 p-2.5">
            <BookOpen className="h-5 w-5 text-amber-300" />
          </div>
          <div>
            <h2 className="text-base font-bold">Panduan Alur Kerja (Timeline)</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300">
              Ikuti alur dari atas ke bawah (Langkah 1 sampai 5). Semua proses sengaja menunggu
              tombol <strong>Jalankan Worker Browser</strong> sebelum memotong kredit Google Flow.
            </p>
          </div>
        </div>
      </Card>

      {/* Vertical Timeline */}
      <Card className="p-5">
        <div className="relative space-y-6 border-l-2 border-slate-200 pl-6">
          {timeline.map((t) => {
            const Icon = t.icon;
            return (
              <div key={t.no} className="relative">
                {/* Timeline dot */}
                <span className="absolute -left-[37px] top-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-900 text-xs font-bold text-white shadow-xs">
                  {t.no}
                </span>

                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{t.title}</h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 font-medium text-slate-700 border border-slate-200">
                        <Icon className="h-3 w-3 text-slate-500" />
                        {t.actor}
                      </span>
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 font-semibold text-sky-800">
                        {t.time}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-2 text-xs leading-relaxed sm:grid-cols-2">
                    <div className="rounded-lg bg-white p-2.5 border border-slate-100">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Yang kamu lakukan
                      </div>
                      <p className="mt-0.5 text-slate-700">{t.doWhat}</p>
                    </div>
                    <div className="rounded-lg bg-white p-2.5 border border-slate-100">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Yang dikerjakan sistem
                      </div>
                      <p className="mt-0.5 text-slate-700">{t.whatHappens}</p>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      {t.successSign}
                    </span>
                    <button
                      type="button"
                      onClick={t.onClick}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-emerald-700"
                    >
                      {t.cta}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Status Glossary */}
      <Card className="p-4">
        <h3 className="mb-3 text-sm font-semibold text-slate-900">Arti Label Status</h3>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {statusGlossary.map((s) => (
            <div
              key={s.code}
              className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
            >
              <StatusBadge status={s.code} className="shrink-0" />
              <span className="text-slate-600">{s.text}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* FAQ */}
      <Card className="p-4">
        <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <HelpCircle className="h-4 w-4 text-slate-600" />
          Tanya Jawab &amp; Solusi Cepat
        </div>
        <div className="divide-y divide-slate-100">
          {faqs.map((f) => (
            <details key={f.q} className="py-2.5">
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
