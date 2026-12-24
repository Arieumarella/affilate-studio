import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Play,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import type { AutoPickConfig, CandidatePoolItem, KeywordRow } from '../types';
import { Card, Spinner, StatusBadge, formatShortTime } from './Badge';

export interface EnqueueResult {
  created_items: number[];
  created_jobs: number[];
  skipped: Array<{ candidate_id: number; title?: string; reason: string }>;
  autoStartMessage?: string;
}

interface InlineFeedback {
  kind: 'ok' | 'warn' | 'err';
  title: string;
  details?: string[];
}

interface SelectionState {
  videoCount: number;
  hints: string[];
  showHints: boolean;
}

function formatRp(n: number | null | undefined): string {
  if (!n) return 'Rp0';
  return 'Rp' + Math.round(n).toLocaleString('id-ID');
}

export function KeywordsView({
  keywords,
  candidates,
  candidateKeywords,
  autoPick,
  onAddKeyword,
  onEnqueueCandidates,
  onDeleteCandidate,
  onOpenSettings,
  onOpenOverview,
}: {
  keywords: KeywordRow[];
  candidates: CandidatePoolItem[];
  candidateKeywords: string[];
  autoPick: AutoPickConfig | null;
  onAddKeyword: (payload: {
    keyword: string;
    niche?: string;
    platform_target: 'tiktok' | 'shopee' | 'both';
  }) => Promise<void>;
  onEnqueueCandidates: (
    items: Array<{
      candidate_id: number;
      video_count: number;
      scenario_hints: string[];
    }>,
  ) => Promise<EnqueueResult>;
  onDeleteCandidate: (id: number) => Promise<void>;
  onOpenSettings: () => void;
  onOpenOverview?: () => void;
}) {
  const [keyword, setKeyword] = useState('');
  const [niche, setNiche] = useState('');
  const [platform, setPlatform] = useState<'tiktok' | 'shopee' | 'both'>('both');
  const [submitting, setSubmitting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [candKwFilter, setCandKwFilter] = useState<string>('__ALL__');
  const [selections, setSelections] = useState<Record<number, SelectionState>>({});
  const [enqueueing, setEnqueueing] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const [preview, setPreview] = useState<{ item: CandidatePoolItem; index: number } | null>(
    null,
  );

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreview(null);
      } else if (e.key === 'ArrowRight' && preview.item.image_urls.length > 1) {
        setPreview((p) =>
          p
            ? { ...p, index: (p.index + 1) % p.item.image_urls.length }
            : null,
        );
      } else if (e.key === 'ArrowLeft' && preview.item.image_urls.length > 1) {
        setPreview((p) =>
          p
            ? {
                ...p,
                index:
                  (p.index - 1 + p.item.image_urls.length) % p.item.image_urls.length,
              }
            : null,
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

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

  const toggleSelect = (id: number) => {
    setSelections((prev) => {
      if (prev[id]) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return {
        ...prev,
        [id]: { videoCount: 1, hints: [''], showHints: false },
      };
    });
  };

  const setVideoCount = (id: number, count: number) => {
    const safe = Math.min(5, Math.max(1, count));
    setSelections((prev) => {
      const cur = prev[id] ?? { videoCount: 1, hints: [''], showHints: false };
      const hints = Array.from({ length: safe }, (_, i) => cur.hints[i] ?? '');
      return {
        ...prev,
        [id]: { ...cur, videoCount: safe, hints },
      };
    });
  };

  const setHint = (id: number, idx: number, val: string) => {
    setSelections((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const hints = [...cur.hints];
      hints[idx] = val;
      return { ...prev, [id]: { ...cur, hints } };
    });
  };

  const toggleHints = (id: number) => {
    setSelections((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      return { ...prev, [id]: { ...cur, showHints: !cur.showHints } };
    });
  };

  const selectedIds = Object.keys(selections).map(Number);
  const totalVideos = selectedIds.reduce(
    (sum, id) => sum + (selections[id]?.videoCount ?? 0),
    0,
  );

  const handleEnqueue = async () => {
    if (selectedIds.length === 0) return;
    setEnqueueing(true);
    setFeedback(null);
    try {
      const payload = selectedIds.map((id) => ({
        candidate_id: id,
        video_count: selections[id].videoCount,
        scenario_hints: selections[id].hints.map((h) => h.trim()),
      }));
      const res = await onEnqueueCandidates(payload);
      const skippedDetails = res.skipped.map(
        (s) => `${s.title || `Kandidat #${s.candidate_id}`}: ${s.reason}`,
      );
      const skippedIds = new Set(res.skipped.map((s) => s.candidate_id));

      if (res.created_jobs.length > 0 && res.skipped.length === 0) {
        setSelections({});
        setFeedback({
          kind: 'ok',
          title: `${res.created_jobs.length} video masuk antrean & langsung diproses!`,
          details: [
            res.autoStartMessage ||
              'Perintah mulai sudah dikirim ke worker. Pantau progresnya di tab Overview.',
          ],
        });
      } else if (res.created_jobs.length > 0 && res.skipped.length > 0) {
        setSelections((prev) => {
          const next: Record<number, SelectionState> = {};
          for (const id of Object.keys(prev).map(Number)) {
            if (skippedIds.has(id)) next[id] = prev[id];
          }
          return next;
        });
        setFeedback({
          kind: 'warn',
          title: `${res.created_jobs.length} video masuk antrean, ${res.skipped.length} produk dilewati.`,
          details: res.autoStartMessage
            ? [res.autoStartMessage, ...skippedDetails]
            : skippedDetails,
        });
      } else {
        // Keep checkboxes intact so user sees which item failed and why
        setFeedback({
          kind: 'err',
          title: 'Gagal mengantrekan video — tidak ada job yang dibuat.',
          details:
            skippedDetails.length > 0
              ? skippedDetails
              : ['Server tidak mengembalikan job baru. Cek log studio-api di STB.'],
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Terjadi kesalahan saat menghubungi server.';
      setFeedback({
        kind: 'err',
        title: 'Gagal mengantrekan video.',
        details: [msg],
      });
    } finally {
      setEnqueueing(false);
    }
  };

  const handleDelete = async (id: number) => {
    setDeletingId(id);
    try {
      await onDeleteCandidate(id);
      setSelections((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } finally {
      setDeletingId(null);
    }
  };

  const visibleCandidates =
    candKwFilter === '__ALL__'
      ? candidates
      : candidates.filter((c) => c.keyword.toLowerCase() === candKwFilter.toLowerCase());

  const filtered =
    statusFilter === 'ALL'
      ? keywords
      : keywords.filter((k) => k.status.toUpperCase() === statusFilter);

  return (
    <div className="space-y-4 pb-24">
      {/* Sticky Selection Action Bar */}
      {selectedIds.length > 0 && (
        <div className="sticky top-16 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-900 px-4 py-3 text-white shadow-lg">
          <div className="text-xs">
            <span className="font-bold">{selectedIds.length} produk dipilih</span>
            <span className="mx-1.5 opacity-60">•</span>
            <span>
              Total <strong>{totalVideos} video</strong> (masing-masing skenario berbeda)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={enqueueing}
              onClick={() => setSelections({})}
              className="rounded-lg border border-white/25 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
              Reset
            </button>
            <button
              type="button"
              disabled={enqueueing}
              onClick={handleEnqueue}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60"
            >
              {enqueueing ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {enqueueing ? 'Mengantrekan & Mulai...' : `Buat ${totalVideos} Video & Mulai`}
            </button>
          </div>
        </div>
      )}

      {/* Manual Product Picker Pool */}
      <Card className="p-4">
        {feedback && (
          <div
            className={`mb-3 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs ${
              feedback.kind === 'ok'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                : feedback.kind === 'warn'
                  ? 'border-amber-300 bg-amber-50 text-amber-950'
                  : 'border-rose-300 bg-rose-50 text-rose-950'
            }`}
          >
            <div className="flex items-start gap-2">
              {feedback.kind === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              ) : (
                <AlertCircle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    feedback.kind === 'warn' ? 'text-amber-700' : 'text-rose-700'
                  }`}
                />
              )}
              <div className="space-y-1">
                <div className="font-semibold">{feedback.title}</div>
                {feedback.details && feedback.details.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] opacity-90">
                    {feedback.details.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                )}
                {feedback.kind !== 'err' && onOpenOverview && (
                  <button
                    type="button"
                    onClick={onOpenOverview}
                    className="mt-1 inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    Buka Overview
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              title="Tutup pesan"
              className="rounded p-0.5 opacity-60 hover:bg-black/5 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Pilih Produk Lolos Filter ({visibleCandidates.length})
            </h2>
            <p className="text-xs text-slate-500">
              Sistem tidak lagi memilih otomatis. Centang barang yang kamu mau, tentukan{' '}
              <strong>jumlah video (1–5)</strong> per barang, lalu klik{' '}
              <strong>Buat Video</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Atur Filter
          </button>
        </div>

        {/* Keyword filter chips */}
        {candidateKeywords.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCandKwFilter('__ALL__')}
              className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                candKwFilter === '__ALL__'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Semua ({candidates.length})
            </button>
            {candidateKeywords.map((kw) => {
              const count = candidates.filter(
                (c) => c.keyword.toLowerCase() === kw.toLowerCase(),
              ).length;
              return (
                <button
                  key={kw}
                  type="button"
                  onClick={() => setCandKwFilter(kw)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                    candKwFilter.toLowerCase() === kw.toLowerCase()
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {kw} ({count})
                </button>
              );
            })}
          </div>
        )}

        {visibleCandidates.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-xs text-slate-500">
            Belum ada produk di daftar pilih. Buka <strong>Shopee Affiliate</strong> di Chrome
            harian istri dengan ekstensi <strong>Shopee Collector v0.3.2</strong> lalu cari
            kata kunci produk — seluruh barang lolos filter akan otomatis muncul di sini untuk
            kamu pilih.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {visibleCandidates.map((c) => {
              const sel = selections[c.id];
              const isSelected = Boolean(sel);
              const thumb = c.image_urls[0];
              return (
                <div
                  key={c.id}
                  className={`rounded-xl border p-3 transition ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-500'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex gap-3">
                    {/* Thumbnail (click to preview large) + Checkbox badge */}
                    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                      <button
                        type="button"
                        disabled={c.image_urls.length === 0}
                        onClick={() =>
                          c.image_urls.length > 0 && setPreview({ item: c, index: 0 })
                        }
                        title={
                          c.image_urls.length > 0
                            ? 'Klik untuk perbesar foto produk'
                            : 'Tidak ada foto'
                        }
                        className="group block h-full w-full disabled:cursor-default"
                      >
                        {thumb ? (
                          <>
                            <img
                              src={thumb}
                              alt={c.title}
                              loading="lazy"
                              className="h-full w-full object-cover transition group-hover:scale-105"
                            />
                            <span className="absolute right-1 bottom-1 inline-flex items-center gap-0.5 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                              <ZoomIn className="h-2.5 w-2.5" />
                              {c.image_urls.length}
                            </span>
                          </>
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-slate-400">
                            <ImageIcon className="h-5 w-5" />
                          </div>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSelect(c.id)}
                        title={isSelected ? 'Batal pilih produk' : 'Pilih produk'}
                        className="absolute top-1 left-1 rounded bg-white/95 p-0.5 text-slate-900 shadow-xs hover:bg-white"
                      >
                        {isSelected ? (
                          <CheckSquare className="h-4 w-4 text-emerald-700" />
                        ) : (
                          <Square className="h-4 w-4 text-slate-500" />
                        )}
                      </button>
                    </div>

                    {/* Info */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSelect(c.id)}
                          className="line-clamp-2 text-left text-xs font-semibold text-slate-900 hover:text-emerald-800"
                        >
                          {c.title}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === c.id}
                          title="Hapus dari daftar pilih"
                          onClick={() => handleDelete(c.id)}
                          className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                        >
                          {deletingId === c.id ? (
                            <Spinner className="h-3.5 w-3.5" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                        <span className="truncate font-medium">{c.shop_name ?? 'Toko'}</span>
                        {c.shop_badge && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                            {c.shop_badge}
                          </span>
                        )}
                        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                          {c.keyword}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px]">
                        <span className="font-bold text-slate-900">{formatRp(c.price)}</span>
                        <span className="font-semibold text-emerald-700">
                          Komisi {c.commission_pct?.toFixed(0) ?? 0}%
                          {c.commission_xtra ? ' XTRA' : ''} (
                          {formatRp(c.commission_snapshot)})
                        </span>
                        <span className="text-slate-600">
                          Terjual {c.sold_total ?? c.sold_30d ?? 0}
                        </span>
                        <span className="text-amber-700">★{c.rating?.toFixed(1) ?? '—'}</span>
                        <span className="text-slate-500">
                          {c.image_urls.length} foto • Skor {c.selection_score.toFixed(1)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        {c.image_urls.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setPreview({ item: c, index: 0 })}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
                          >
                            <ZoomIn className="h-3 w-3" />
                            Lihat {c.image_urls.length} foto
                          </button>
                        )}
                        <a
                          href={c.affiliate_url || c.product_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Cek Produk
                        </a>
                        {!isSelected && (
                          <button
                            type="button"
                            onClick={() => toggleSelect(c.id)}
                            className="ml-auto rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                          >
                            Pilih
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Per-product video count & optional scenario notes */}
                  {isSelected && sel && (
                    <div className="mt-3 space-y-2 border-t border-emerald-200 pt-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-800">Jumlah video:</span>
                          {[1, 2, 3, 4, 5].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setVideoCount(c.id, n)}
                              className={`h-7 w-7 rounded-lg text-xs font-bold ${
                                sel.videoCount === n
                                  ? 'bg-emerald-700 text-white'
                                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleHints(c.id)}
                          className="text-[11px] font-semibold text-emerald-800 hover:underline"
                        >
                          {sel.showHints
                            ? 'Sembunyikan catatan skenario'
                            : '+ Atur skenario sendiri (opsional)'}
                        </button>
                      </div>

                      {!sel.showHints && sel.videoCount > 1 && (
                        <p className="text-[11px] text-emerald-900/80">
                          Gemini otomatis membuat <strong>{sel.videoCount} skenario berbeda</strong>{' '}
                          (lokasi, sudut kamera, &amp; aktivitas berbeda) untuk produk yang sama.
                        </p>
                      )}

                      {sel.showHints && (
                        <div className="space-y-1.5">
                          {Array.from({ length: sel.videoCount }, (_, idx) => (
                            <input
                              key={idx}
                              type="text"
                              value={sel.hints[idx] ?? ''}
                              onChange={(e) => setHint(c.id, idx, e.target.value)}
                              placeholder={`Video ${idx + 1}: kosongkan untuk otomatis, atau tulis skenario (mis. pagi di dapur / meja kerja / teras)`}
                              className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-emerald-600"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Filter Summary + Manual Keyword */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Tambah Kata Kunci Manual (Cadangan)
            </h2>
            <p className="text-xs text-slate-500">
              Antrean utama masuk otomatis dari pencarian di Shopee Collector v0.3.2.
            </p>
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
              Filter Produk Aktif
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
                Rating ≥{' '}
                <strong className="text-slate-900">{autoPick.min_product_rating}</strong>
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

      {/* Keywords history */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Riwayat Kata Kunci ({filtered.length})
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

      {/* Product Image Preview Lightbox */}
      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={() => setPreview(null)}
        >
          <div
            className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-slate-900">
                  {preview.item.title}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Foto {preview.index + 1} / {preview.item.image_urls.length} •{' '}
                  {preview.item.shop_name ?? 'Toko'} • {formatRp(preview.item.price)} • Komisi{' '}
                  {preview.item.commission_pct?.toFixed(0) ?? 0}%
                  {preview.item.commission_xtra ? ' XTRA' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                title="Tutup (Esc)"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative flex flex-1 items-center justify-center bg-slate-100 p-4">
              <img
                src={preview.item.image_urls[preview.index]}
                alt={`${preview.item.title} foto ${preview.index + 1}`}
                className="max-h-[60vh] max-w-full rounded-lg object-contain shadow-sm"
              />
              {preview.item.image_urls.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setPreview((p) =>
                        p
                          ? {
                              ...p,
                              index:
                                (p.index - 1 + p.item.image_urls.length) %
                                p.item.image_urls.length,
                            }
                          : null,
                      )
                    }
                    title="Foto sebelumnya (←)"
                    className="absolute left-3 rounded-full bg-white/90 p-2 text-slate-800 shadow hover:bg-white"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPreview((p) =>
                        p
                          ? { ...p, index: (p.index + 1) % p.item.image_urls.length }
                          : null,
                      )
                    }
                    title="Foto berikutnya (→)"
                    className="absolute right-3 rounded-full bg-white/90 p-2 text-slate-800 shadow hover:bg-white"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {preview.item.image_urls.length > 1 && (
              <div className="flex gap-2 overflow-x-auto border-t border-slate-200 bg-white px-4 py-2.5">
                {preview.item.image_urls.map((url, idx) => (
                  <button
                    key={url + idx}
                    type="button"
                    onClick={() => setPreview((p) => (p ? { ...p, index: idx } : null))}
                    className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${
                      idx === preview.index
                        ? 'border-emerald-600 ring-1 ring-emerald-500'
                        : 'border-slate-200 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={url}
                      alt={`Thumbnail ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
              <a
                href={preview.item.affiliate_url || preview.item.product_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-950"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Buka di Shopee
              </a>
              <button
                type="button"
                onClick={() => toggleSelect(preview.item.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  selections[preview.item.id]
                    ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {selections[preview.item.id] ? (
                  <>
                    <CheckSquare className="h-3.5 w-3.5" />
                    Sudah Dipilih
                  </>
                ) : (
                  <>
                    <Square className="h-3.5 w-3.5" />
                    Pilih Produk Ini
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
