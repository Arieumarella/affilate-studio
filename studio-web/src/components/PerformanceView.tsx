import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Copy, Trash2, Upload } from 'lucide-react';
import type {
  ContentItem,
  PerformanceListResponse,
  PerformancePlatform,
} from '../types';
import { Card, Spinner, copyToClipboard } from './Badge';

const CSV_TEMPLATE =
  'product_title,platform,hook_note,views,clicks,orders,commission_idr,recorded_date\n' +
  'Tumbler Aestetic 600ML,shopee,"Zoom tutup anti tumpah",12500,480,18,144000,2026-12-23';

function formatIdr(n: number): string {
  return 'Rp' + Math.round(n || 0).toLocaleString('id-ID');
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function PerformanceView({
  data,
  items,
  onCreate,
  onImportCsv,
  onDelete,
  onNotify,
}: {
  data: PerformanceListResponse | null;
  items: ContentItem[];
  onCreate: (payload: {
    content_item_id?: number | null;
    product_title: string;
    platform: PerformancePlatform;
    hook_note?: string;
    views: number;
    clicks: number;
    orders: number;
    commission_idr: number;
    recorded_date?: string;
  }) => Promise<void>;
  onImportCsv: (csv: string) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onNotify: (msg: string, kind?: 'ok' | 'err') => void;
}) {
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [productTitle, setProductTitle] = useState('');
  const [platform, setPlatform] = useState<PerformancePlatform>('shopee');
  const [hookNote, setHookNote] = useState('');
  const [views, setViews] = useState('0');
  const [clicks, setClicks] = useState('0');
  const [orders, setOrders] = useState('0');
  const [commissionIdr, setCommissionIdr] = useState('0');
  const [recordedDate, setRecordedDate] = useState(todayIso);
  const [saving, setSaving] = useState(false);

  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);

  const summary = data?.summary;
  const logs = data?.logs ?? [];
  const selectableItems = items.filter((i) =>
    ['APPROVED', 'UPLOADED', 'PENDING_QC'].includes(i.status.toUpperCase()),
  );

  const handleSelectItem = (val: string) => {
    setSelectedItemId(val);
    const id = Number(val);
    const found = selectableItems.find((i) => i.id === id);
    if (found) {
      setProductTitle(found.product_title);
      const p = (found.primary_listing?.platform || '').toLowerCase();
      if (p === 'tiktok' || p === 'shopee') {
        setPlatform(p);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!productTitle.trim()) {
      onNotify('Nama produk wajib diisi.', 'err');
      return;
    }
    setSaving(true);
    try {
      await onCreate({
        content_item_id: selectedItemId ? Number(selectedItemId) : null,
        product_title: productTitle.trim(),
        platform,
        hook_note: hookNote.trim() || undefined,
        views: Math.max(0, Number.parseInt(views, 10) || 0),
        clicks: Math.max(0, Number.parseInt(clicks, 10) || 0),
        orders: Math.max(0, Number.parseInt(orders, 10) || 0),
        commission_idr: Math.max(0, Number.parseFloat(commissionIdr) || 0),
        recorded_date: recordedDate || undefined,
      });
      setSelectedItemId('');
      setProductTitle('');
      setHookNote('');
      setViews('0');
      setClicks('0');
      setOrders('0');
      setCommissionIdr('0');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal menyimpan log performa.',
        'err',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    e.target.value = '';
  };

  const handleImport = async () => {
    if (!csvText.trim()) {
      onNotify('Tempel teks CSV atau pilih file .csv terlebih dahulu.', 'err');
      return;
    }
    setImporting(true);
    try {
      await onImportCsv(csvText);
      setCsvText('');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengimpor CSV performa.',
        'err',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Views</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {(summary?.total_views ?? 0).toLocaleString('id-ID')}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Klik</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {(summary?.total_clicks ?? 0).toLocaleString('id-ID')}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Order</div>
          <div className="mt-1 text-lg font-bold text-emerald-700">
            {(summary?.total_orders ?? 0).toLocaleString('id-ID')}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Komisi</div>
          <div className="mt-1 text-lg font-bold text-emerald-700">
            {formatIdr(summary?.total_commission_idr ?? 0)}
          </div>
        </Card>
      </div>

      {/* AI Memory Box */}
      <Card className="p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Memori AI (Umpan Balik Gemini &amp; Hermes)
            </h2>
            <p className="text-[11px] text-slate-500">
              Ringkasan ini otomatis disuntikkan ke Gemini Web Pro saat membuat skrip video baru.
            </p>
          </div>
          {summary?.prompt_context && (
            <button
              type="button"
              onClick={async () => {
                const ok = await copyToClipboard(summary.prompt_context);
                onNotify(ok ? 'Ringkasan memori AI disalin.' : 'Gagal menyalin.', ok ? 'ok' : 'err');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Copy className="h-3.5 w-3.5" />
              Salin
            </button>
          )}
        </div>
        <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
          {summary?.prompt_context ||
            'Belum ada data performa. Catat hasil tayangan/order pertama agar Gemini mulai belajar pola hook yang paling cuan.'}
        </pre>
      </Card>

      {/* Top 5 Winners */}
      {(summary?.top_items.length ?? 0) > 0 && (
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Top 5 Produk &amp; Hook Paling Cuan
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Produk</th>
                  <th className="py-2 pr-3">Platform</th>
                  <th className="py-2 pr-3">Hook</th>
                  <th className="py-2 pr-3 text-right">Views</th>
                  <th className="py-2 pr-3 text-right">Order</th>
                  <th className="py-2 text-right">Komisi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary!.top_items.map((it, idx) => (
                  <tr key={`${it.product_title}-${it.platform}-${idx}`}>
                    <td className="py-2 pr-3 font-medium text-slate-900">{it.product_title}</td>
                    <td className="py-2 pr-3 uppercase text-slate-600">{it.platform}</td>
                    <td className="py-2 pr-3 text-slate-600">{it.hook_note || '—'}</td>
                    <td className="py-2 pr-3 text-right text-slate-700">
                      {it.views.toLocaleString('id-ID')}
                    </td>
                    <td className="py-2 pr-3 text-right font-semibold text-slate-900">
                      {it.orders}
                    </td>
                    <td className="py-2 text-right font-semibold text-emerald-700">
                      {formatIdr(it.commission_idr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Input Manual + CSV Import */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Input Cepat Performa</h2>
          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            {selectableItems.length > 0 && (
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Pilih dari Video Studio (opsional)
                </label>
                <select
                  value={selectedItemId}
                  onChange={(e) => handleSelectItem(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                >
                  <option value="">— Isi manual —</option>
                  {selectableItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      #{it.id} — {it.product_title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block font-medium text-slate-700">Nama Produk *</label>
                <input
                  value={productTitle}
                  onChange={(e) => setProductTitle(e.target.value)}
                  placeholder="Contoh: Tumbler Aestetic 600ML"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Platform</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as PerformancePlatform)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                >
                  <option value="shopee">Shopee</option>
                  <option value="tiktok">TikTok</option>
                  <option value="ig_reels">IG Reels</option>
                  <option value="yt_shorts">YT Shorts</option>
                  <option value="other">Lainnya</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Catatan Hook / Angle (penting untuk pembelajaran Gemini)
              </label>
              <input
                value={hookNote}
                onChange={(e) => setHookNote(e.target.value)}
                placeholder="Contoh: Buka tutup 1 detik, tes anti tumpah"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="mb-1 block font-medium text-slate-700">Views</label>
                <input
                  type="number"
                  min="0"
                  value={views}
                  onChange={(e) => setViews(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Klik</label>
                <input
                  type="number"
                  min="0"
                  value={clicks}
                  onChange={(e) => setClicks(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Order</label>
                <input
                  type="number"
                  min="0"
                  value={orders}
                  onChange={(e) => setOrders(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Komisi (Rp)</label>
                <input
                  type="number"
                  min="0"
                  value={commissionIdr}
                  onChange={(e) => setCommissionIdr(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
            </div>
            <div className="flex items-end justify-between gap-2">
              <div className="w-40">
                <label className="mb-1 block font-medium text-slate-700">Tanggal</label>
                <input
                  type="date"
                  value={recordedDate}
                  onChange={(e) => setRecordedDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving && <Spinner className="h-3.5 w-3.5" />}
                {saving ? 'Menyimpan...' : 'Simpan Log'}
              </button>
            </div>
          </form>
        </Card>

        <Card className="flex flex-col p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Impor CSV Mingguan</h2>
              <p className="text-[11px] text-slate-500">
                Mendukung pemisah koma (,) atau titik koma (;) dari Excel / laporan email.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
              <Upload className="h-3.5 w-3.5" />
              Pilih File
              <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
            </label>
          </div>
          <textarea
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            rows={7}
            placeholder={CSV_TEMPLATE}
            className="w-full flex-1 rounded-lg border border-slate-300 p-2.5 font-mono text-[11px] text-slate-800"
          />
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setCsvText(CSV_TEMPLATE)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Isi contoh format
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={handleImport}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {importing && <Spinner className="h-3.5 w-3.5" />}
              {importing ? 'Mengimpor...' : 'Impor CSV'}
            </button>
          </div>
        </Card>
      </div>

      {/* Log History */}
      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Riwayat Performa ({logs.length})
        </h2>
        {logs.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">Belum ada log performa.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Tanggal</th>
                  <th className="py-2 pr-3">Produk</th>
                  <th className="py-2 pr-3">Platform</th>
                  <th className="py-2 pr-3">Hook</th>
                  <th className="py-2 pr-3 text-right">Views</th>
                  <th className="py-2 pr-3 text-right">Klik</th>
                  <th className="py-2 pr-3 text-right">Order</th>
                  <th className="py-2 pr-3 text-right">Komisi</th>
                  <th className="py-2 pr-2">Sumber</th>
                  <th className="py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-600">
                      {row.recorded_date}
                    </td>
                    <td className="py-2 pr-3 font-medium text-slate-900">{row.product_title}</td>
                    <td className="py-2 pr-3 uppercase text-slate-600">{row.platform}</td>
                    <td className="py-2 pr-3 text-slate-600">{row.hook_note || '—'}</td>
                    <td className="py-2 pr-3 text-right">{row.views.toLocaleString('id-ID')}</td>
                    <td className="py-2 pr-3 text-right">{row.clicks.toLocaleString('id-ID')}</td>
                    <td className="py-2 pr-3 text-right font-medium">{row.orders}</td>
                    <td className="py-2 pr-3 text-right font-semibold text-emerald-700">
                      {formatIdr(row.commission_idr)}
                    </td>
                    <td className="py-2 pr-2 text-[11px] text-slate-500">{row.source}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        title="Hapus log"
                        onClick={() => onDelete(row.id)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
