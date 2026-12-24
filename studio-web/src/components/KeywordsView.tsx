import { useState, type FormEvent } from 'react';
import { Plus, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { AutoPickConfig, KeywordRow } from '../types';
import { Card, Spinner, StatusBadge, formatShortTime } from './Badge';

export function KeywordsView({
  keywords,
  autoPick,
  onAddKeyword,
  onOpenSettings,
}: {
  keywords: KeywordRow[];
  autoPick: AutoPickConfig | null;
  onAddKeyword: (payload: {
    keyword: string;
    niche?: string;
    platform_target: 'tiktok' | 'shopee' | 'both';
  }) => Promise<void>;
  onOpenSettings: () => void;
}) {
  const [keyword, setKeyword] = useState('');
  const [niche, setNiche] = useState('');
  const [platform, setPlatform] = useState<'tiktok' | 'shopee' | 'both'>('both');
  const [submitting, setSubmitting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!keyword.trim()) return;
    setSubmitting(true);
    try {
      await onAddKeyword({
        keyword: keyword.trim(),
        niche: niche.trim() || undefined,
        platform_target: platform,
      });
      setKeyword('');
      setNiche('');
    } finally {
      setSubmitting(false);
    }
  };

  const filtered =
    statusFilter === 'ALL'
      ? keywords
      : keywords.filter((k) => k.status.toUpperCase() === statusFilter);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Tambah Kata Kunci Manual (Cadangan)
              </h2>
              <p className="text-xs text-slate-500">
                Antrean utama masuk otomatis dari Hermes cronjob Radar Affiliate &amp; Telegram.
              </p>
            </div>
          </div>
          <form onSubmit={handleSubmit} className="grid gap-2.5 sm:grid-cols-12">
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Contoh: botol minum estetik 1L"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-900 sm:col-span-5"
            />
            <input
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Niche (opsional)"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-900 sm:col-span-3"
            />
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as 'tiktok' | 'shopee' | 'both')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm outline-none focus:border-slate-900 sm:col-span-2"
            >
              <option value="both">TikTok &amp; Shopee</option>
              <option value="tiktok">TikTok</option>
              <option value="shopee">Shopee</option>
            </select>
            <button
              type="submit"
              disabled={submitting || !keyword.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:col-span-2"
            >
              {submitting ? <Spinner className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {submitting ? 'Menambah...' : 'Tambah'}
            </button>
          </form>
        </Card>

        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Sparkles className="h-4 w-4 text-amber-500" />
              Filter Auto-Pick Aktif
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Ubah
            </button>
          </div>
          {autoPick ? (
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-slate-600">
              <div>
                Rating ≥{' '}
                <strong className="text-slate-900">{autoPick.min_product_rating}</strong>
              </div>
              <div>
                Komisi ≥{' '}
                <strong className="text-slate-900">{autoPick.min_commission_pct}%</strong>
                {autoPick.require_commission_xtra && (
                  <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800">
                    XTRA
                  </span>
                )}
              </div>
              <div>
                Terjual ≥{' '}
                <strong className="text-slate-900">{autoPick.min_sold_total ?? 100}</strong>
              </div>
              <div>
                Ulasan ≥{' '}
                <strong className="text-slate-900">{autoPick.min_review_count}</strong>
              </div>
              <div>
                Foto ≥{' '}
                <strong className="text-slate-900">{autoPick.min_photo_short_side}px</strong>
              </div>
              <div>
                Skor foto ≥{' '}
                <strong className="text-slate-900">{autoPick.min_photo_quality}</strong>
              </div>
              <div>
                Blokir:{' '}
                <strong className="text-slate-900">
                  {autoPick.forbidden_keywords.length} kata
                </strong>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Memuat konfigurasi...</p>
          )}
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Antrean Kata Kunci ({filtered.length})
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {['ALL', 'PENDING', 'SEARCHING', 'SEARCHED', 'FAILED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  statusFilter === st
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Kata Kunci</th>
                <th className="px-4 py-2.5">Niche</th>
                <th className="px-4 py-2.5">Platform</th>
                <th className="px-4 py-2.5">Sumber</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Dibuat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada kata kunci pada filter ini.
                  </td>
                </tr>
              ) : (
                filtered.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-500">#{k.id}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{k.keyword}</td>
                    <td className="px-4 py-2.5 text-slate-600">{k.niche || '—'}</td>
                    <td className="px-4 py-2.5 uppercase text-slate-700">
                      {k.platform_target}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{k.source}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={k.status} />
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {formatShortTime(k.created_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
