import type { ReactNode } from 'react';

const STATUS_STYLES: Record<string, string> = {
  // Worker
  OFFLINE: 'bg-slate-200 text-slate-700 border-slate-300',
  IDLE_STANDBY: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  STARTING: 'bg-sky-50 text-sky-700 border-sky-200',
  RUNNING: 'bg-blue-50 text-blue-700 border-blue-200',
  PAUSED_AUTH: 'bg-amber-50 text-amber-800 border-amber-300',
  PAUSED_ERROR: 'bg-rose-50 text-rose-700 border-rose-200',
  STOPPING: 'bg-orange-50 text-orange-700 border-orange-200',
  // Keywords / Items / Scenes
  PENDING: 'bg-slate-100 text-slate-700 border-slate-200',
  SEARCHING: 'bg-blue-50 text-blue-700 border-blue-200',
  SEARCHED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  DRAFTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  RENDERING: 'bg-sky-50 text-sky-700 border-sky-200',
  PENDING_QC: 'bg-amber-50 text-amber-800 border-amber-300',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  UPLOADED: 'bg-teal-50 text-teal-700 border-teal-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  EXPIRED: 'bg-slate-200 text-slate-600 border-slate-300',
  RESEARCH_INCOMPLETE: 'bg-orange-50 text-orange-800 border-orange-300',
  RENDER_FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
  FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
  DONE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  STALE: 'bg-amber-50 text-amber-700 border-amber-200',
};

export function StatusBadge({
  status,
  dot = false,
  className = '',
}: {
  status: string;
  dot?: boolean;
  className?: string;
}) {
  const normalized = status.toUpperCase();
  const style =
    STATUS_STYLES[normalized] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap ${style} ${className}`}
    >
      {dot && (
        <span
          className={`h-1.5 w-1.5 rounded-full bg-current ${
            normalized === 'RUNNING' || normalized === 'STARTING' ? 'animate-pulse' : ''
          }`}
        />
      )}
      {normalized}
    </span>
  );
}

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
      aria-hidden="true"
    />
  );
}

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white shadow-xs ${className}`}
    >
      {children}
    </div>
  );
}

export function parseSqliteUtc(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  if (raw.includes('T')) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(raw.replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatShortTime(raw: string | null | undefined): string {
  const d = parseSqliteUtc(raw);
  if (!d) return '—';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCooldownRemaining(cooldownUntil: string | null | undefined): string {
  const target = parseSqliteUtc(cooldownUntil);
  if (!target) return '—';
  const diffMs = target.getTime() - Date.now();
  if (diffMs <= 0) return 'Selesai';
  const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  return `${days} hari lagi`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}
