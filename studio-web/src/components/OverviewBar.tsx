import { useState, useEffect } from 'react';
import {
  Play,
  Square,
  OctagonX,
  RotateCw,
  AlertTriangle,
  Wifi,
  WifiOff,
  CheckCircle2,
  Info,
} from 'lucide-react';
import type { ContentItem, WorkerAction, WorkerStatus } from '../types';
import { Card, Spinner, StatusBadge, formatShortTime } from './Badge';
import type { TutorialTargetTab } from './TutorialView';

const WORKER_STATUS_HELP: Record<string, string> = {
  OFFLINE:
    'Worker belum terhubung ke STB. Buka C:\\affiliate-worker\\start-worker.bat di laptop istri.',
  IDLE_STANDBY:
    'Siap menerima perintah. Pastikan sudah ada produk di antrean lalu klik Jalankan Worker Browser.',
  STARTING:
    'Perintah sudah diterima worker. Sedang mengambil job berikutnya dari antrean STB...',
  RUNNING:
    'Worker sedang mengerjakan job secara otomatis. Jangan tutup jendela start-worker.bat.',
  PAUSED_AUTH:
    'Butuh login / verifikasi akun (Gemini atau Google Flow). Selesaikan di laptop lalu klik Sudah Beres, Lanjutkan.',
  PAUSED_ERROR:
    'Worker berhenti sementara karena kendala teknis. Baca pesan error di bawah lalu perbaiki sebelum melanjutkan.',
  STOPPING:
    'Worker sedang menyelesaikan job yang sedang berjalan lalu akan berhenti dengan rapi.',
};

