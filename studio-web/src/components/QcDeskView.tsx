import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  Save,
  Star,
  Store,
  TrendingUp,
  Video,
  XCircle,
} from 'lucide-react';
import type { ContentItem } from '../types';
import { useMediaUrl } from '../hooks/useMediaUrl';
import { Card, Spinner, StatusBadge } from './Badge';

export function QcDeskView({
  token,
  items,
  onSaveEdits,
  onAction,
}: {
  token: string;
  items: ContentItem[];
  onSaveEdits: (
    itemId: number,
    payload: {
      caption_tiktok: string;
      hashtags_tiktok: string;
      caption_shopee: string;
      hashtags_shopee: string;
      review_note: string;
      scenes: Array<{ scene_no: number; beat_summary_id: string; prompt_en: string }>;
    },
  ) => Promise<void>;
  onAction: (
    itemId: number,
    payload:
      | { action: 'approve' }
      | { action: 'regen'; from_scene_no: number; review_note: string }
      | { action: 'reject'; reason: string; cooldown_days: number },
  ) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(items[0]?.id ?? null);

  useEffect(() => {
    if (items.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!items.some((i) => i.id === selectedId)) {
      setSelectedId(items[0].id);
    }
  }, [items, selectedId]);

  const item = items.find((i) => i.id === selectedId) ?? null;

  if (items.length === 0) {
    return (
      <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
        <CheckCircle2 className="mb-3 h-10 w-10 text-emerald-500" />
        <h2 className="text-base font-semibold text-slate-900">Meja QC Bersih</h2>
        <p className="mt-1 max-w-md text-xs text-slate-500">
          Tidak ada video berstatus <code>PENDING_QC</code> saat ini. Jalankan worker
          browser atau tunggu render selesai.
        </p>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 xl:grid-cols-12">
      {/* Queue Sidebar */}
      <Card className="overflow-hidden xl:col-span-3">
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Antrean QC ({items.length})
          </h2>
        </div>
        <div className="thin-scroll flex max-h-[260px] flex-col divide-y divide-slate-100 overflow-y-auto xl:max-h-[760px]">
          {items.map((it) => {
            const active = it.id === selectedId;
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => setSelectedId(it.id)}
                className={`w-full px-4 py-3 text-left ${
                  active
                    ? 'border-l-4 border-l-slate-900 bg-slate-100'
                    : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2 text-xs font-semibold text-slate-900">
                    {it.product_title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-slate-500">
                    #{it.id}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <span className="uppercase">{it.primary_listing?.platform ?? '—'}</span>
                  <span>•</span>
                  <span>{it.primary_listing?.shop_name ?? 'Toko —'}</span>
                  {it.primary_listing?.selection_score != null && (
                    <>
                      <span>•</span>
                      <span className="font-semibold text-slate-700">
                        Skor {it.primary_listing.selection_score.toFixed(1)}
                      </span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Main Inspection Panel */}
      {item && (
        <QcDetailPanel
          key={item.id}
          token={token}
          item={item}
          onSaveEdits={onSaveEdits}
          onAction={onAction}
        />
      )}
    </div>
  );
}

function QcDetailPanel({
  token,
  item,
  onSaveEdits,
  onAction,
}: {
  token: string;
  item: ContentItem;
  onSaveEdits: (
    itemId: number,
    payload: {
      caption_tiktok: string;
      hashtags_tiktok: string;
      caption_shopee: string;
      hashtags_shopee: string;
      review_note: string;
      scenes: Array<{ scene_no: number; beat_summary_id: string; prompt_en: string }>;
    },
  ) => Promise<void>;
  onAction: (
    itemId: number,
    payload:
      | { action: 'approve' }
      | { action: 'regen'; from_scene_no: number; review_note: string }
      | { action: 'reject'; reason: string; cooldown_days: number },
  ) => Promise<void>;
}) {
  const videoMedia = useMediaUrl(token, item.id, 'video', Boolean(item.preview_video_path));
  const refMedia = useMediaUrl(token, item.id, 'ref', Boolean(item.selected_image));

  const [captionTiktok, setCaptionTiktok] = useState(item.caption_tiktok ?? '');
  const [hashtagsTiktok, setHashtagsTiktok] = useState(item.hashtags_tiktok ?? '');
  const [captionShopee, setCaptionShopee] = useState(item.caption_shopee ?? '');
  const [hashtagsShopee, setHashtagsShopee] = useState(item.hashtags_shopee ?? '');
  const [reviewNote, setReviewNote] = useState(item.review_note ?? '');
  const [sceneDrafts, setSceneDrafts] = useState(
    item.scenes.map((s) => ({
      scene_no: s.scene_no,
      beat_summary_id: s.beat_summary_id ?? '',
      prompt_en: s.prompt_en ?? '',
    })),
  );

  const [fromSceneNo, setFromSceneNo] = useState(item.scenes[0]?.scene_no ?? 1);
  const [rejectReason, setRejectReason] = useState('');
  const [cooldownDaysText, setCooldownDaysText] = useState('30');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busy = busyAction !== null;

  const listing = item.primary_listing;
  const refImg = item.selected_image;

  const handleSave = async () => {
    setBusyAction('save');
    try {
      await onSaveEdits(item.id, {
        caption_tiktok: captionTiktok,
        hashtags_tiktok: hashtagsTiktok,
        caption_shopee: captionShopee,
        hashtags_shopee: hashtagsShopee,
        review_note: reviewNote,
        scenes: sceneDrafts,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprove = async () => {
    setBusyAction('approve');
    try {
      await onAction(item.id, { action: 'approve' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegen = async () => {
    setBusyAction('regen');
    try {
      await onAction(item.id, {
        action: 'regen',
        from_scene_no: fromSceneNo,
        review_note: reviewNote,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleReject = async () => {
    setBusyAction('reject');
    try {
      await onAction(item.id, {
        action: 'reject',
        reason: rejectReason.trim() || 'Tidak lolos QC visual / produk',
        cooldown_days: Math.min(365, Math.max(1, Number.parseInt(cooldownDaysText, 10) || 30)),
      });
      setShowRejectBox(false);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-4 xl:col-span-9">
      {/* Side-by-side 9:16 Video Preview & Original Reference Photo */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                {item.product_title}
              </h2>
              <StatusBadge status={item.status} />
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Item #{item.id} • Retry: {item.retry_count}x
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {listing?.product_url && (
              <a
                href={listing.product_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Product URL
              </a>
            )}
            {listing?.affiliate_url && (
              <a
                href={listing.affiliate_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Affiliate URL
              </a>
            )}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* Video 9:16 */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Video className="h-3.5 w-3.5" />
              Preview Video 9:16 (720p)
            </div>
            <div className="mx-auto flex aspect-[9/16] max-h-[520px] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
              {videoMedia.loading ? (
                <span className="inline-flex items-center gap-2 text-xs text-slate-300">
                  <Spinner className="h-4 w-4" />
                  Memuat preview video...
                </span>
              ) : videoMedia.url ? (
                <video
                  src={videoMedia.url}
                  controls
                  playsInline
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="px-4 text-center text-xs text-slate-400">
                  {videoMedia.error ?? 'Belum ada file preview video.'}
                </span>
              )}
            </div>
          </div>

          {/* Original Product Photo */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <ImageIcon className="h-3.5 w-3.5" />
                Foto Asli Toko Terpilih
              </span>
              {refImg?.quality_score != null && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                  Skor {refImg.quality_score.toFixed(1)}/10
                </span>
              )}
            </div>
            <div className="mx-auto flex aspect-[9/16] max-h-[520px] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
              {refMedia.loading ? (
                <span className="inline-flex items-center gap-2 text-xs text-slate-600">
                  <Spinner className="h-4 w-4" />
                  Memuat foto asli toko...
                </span>
              ) : refMedia.url ? (
                <img
                  src={refMedia.url}
                  alt={item.product_title}
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="px-4 text-center text-xs text-slate-500">
                  {refMedia.error ?? 'Foto referensi tidak tersedia.'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Transparent Store & Photo Metadata */}
        <div className="mt-4 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <MetaBox
            icon={<Store className="h-3.5 w-3.5 text-slate-500" />}
            label="Toko & Platform"
            value={
              listing
                ? `${listing.shop_name ?? '—'} (${listing.platform.toUpperCase()})`
                : '—'
            }
            sub={listing?.shop_badge ? `Badge: ${listing.shop_badge}` : undefined}
          />
          <MetaBox
            icon={<Star className="h-3.5 w-3.5 text-amber-500" />}
            label="Rating & Ulasan"
            value={
              listing?.rating_snapshot != null
                ? `${listing.rating_snapshot.toFixed(2)} (${listing.review_count_snapshot ?? 0} ulasan)`
                : '—'
            }
            sub={
              listing?.weighted_rating != null
                ? `Weighted: ${listing.weighted_rating.toFixed(3)}`
                : undefined
            }
          />
          <MetaBox
            icon={<TrendingUp className="h-3.5 w-3.5 text-blue-600" />}
            label="Laju & Terjual"
            value={
              listing?.velocity_per_day != null
                ? `${listing.velocity_per_day.toFixed(1)}/hari`
                : '—'
            }
            sub={`Src: ${listing?.velocity_source ?? '—'} • Total: ${listing?.sold_total_snapshot ?? 0}`}
          />
          <MetaBox
            label="Komisi & Skor"
            value={
              listing?.commission_pct != null
                ? `${listing.commission_pct.toFixed(1)}%${listing.commission_xtra ? ' XTRA' : ''}`
                : '—'
            }
            sub={
              listing?.selection_score != null
                ? `Skor Toko: ${listing.selection_score.toFixed(1)}/100`
                : undefined
            }
          />
        </div>

        {(listing?.selection_reason || refImg?.quality_reason) && (
          <div className="mt-3 space-y-1 text-xs text-slate-600">
            {listing?.selection_reason && (
              <p>
                <strong className="text-slate-800">Alasan pilih toko:</strong>{' '}
                {listing.selection_reason}
              </p>
            )}
            {refImg?.quality_reason && (
              <p>
                <strong className="text-slate-800">Alasan pilih foto:</strong>{' '}
                {refImg.quality_reason}
                {refImg.width && refImg.height ? ` (${refImg.width}×${refImg.height}px)` : ''}
              </p>
            )}
          </div>
        )}
      </Card>

      {/* Captions (TikTok vs Shopee Separate) & Scenes */}
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Caption, Hashtag (Terpisah) &amp; Scene Prompt
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            {busyAction === 'save' ? <Spinner className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {busyAction === 'save' ? 'Menyimpan...' : 'Simpan Perubahan'}
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <div className="text-xs font-semibold text-slate-800">TikTok Shop</div>
            <textarea
              rows={3}
              value={captionTiktok}
              onChange={(e) => setCaptionTiktok(e.target.value)}
              placeholder="Caption khusus TikTok..."
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs outline-none focus:border-slate-900"
            />
            <input
              type="text"
              value={hashtagsTiktok}
              onChange={(e) => setHashtagsTiktok(e.target.value)}
              placeholder="#tiktokshop #rekomendasi..."
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-slate-900"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-orange-200/80 bg-orange-50/40 p-3">
            <div className="text-xs font-semibold text-orange-900">Shopee Video</div>
            <textarea
              rows={3}
              value={captionShopee}
              onChange={(e) => setCaptionShopee(e.target.value)}
              placeholder="Caption khusus Shopee..."
              className="w-full rounded-lg border border-orange-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-orange-500"
            />
            <input
              type="text"
              value={hashtagsShopee}
              onChange={(e) => setHashtagsShopee(e.target.value)}
              placeholder="#shopeevideo #racunshopee..."
              className="w-full rounded-lg border border-orange-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-500"
            />
          </div>
        </div>

        {/* Scene List */}
        {item.scenes.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">Daftar Scene</div>
            <div className="space-y-2">
              {item.scenes.map((sc, idx) => (
                <div
                  key={sc.id}
                  className="rounded-lg border border-slate-200 bg-white p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        Scene {sc.scene_no}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                        {sc.mode}
                      </span>
                      <StatusBadge status={sc.status} />
                    </div>
                  </div>
                  <input
                    type="text"
                    value={sceneDrafts[idx]?.beat_summary_id ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSceneDrafts((prev) =>
                        prev.map((d, i) =>
                          i === idx ? { ...d, beat_summary_id: val } : d,
                        ),
                      );
                    }}
                    placeholder="Ringkasan beat (Bahasa Indonesia)"
                    className="mb-1.5 w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs outline-none focus:border-slate-900"
                  />
                  <textarea
                    rows={2}
                    value={sceneDrafts[idx]?.prompt_en ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSceneDrafts((prev) =>
                        prev.map((d, i) => (i === idx ? { ...d, prompt_en: val } : d)),
                      );
                    }}
                    placeholder="Prompt (English) untuk Google Flow..."
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-slate-900"
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Atomic QC Action Bar */}
      <Card className="space-y-3 p-4">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Catatan Review (digunakan saat Regen)
          </label>
          <input
            type="text"
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
            placeholder="Contoh: Warna tutup botol di Scene 2 agak meleset, perketat detail..."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-slate-900"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleApprove}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busyAction === 'approve' ? <Spinner className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            {busyAction === 'approve' ? 'Menyetujui...' : 'Approve'}
          </button>

          <div className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 p-1">
            <select
              value={fromSceneNo}
              onChange={(e) => setFromSceneNo(Number(e.target.value))}
              className="rounded bg-white px-2 py-1.5 text-xs font-medium text-slate-800 outline-none"
            >
              {(item.scenes.length > 0 ? item.scenes : [{ scene_no: 1 }]).map((sc) => (
                <option key={sc.scene_no} value={sc.scene_no}>
                  Dari Scene {sc.scene_no}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={handleRegen}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {busyAction === 'regen' ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {busyAction === 'regen' ? 'Mengirim...' : 'Regen'}
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => setShowRejectBox((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
          >
            <XCircle className="h-4 w-4" />
            Reject
          </button>
        </div>

        {showRejectBox && (
          <div className="grid gap-2 rounded-lg border border-rose-200 bg-rose-50/70 p-3 sm:grid-cols-12">
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Alasan reject (wajib jelas)"
              className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs outline-none focus:border-rose-500 sm:col-span-7"
            />
            <label className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 sm:col-span-3">
              <span>Cooldown</span>
              <input
                type="text"
                inputMode="numeric"
                value={cooldownDaysText}
                onChange={(e) => setCooldownDaysText(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-12 rounded border border-slate-300 px-1 py-0.5 text-center font-semibold"
              />
              <span>hr</span>
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={handleReject}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 sm:col-span-2"
            >
              {busyAction === 'reject' && <Spinner className="h-3.5 w-3.5" />}
              {busyAction === 'reject' ? 'Menolak...' : 'Konfirmasi'}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}

function MetaBox({
  icon,
  label,
  value,
  sub,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
        {icon}
        {label}
      </div>
      <div className="font-semibold text-slate-900">{value}</div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}
