import { useState } from 'react';
import { Copy, Check, Download, ExternalLink, RotateCcw } from 'lucide-react';
import type { ContentItem } from '../types';
import { fetchMediaBlob } from '../api';
import {
  Card,
  Spinner,
  StatusBadge,
  copyToClipboard,
  formatCooldownRemaining,
  formatShortTime,
} from './Badge';

const QUEUE_TABS = [
  { key: 'APPROVED', label: 'Approved (Siap Post)' },
  { key: 'RENDERING', label: 'Rendering' },
  { key: 'RESEARCH_INCOMPLETE', label: 'Research Incomplete' },
  { key: 'RENDER_FAILED', label: 'Render Failed' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'EXPIRED', label: 'Expired' },
];

export function QueueView({
  token,
  items,
  activeStatus,
  onChangeStatus,
  onNotify,
  onRetryItem,
  onCancelItem,
}: {
  token: string;
  items: ContentItem[];
  activeStatus: string;
  onChangeStatus: (st: string) => void;
  onNotify: (msg: string) => void;
  onRetryItem?: (itemId: number) => Promise<void>;
  onCancelItem?: (itemId: number) => Promise<void>;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [busyItemId, setBusyItemId] = useState<number | null>(null);

  const filtered = items.filter((i) => i.status.toUpperCase() === activeStatus);

  const handleCopy = async (key: string, text: string | null | undefined, label: string) => {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      onNotify(`${label} disalin ke clipboard.`);
      window.setTimeout(() => setCopiedKey(null), 1500);
    }
  };

  const handleDownload = async (item: ContentItem) => {
    setDownloadingId(item.id);
    try {
      const blob = await fetchMediaBlob(token, item.id, 'video');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `affiliate-item-${item.id}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengunduh preview.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="bg-slate-50 px-4 py-3 text-xs text-slate-600">
        <strong className="text-slate-900">Fungsi Distribusi:</strong> arsip seluruh video per
        tahap. Di tab <strong>Approved</strong>, unduh video lalu salin caption, hashtag, dan
        link affiliate untuk upload aman dari HP. Di tab <strong>Render Failed</strong>, klik{' '}
        <strong>Coba Ulang</strong> untuk langsung mengantrekan kembali item yang gagal (bila
        skrip Gemini sudah ada, langsung lanjut ke Google Flow).
      </Card>
      <div className="flex flex-wrap gap-1.5">
        {QUEUE_TABS.map((tab) => {
          const count = items.filter((i) => i.status.toUpperCase() === tab.key).length;
          const active = activeStatus === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onChangeStatus(tab.key)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <Card className="px-6 py-12 text-center text-xs text-slate-500">
          Tidak ada item pada tab <strong>{activeStatus}</strong>.
        </Card>
      ) : (
        <div className="grid gap-3">
          {filtered.map((item) => {
            const listing = item.primary_listing;
            return (
              <Card key={item.id} className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {item.product_title}
                      </span>
                      <StatusBadge status={item.status} />
                      <span className="font-mono text-[11px] text-slate-400">
                        #{item.id}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{listing?.shop_name ?? 'Toko —'}</span>
                      <span className="uppercase">{listing?.platform ?? '—'}</span>
                      {listing?.commission_pct != null && (
                        <span>Komisi {listing.commission_pct.toFixed(1)}%</span>
                      )}
                      <span>Diperbarui {formatShortTime(item.updated_at)}</span>
                    </div>
                    {item.reject_reason && (
                      <p className="text-xs text-rose-700">
                        <strong>Alasan:</strong> {item.reject_reason}
                      </p>
                    )}
                    {item.status === 'RESEARCH_INCOMPLETE' && item.review_note && (
                      <p className="text-xs text-orange-800">{item.review_note}</p>
                    )}
                    {item.status === 'REJECTED' && item.cooldown_until && (
                      <p className="text-xs text-slate-600">
                        <strong>Cooldown:</strong>{' '}
                        {formatCooldownRemaining(item.cooldown_until)} (hingga{' '}
                        {formatShortTime(item.cooldown_until)})
                      </p>
                    )}
                  </div>

                  {item.status === 'APPROVED' && item.preview_video_path && (
                    <button
                      type="button"
                      disabled={downloadingId === item.id}
                      onClick={() => handleDownload(item)}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {downloadingId === item.id ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {downloadingId === item.id ? 'Mengunduh...' : 'Unduh Preview'}
                    </button>
                  )}

                  {item.status === 'RENDER_FAILED' && onRetryItem && (
                    <button
                      type="button"
                      disabled={busyItemId === item.id}
                      onClick={async () => {
                        setBusyItemId(item.id);
                        try {
                          await onRetryItem(item.id);
                        } finally {
                          setBusyItemId(null);
                        }
                      }}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {busyItemId === item.id ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      {busyItemId === item.id ? 'Mengirim...' : 'Coba Ulang'}
                    </button>
                  )}

                  {item.status === 'RENDERING' && onCancelItem && (
                    <button
                      type="button"
                      disabled={busyItemId === item.id}
                      onClick={async () => {
                        setBusyItemId(item.id);
                        try {
                          await onCancelItem(item.id);
                        } finally {
                          setBusyItemId(null);
                        }
                      }}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      {busyItemId === item.id ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : null}
                      Batalkan
                    </button>
                  )}
                </div>

                {item.status === 'APPROVED' && (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    <CopyButton
                      active={copiedKey === `ct-${item.id}`}
                      label="Caption TikTok"
                      disabled={!item.caption_tiktok}
                      onClick={() =>
                        handleCopy(`ct-${item.id}`, item.caption_tiktok, 'Caption TikTok')
                      }
                    />
                    <CopyButton
                      active={copiedKey === `ht-${item.id}`}
                      label="Hashtag TikTok"
                      disabled={!item.hashtags_tiktok}
                      onClick={() =>
                        handleCopy(`ht-${item.id}`, item.hashtags_tiktok, 'Hashtag TikTok')
                      }
                    />
                    <CopyButton
                      active={copiedKey === `cs-${item.id}`}
                      label="Caption Shopee"
                      disabled={!item.caption_shopee}
                      onClick={() =>
                        handleCopy(`cs-${item.id}`, item.caption_shopee, 'Caption Shopee')
                      }
                    />
                    <CopyButton
                      active={copiedKey === `hs-${item.id}`}
                      label="Hashtag Shopee"
                      disabled={!item.hashtags_shopee}
                      onClick={() =>
                        handleCopy(`hs-${item.id}`, item.hashtags_shopee, 'Hashtag Shopee')
                      }
                    />
                    <CopyButton
                      active={copiedKey === `pu-${item.id}`}
                      label="Product URL"
                      disabled={!listing?.product_url}
                      onClick={() =>
                        handleCopy(`pu-${item.id}`, listing?.product_url, 'Product URL')
                      }
                    />
                    <CopyButton
                      active={copiedKey === `au-${item.id}`}
                      label="Affiliate URL"
                      disabled={!listing?.affiliate_url}
                      onClick={() =>
                        handleCopy(`au-${item.id}`, listing?.affiliate_url, 'Affiliate URL')
                      }
                    />
                    {listing?.affiliate_url && (
                      <a
                        href={listing.affiliate_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Buka Link
                      </a>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CopyButton({
  label,
  active,
  disabled,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
    >
      {active ? (
        <Check className="h-3.5 w-3.5 text-emerald-600" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {label}
    </button>
  );
}
