import { useState, useEffect } from 'react';
import {
  Play,
  Square,
  OctagonX,
  RotateCw,
  AlertTriangle,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { WorkerAction, WorkerStatus } from '../types';
import { Card, StatusBadge, formatShortTime } from './Badge';

export function OverviewBar({
  worker,
  sseConnected,
  busyAction,
  onControl,
  onJumpToTab,
}: {
  worker: WorkerStatus | null;
  sseConnected: boolean;
  busyAction: string | null;
  onControl: (action: WorkerAction, maxJobs: number) => void;
  onJumpToTab: (tab: 'overview' | 'qc' | 'keywords' | 'queue' | 'settings', queueFilter?: string) => void;
}) {
  const [maxJobs, setMaxJobs] = useState(worker?.max_jobs_per_run ?? 3);

  useEffect(() => {
    if (worker?.max_jobs_per_run) {
      setMaxJobs(worker.max_jobs_per_run);
    }
  }, [worker?.max_jobs_per_run]);

  const status = (worker?.status ?? 'OFFLINE').toUpperCase();
  const q = worker?.queues ?? {
    pending_keywords: 0,
    drafted: 0,
    rendering: 0,
    pending_qc: 0,
    approved: 0,
    uploaded: 0,
    rejected: 0,
    expired: 0,
    research_incomplete: 0,
    render_failed: 0,
  };

  const isPausedAuth = status === 'PAUSED_AUTH';
  const isPausedError = status === 'PAUSED_ERROR';
  const isRunning = status === 'RUNNING' || status === 'STARTING';

  const summaryCards: Array<{
    label: string;
    value: number;
    accent: string;
    onClick: () => void;
  }> = [
    {
      label: 'Keyword Pending',
      value: q.pending_keywords,
      accent: 'text-slate-900',
      onClick: () => onJumpToTab('keywords'),
    },
    {
      label: 'Rendering',
      value: q.rendering,
      accent: 'text-sky-700',
      onClick: () => onJumpToTab('queue', 'RENDERING'),
    },
    {
      label: 'Menunggu QC',
      value: q.pending_qc,
      accent: 'text-amber-700',
      onClick: () => onJumpToTab('qc'),
    },
    {
      label: 'Approved',
      value: q.approved,
      accent: 'text-emerald-700',
      onClick: () => onJumpToTab('queue', 'APPROVED'),
    },
    {
      label: 'Riset Kurang',
      value: q.research_incomplete,
      accent: 'text-orange-700',
      onClick: () => onJumpToTab('queue', 'RESEARCH_INCOMPLETE'),
    },
    {
      label: 'Render Gagal',
      value: q.render_failed,
      accent: 'text-rose-700',
      onClick: () => onJumpToTab('queue', 'RENDER_FAILED'),
    },
  ];

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">
                Browser Worker (Laptop Windows)
              </span>
              <StatusBadge status={status} dot />
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  sseConnected
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {sseConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                {sseConnected ? 'Live' : 'Polling'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>Heartbeat terakhir: {formatShortTime(worker?.last_seen_at)}</span>
              {worker?.current_job_id != null && (
                <span>Job aktif: #{worker.current_job_id}</span>
              )}
              {worker?.desired_action && (
                <span className="font-medium text-blue-700">
                  Perintah antre: {worker.desired_action}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
              <span className="whitespace-nowrap">Max job</span>
              <input
                type="number"
                min={1}
                max={10}
                value={maxJobs}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isNaN(n)) setMaxJobs(Math.min(10, Math.max(1, n)));
                }}
                className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-center text-xs font-semibold text-slate-900 outline-none focus:border-slate-900"
              />
            </label>

            {isPausedAuth || isPausedError ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => onControl('RESUME', maxJobs)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Sudah Beres, Lanjutkan
              </button>
            ) : (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => onControl('START_BATCH', maxJobs)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" />
                Jalankan Worker Browser
              </button>
            )}

            <button
              type="button"
              disabled={busyAction !== null || (!isRunning && status !== 'STOPPING')}
              onClick={() => onControl('STOP_GRACEFUL', maxJobs)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Square className="h-3.5 w-3.5" />
              Hentikan Setelah Job Ini
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => onControl('STOP_NOW', maxJobs)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <OctagonX className="h-3.5 w-3.5" />
              Stop Paksa
            </button>
          </div>
        </div>

        {(isPausedAuth || isPausedError || worker?.last_error_msg) && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <span className="font-semibold">
                {worker?.last_error_code ? `[${worker.last_error_code}] ` : ''}
              </span>
              {worker?.last_error_msg ??
                (isPausedAuth
                  ? 'Worker menunggu login / 2FA / CAPTCHA di jendela Chromium laptop.'
                  : 'Worker berhenti karena error.')}
            </div>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {summaryCards.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={c.onClick}
            className="rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-xs hover:border-slate-300 hover:bg-slate-50"
          >
            <div className="text-[11px] font-medium text-slate-500">{c.label}</div>
            <div className={`mt-1 text-2xl font-bold tabular-nums ${c.accent}`}>
              {c.value}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