export function OverviewBar({
  worker,
  items,
  sseConnected,
  busyAction,
  onControl,
  onJumpToTab,
}: {
  worker: WorkerStatus | null;
  items: ContentItem[];
  sseConnected: boolean;
  busyAction: string | null;
  onControl: (action: WorkerAction, maxJobs: number) => void;
  onJumpToTab: (tab: TutorialTargetTab, queueFilter?: string) => void;
}) {
  const [maxJobsText, setMaxJobsText] = useState(String(worker?.max_jobs_per_run ?? 2));
  const [editingMaxJobs, setEditingMaxJobs] = useState(false);

  useEffect(() => {
    if (!editingMaxJobs && worker?.max_jobs_per_run) {
      setMaxJobsText(String(worker.max_jobs_per_run));
    }
  }, [worker?.max_jobs_per_run, editingMaxJobs]);

  const maxJobs = Math.min(30, Math.max(1, Number.parseInt(maxJobsText, 10) || 6));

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
  const isStopping = status === 'STOPPING';
  const isBusyPipeline = isRunning || isStopping || Boolean(worker?.desired_action);

  const activeItem =
    items.find((i) => i.status.toUpperCase() === 'RENDERING') ??
    items.find((i) => i.status.toUpperCase() === 'DRAFTED') ??
    null;

  const neededJobs = Math.min(30, q.drafted * 2 + q.rendering);
  const activeStage = !activeItem
    ? 'Menunggu/memeriksa antrean job di STB...'
    : activeItem.status.toUpperCase() === 'DRAFTED'
      ? `Tahap 2/3 — Gemini Helium PRO sedang membaca foto & menulis skrip 1 klip natural (${activeItem.product_title})`
      : `Tahap 3/3 — Google Flow merender video bisu natural 10–15s (${activeItem.product_title})`;

  const activeStageIdx = !activeItem
    ? 0
    : activeItem.status.toUpperCase() === 'DRAFTED'
      ? 1
      : 2;

  const summaryCards: Array<{
    label: string;
    sub: string;
    value: number;
    accent: string;
    onClick: () => void;
  }> = [
    {
      label: 'Keyword Pending',
      sub: 'Menunggu riset',
      value: q.pending_keywords,
      accent: 'text-slate-900',
      onClick: () => onJumpToTab('keywords'),
    },
    {
      label: 'Rendering',
      sub: 'Sedang diproduksi',
      value: q.rendering,
      accent: 'text-sky-700',
      onClick: () => onJumpToTab('queue', 'RENDERING'),
    },
    {
      label: 'Menunggu QC',
      sub: 'Siap direview',
      value: q.pending_qc,
      accent: 'text-amber-700',
      onClick: () => onJumpToTab('qc'),
    },
    {
      label: 'Approved',
      sub: 'Siap upload HP',
      value: q.approved,
      accent: 'text-emerald-700',
      onClick: () => onJumpToTab('queue', 'APPROVED'),
    },
    {
      label: 'Riset Kurang',
      sub: 'Cek foto/link',
      value: q.research_incomplete,
      accent: 'text-orange-700',
      onClick: () => onJumpToTab('queue', 'RESEARCH_INCOMPLETE'),
    },
    {
      label: 'Render Gagal',
      sub: 'Bisa kirim ulang',
      value: q.render_failed,
      accent: 'text-rose-700',
      onClick: () => onJumpToTab('queue', 'RENDER_FAILED'),
    },
  ];

  const stepper = ['Riset / Foto Asli', 'Gemini Pro (Skrip)', 'Flow 10–15s (Bisu)', 'Meja QC'];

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
                title={
                  sseConnected
                    ? 'Status diperbarui otomatis real-time (SSE).'
                    : 'Mode polling tiap 15 detik.'
                }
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
            <p className="text-xs text-slate-600">
              {WORKER_STATUS_HELP[status] ?? 'Memantau status worker...'}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
              <span>Heartbeat terakhir: {formatShortTime(worker?.last_seen_at)}</span>
              {neededJobs > 0 && (
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <span>
                    Antrean aktif butuh <strong>~{neededJobs} job</strong> (1 video = 2 job:
                    Gemini + Flow)
                  </span>
                  {neededJobs > maxJobs && (
                    <button
                      type="button"
                      onClick={() => setMaxJobsText(String(neededJobs))}
                      className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900 hover:bg-amber-200"
                    >
                      Set {neededJobs}
                    </button>
                  )}
                </span>
              )}
              {worker?.current_job_id != null && (
                <span className="font-semibold text-sky-700">
                  Job aktif: #{worker.current_job_id}
                </span>
              )}
              {worker?.desired_action && (
                <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                  <Spinner className="h-3 w-3" />
                  Perintah antre: {worker.desired_action}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              title="Jumlah job maksimal per klik. Untuk 1 produk Shopee = 2 job (Gemini + Flow)."
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
            >
              <span className="whitespace-nowrap">Max job</span>
              <input
                type="text"
                inputMode="numeric"
                value={maxJobsText}
                onFocus={() => setEditingMaxJobs(true)}
                onBlur={() => {
                  setEditingMaxJobs(false);
                  setMaxJobsText(String(maxJobs));
                }}
                onChange={(e) => setMaxJobsText(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-center text-xs font-semibold text-slate-900 outline-none focus:border-slate-900"
              />
            </label>

            {isPausedAuth || isPausedError ? (
              <button
                type="button"
                disabled={busyAction !== null}
                title="Lanjutkan kembali antrean setelah kendala login/error dibereskan."
                onClick={() => onControl('RESUME', maxJobs)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {busyAction === 'RESUME' ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <RotateCw className="h-3.5 w-3.5" />
                )}
                {busyAction === 'RESUME' ? 'Mengirim...' : 'Sudah Beres, Lanjutkan'}
              </button>
            ) : (
              <button
                type="button"
                disabled={busyAction !== null}
                title="Perintahkan worker laptop mengambil hingga Max job dari antrean STB."
                onClick={() => onControl('START_BATCH', maxJobs)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {busyAction === 'START_BATCH' || isRunning ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {busyAction === 'START_BATCH'
                  ? 'Mengirim...'
                  : isRunning
                    ? 'Sedang Berjalan...'
                    : 'Jalankan Worker Browser'}
              </button>
            )}

            <button
              type="button"
              disabled={busyAction !== null || (!isRunning && !isStopping)}
              title="Berhenti dengan rapi setelah job saat ini selesai."
              onClick={() => onControl('STOP_GRACEFUL', maxJobs)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {busyAction === 'STOP_GRACEFUL' ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Square className="h-3.5 w-3.5" />
              )}
              Hentikan Setelah Job Ini
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              title="Paksa hentikan worker segera (hati-hati bila kredit Flow sedang berjalan)."
              onClick={() => onControl('STOP_NOW', maxJobs)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              {busyAction === 'STOP_NOW' ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <OctagonX className="h-3.5 w-3.5" />
              )}
              Stop Paksa
            </button>
          </div>
        </div>

        {/* Live Progress Panel when worker is active */}
        {isBusyPipeline && (
          <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5">
            <div className="flex items-start gap-2.5">
              <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <div className="text-xs font-semibold text-sky-950">{activeStage}</div>
                  <p className="mt-0.5 text-[11px] text-sky-800">
                    Perkiraan waktu: Gemini Pro ±1–2 menit, Google Flow 10–15s ±2–4 menit.
                    Biarkan jendela <code>start-worker.bat</code> tetap terbuka di laptop.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {stepper.map((label, idx) => {
                    const done = idx < activeStageIdx;
                    const current = idx === activeStageIdx;
                    return (
                      <div
                        key={label}
                        className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                          done
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : current
                              ? 'border-sky-300 bg-white text-sky-900 shadow-xs'
                              : 'border-sky-100 bg-sky-50/50 text-sky-500'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                        ) : current ? (
                          <Spinner className="h-3 w-3 shrink-0 text-sky-700" />
                        ) : (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-sky-200" />
                        )}
                        <span className="truncate">{label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {(isPausedAuth || isPausedError || worker?.last_error_msg) && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="space-y-0.5">
              <div>
                <span className="font-semibold">
                  {worker?.last_error_code ? `[${worker.last_error_code}] ` : ''}
                </span>
                {worker?.last_error_msg ??
                  (isPausedAuth
                    ? 'Worker menunggu login / 2FA / CAPTCHA di laptop.'
                    : 'Worker berhenti karena error.')}
              </div>
              <div className="inline-flex items-center gap-1 text-[11px] text-amber-800">
                <Info className="h-3 w-3 shrink-0" />
                <span>
                  Butuh panduan memperbaiki error ini? Buka tab{' '}
                  <button
                    type="button"
                    onClick={() => onJumpToTab('tutorial')}
                    className="font-semibold underline hover:text-amber-950"
                  >
                    Panduan
                  </button>
                  .
                </span>
              </div>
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
            className="rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-xs transition hover:border-slate-300 hover:bg-slate-50"
          >
            <div className="text-[11px] font-medium text-slate-600">{c.label}</div>
            <div className={`mt-1 text-2xl font-bold tabular-nums ${c.accent}`}>
              {c.value}
            </div>
            <div className="mt-0.5 text-[10px] text-slate-400">{c.sub}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
