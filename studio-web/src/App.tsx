import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Clapperboard,
  Clock,
  LayoutDashboard,
  ListChecks,
  LogOut,
  RefreshCw,
  Search,
  Settings,
  TrendingUp,
} from 'lucide-react';
import {
  ApiError,
  controlWorker,
  createKeyword,
  createPerformance,
  deleteCandidate,
  deletePerformance,
  enqueueCandidates,
  getAutoPickSettings,
  getStoredToken,
  getWorkerStatus,
  importPerformanceCsv,
  itemAction,
  listCandidates,
  listItems,
  listKeywords,
  listPerformance,
  patchItem,
  setStoredToken,
  updateAutoPickSettings,
} from './api';
import type {
  AutoPickConfig,
  CandidatePoolItem,
  ContentItem,
  KeywordRow,
  PerformanceListResponse,
  PerformancePlatform,
  WorkerAction,
  WorkerStatus,
} from './types';
import { useStudioEvents } from './hooks/useStudioEvents';
import { AuthGate } from './components/AuthGate';
import { Card, Spinner, StatusBadge, formatShortTime } from './components/Badge';
import { OverviewBar } from './components/OverviewBar';
import { QcDeskView } from './components/QcDeskView';
import { KeywordsView } from './components/KeywordsView';
import { QueueView } from './components/QueueView';
import { PerformanceView } from './components/PerformanceView';
import { SettingsView } from './components/SettingsView';
import { TutorialView, type TutorialTargetTab } from './components/TutorialView';

type TabKey = TutorialTargetTab;

export default function App() {
  const [token, setToken] = useState<string>(() => getStoredToken());
  const [authError, setAuthError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('overview');
  const [queueFilter, setQueueFilter] = useState('APPROVED');

  const [worker, setWorker] = useState<WorkerStatus | null>(null);
  const [keywords, setKeywords] = useState<KeywordRow[]>([]);
  const [candidates, setCandidates] = useState<CandidatePoolItem[]>([]);
  const [candidateKeywords, setCandidateKeywords] = useState<string[]>([]);
  const [items, setItems] = useState<ContentItem[]>([]);
  const [performance, setPerformance] = useState<PerformanceListResponse | null>(null);
  const [autoPick, setAutoPick] = useState<AutoPickConfig | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, kind === 'err' ? 6500 : 4000);
  }, []);

  const handleUnauthorized = useCallback(() => {
    setStoredToken('');
    setToken('');
    setAuthError('Sesi token berakhir atau tidak valid.');
  }, []);

  const refreshAll = useCallback(async (manual = false) => {
    if (!token) return;
    if (manual) setRefreshing(true);
    try {
      const [w, kws, candRes, allItems, perf, cfg] = await Promise.all([
        getWorkerStatus(token),
        listKeywords(token),
        listCandidates(token),
        listItems(token),
        listPerformance(token),
        getAutoPickSettings(token),
      ]);
      setWorker(w);
      setKeywords(kws);
      setCandidates(candRes.candidates);
      setCandidateKeywords(candRes.keywords);
      setItems(allItems);
      setPerformance(perf);
      setAutoPick(cfg);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleUnauthorized();
      } else {
        notify(err instanceof Error ? err.message : 'Gagal memuat data', 'err');
      }
    } finally {
      setInitialLoading(false);
      if (manual) setRefreshing(false);
    }
  }, [token, handleUnauthorized, notify]);

  useEffect(() => {
    if (!token) return;
    refreshAll();
    const timer = window.setInterval(refreshAll, 15000);
    return () => window.clearInterval(timer);
  }, [token, refreshAll]);

  const { connected: sseConnected } = useStudioEvents(
    token,
    () => {
      refreshAll();
    },
    handleUnauthorized,
  );

  if (!token) {
    return (
      <AuthGate
        initialError={authError}
        onAuthenticated={(newToken) => {
          setStoredToken(newToken);
          setAuthError(null);
          setToken(newToken);
        }}
      />
    );
  }

  const pendingQcItems = items.filter((i) => i.status.toUpperCase() === 'PENDING_QC');

  const handleControl = async (action: WorkerAction, maxJobs: number) => {
    setBusyAction(action);
    try {
      await controlWorker(token, action, maxJobs);
      notify(`Perintah ${action} dikirim ke worker.`);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim perintah', 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddKeyword = async (payload: {
    keyword: string;
    niche?: string;
    platform_target: 'tiktok' | 'shopee' | 'both';
  }) => {
    try {
      await createKeyword(token, payload);
      notify(`Kata kunci "${payload.keyword}" ditambahkan.`);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah kata kunci', 'err');
      throw err;
    }
  };

  const handleSaveSettings = async (cfg: AutoPickConfig) => {
    try {
      const updated = await updateAutoPickSettings(token, cfg);
      setAutoPick(updated);
      notify('Konfigurasi Auto-Pick tersimpan.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan', 'err');
      throw err;
    }
  };

  const handleSaveItemEdits = async (
    itemId: number,
    payload: {
      caption_tiktok: string;
      hashtags_tiktok: string;
      caption_shopee: string;
      hashtags_shopee: string;
      review_note: string;
      scenes: Array<{ scene_no: number; beat_summary_id: string; prompt_en: string }>;
    },
  ) => {
    try {
      await patchItem(token, itemId, payload);
      notify(`Perubahan item #${itemId} tersimpan.`);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan perubahan', 'err');
    }
  };

  const handleItemAction = async (
    itemId: number,
    payload:
      | { action: 'approve' }
      | { action: 'regen'; from_scene_no: number; review_note: string }
      | { action: 'reject'; reason: string; cooldown_days: number }
      | { action: 'cancel' }
      | { action: 'retry' },
  ) => {
    try {
      await itemAction(token, itemId, payload);
      if (payload.action === 'regen') {
        notify(
          `Item #${itemId} masuk antrean Regen. Buka Overview lalu klik "Jalankan Worker Browser" untuk mulai render ulang.`,
        );
      } else if (payload.action === 'cancel') {
        notify(`Item #${itemId} dibatalkan dari antrean.`);
      } else if (payload.action === 'retry') {
        const wStatus = (worker?.status ?? 'OFFLINE').toUpperCase();
        if (wStatus === 'IDLE_STANDBY' || wStatus === 'OFFLINE') {
          const maxJobs = Math.min(
            30,
            Math.max(2, (worker?.queues.drafted ?? 0) * 2 + (worker?.queues.rendering ?? 0) + 2),
          );
          await controlWorker(token, 'START_BATCH', maxJobs).catch(() => undefined);
          notify(`Item #${itemId} diantrekan ulang & worker langsung dijalankan.`);
        } else {
          notify(`Item #${itemId} diantrekan ulang.`);
        }
      } else {
        notify(`Aksi ${payload.action.toUpperCase()} untuk item #${itemId} berhasil.`);
      }
      await refreshAll();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        notify('Konflik: item ini sudah diproses sebelumnya. Memuat ulang...', 'err');
        await refreshAll();
      } else {
        notify(err instanceof Error ? err.message : 'Gagal memproses aksi QC', 'err');
      }
    }
  };

  const navItems: Array<{
    key: TabKey;
    label: string;
    shortLabel: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }> = [
    { key: 'overview', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
    {
      key: 'qc',
      label: 'Meja QC',
      shortLabel: 'QC',
      icon: Clapperboard,
      badge: pendingQcItems.length || undefined,
    },
    { key: 'keywords', label: 'Riset', shortLabel: 'Riset', icon: Search },
    { key: 'queue', label: 'Distribusi', shortLabel: 'Antre', icon: ListChecks },
    { key: 'performance', label: 'Performa', shortLabel: 'Stats', icon: TrendingUp },
    { key: 'settings', label: 'Pengaturan', shortLabel: 'Atur', icon: Settings },
    { key: 'tutorial', label: 'Panduan', shortLabel: 'Panduan', icon: BookOpen },
  ];

  const handleJump = (target: TabKey, filter?: string) => {
    setTab(target);
    if (filter) setQueueFilter(filter);
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-20 md:pb-8">
      {/* Top Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
              AS
            </div>
            <div>
              <h1 className="text-sm font-bold leading-tight text-slate-900">
                Affiliate Studio
              </h1>
              <p className="text-[11px] text-slate-500">
                TikTok Shop &amp; Shopee Video Pipeline
              </p>
            </div>
          </div>

          <nav className="hidden items-center gap-1 md:flex">
            {navItems.map((n) => {
              const Icon = n.icon;
              const active = tab === n.key;
              return (
                <button
                  key={n.key}
                  type="button"
                  onClick={() => setTab(n.key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {n.label}
                  {n.badge != null && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        active
                          ? 'bg-amber-400 text-slate-900'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {n.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={refreshing}
              title="Muat ulang data terbaru dari STB"
              onClick={() => refreshAll(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>
            <button
              type="button"
              title="Keluar & hapus token dari sesi"
              onClick={() => {
                setStoredToken('');
                setToken('');
                setAuthError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5">
        {initialLoading && (
          <Card className="flex items-center justify-center gap-2.5 py-12 text-xs text-slate-600">
            <Spinner className="h-4 w-4 text-slate-700" />
            <span>Memuat data Affiliate Studio dari STB...</span>
          </Card>
        )}

        {!initialLoading && (tab === 'overview' || tab === 'qc') && (
          <OverviewBar
            worker={worker}
            items={items}
            sseConnected={sseConnected}
            busyAction={busyAction}
            onControl={handleControl}
            onJumpToTab={handleJump}
          />
        )}

        {!initialLoading && tab === 'overview' && (
          <div className="space-y-4">
            {/* Active / Waiting Queue List (honestly synced with worker status!) */}
            {items.filter((i) => ['DRAFTED', 'RENDERING'].includes(i.status.toUpperCase())).length > 0 && (() => {
              const workerActive = ['RUNNING', 'STARTING', 'STOPPING'].includes(
                (worker?.status ?? 'OFFLINE').toUpperCase(),
              );
              const queuedItems = items.filter((i) =>
                ['DRAFTED', 'RENDERING'].includes(i.status.toUpperCase()),
              );
              return (
                <Card className="p-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {workerActive ? (
                        <Spinner className="h-4 w-4 text-sky-600" />
                      ) : (
                        <Clock className="h-4 w-4 text-amber-600" />
                      )}
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">
                          {workerActive
                            ? `Sedang Diproses Worker (${queuedItems.length})`
                            : `Menunggu Worker Dijalankan (${queuedItems.length})`}
                        </h2>
                        <p className="text-[11px] text-slate-500">
                          {workerActive
                            ? 'Worker sedang aktif memproses antrean di bawah ini.'
                            : 'Worker saat ini diam (IDLE/OFFLINE). Klik "Jalankan Worker Browser" di atas untuk memproses — atau klik Batalkan bila item lama sudah tidak dipakai.'}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {queuedItems.map((it) => (
                      <div
                        key={it.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-slate-900">
                            <span className="mr-1.5 font-mono text-[11px] font-medium text-slate-400">
                              #{it.id}
                            </span>
                            {it.product_title}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {it.status.toUpperCase() === 'DRAFTED'
                              ? 'Antre skrip Gemini Helium PRO (1 klip natural bisu 10–15s)'
                              : 'Antre / render video Google Flow (10–15s bisu tanpa hook)'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={it.status} />
                          <button
                            type="button"
                            onClick={() => handleItemAction(it.id, { action: 'cancel' })}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                          >
                            Batalkan
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              );
            })()}

            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Siap Review di Meja QC ({pendingQcItems.length})
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Video yang selesai dirender menunggu pengecekan sebelum upload.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('qc')}
                    className="shrink-0 text-xs font-medium text-slate-700 hover:text-slate-900"
                  >
                    Buka Meja QC →
                  </button>
                </div>
                {pendingQcItems.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    Belum ada item menunggu QC. Cari produk dari Shopee Collector v0.3.2, pilih di tab Riset, lalu klik Jalankan Worker Browser.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {pendingQcItems.slice(0, 5).map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => setTab('qc')}
                        className="flex w-full items-center justify-between gap-2 py-2.5 text-left hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {it.product_title}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {it.primary_listing?.shop_name ?? 'Toko —'} •{' '}
                            <span className="uppercase">
                              {it.primary_listing?.platform ?? '—'}
                            </span>
                          </div>
                        </div>
                        <StatusBadge status={it.status} />
                      </button>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Kata Kunci Riset Terbaru ({keywords.length})
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Masuk otomatis dari Shopee Auto-Sync atau input manual.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('keywords')}
                    className="shrink-0 text-xs font-medium text-slate-700 hover:text-slate-900"
                  >
                    Lihat Semua →
                  </button>
                </div>
                {keywords.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    Belum ada kata kunci riset.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {keywords.slice(0, 5).map((kw) => (
                      <div
                        key={kw.id}
                        className="flex items-center justify-between gap-2 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {kw.keyword}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {kw.source} • {formatShortTime(kw.created_at)}
                          </div>
                        </div>
                        <StatusBadge status={kw.status} />
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <Card className="flex flex-wrap items-center justify-between gap-3 border-slate-200 bg-slate-100/70 px-4 py-3 text-xs text-slate-700">
              <span>
                Baru pertama kali pakai atau lupa langkah mengatasi error?
              </span>
              <button
                type="button"
                onClick={() => setTab('tutorial')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-semibold text-slate-900 shadow-xs hover:bg-slate-50"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Buka Halaman Panduan
              </button>
            </Card>
          </div>
        )}

        {!initialLoading && tab === 'qc' && (
          <QcDeskView
            token={token}
            items={pendingQcItems}
            onSaveEdits={handleSaveItemEdits}
            onAction={handleItemAction}
          />
        )}

        {!initialLoading && tab === 'keywords' && (
          <KeywordsView
            keywords={keywords}
            candidates={candidates}
            candidateKeywords={candidateKeywords}
            autoPick={autoPick}
            onAddKeyword={handleAddKeyword}
            onEnqueueCandidates={async (selected) => {
              const res = await enqueueCandidates(token, selected);
              let autoStartMessage: string | undefined;

              if (res.created_jobs.length > 0) {
                const wStatus = (worker?.status ?? 'OFFLINE').toUpperCase();
                const existingNeeded =
                  (worker?.queues.drafted ?? 0) * 2 + (worker?.queues.rendering ?? 0);
                const maxJobs = Math.min(
                  30,
                  Math.max(1, existingNeeded + res.created_jobs.length * 2),
                );

                if (wStatus === 'IDLE_STANDBY' || wStatus === 'OFFLINE') {
                  try {
                    await controlWorker(token, 'START_BATCH', maxJobs);
                    autoStartMessage =
                      wStatus === 'IDLE_STANDBY'
                        ? `Worker langsung dijalankan otomatis (Max job = ${maxJobs}). Pantau progres di Overview.`
                        : `Perintah mulai sudah disiapkan (Max job = ${maxJobs}). Nyalakan start-worker.bat di laptop istri supaya langsung jalan.`;
                  } catch (err) {
                    autoStartMessage = `Video sudah masuk antrean, tetapi gagal memicu worker otomatis: ${
                      err instanceof Error ? err.message : 'cek Overview'
                    }.`;
                  }
                } else if (wStatus === 'PAUSED_AUTH' || wStatus === 'PAUSED_ERROR') {
                  autoStartMessage = `Worker sedang dijeda (${wStatus}). Buka Overview untuk menyelesaikan lalu klik Lanjutkan.`;
                } else {
                  autoStartMessage =
                    'Worker sedang aktif berjalan — pantau progres batch di tab Overview.';
                }
              }

              if (res.created_jobs.length > 0 && res.skipped.length === 0) {
                notify(
                  `${res.created_jobs.length} video masuk antrean! ${autoStartMessage ?? ''}`.trim(),
                );
              } else if (res.created_jobs.length > 0) {
                notify(
                  `${res.created_jobs.length} video masuk antrean, ${res.skipped.length} produk dilewati.`,
                  'err',
                );
              } else {
                const reason = res.skipped[0]?.reason ?? 'alasan tidak diketahui';
                notify(`Gagal mengantrekan video: ${reason}`, 'err');
              }
              await refreshAll();
              return { ...res, autoStartMessage };
            }}
            onDeleteCandidate={async (id) => {
              await deleteCandidate(token, id);
              notify('Produk dihapus dari daftar pilih.');
              await refreshAll();
            }}
            onOpenSettings={() => setTab('settings')}
            onOpenOverview={() => setTab('overview')}
          />
        )}

        {!initialLoading && tab === 'queue' && (
          <QueueView
            token={token}
            items={items}
            activeStatus={queueFilter}
            onChangeStatus={setQueueFilter}
            onNotify={(m) => notify(m)}
            onRetryItem={(itemId) => handleItemAction(itemId, { action: 'retry' })}
            onCancelItem={(itemId) => handleItemAction(itemId, { action: 'cancel' })}
          />
        )}

        {!initialLoading && tab === 'performance' && (
          <PerformanceView
            data={performance}
            items={items}
            onCreate={async (payload: {
              content_item_id?: number | null;
              product_title: string;
              platform: PerformancePlatform;
              hook_note?: string;
              views: number;
              clicks: number;
              orders: number;
              commission_idr: number;
              recorded_date?: string;
            }) => {
              await createPerformance(token, payload);
              notify('Log performa tersimpan.');
              await refreshAll();
            }}
            onImportCsv={async (csv: string) => {
              const res = await importPerformanceCsv(token, csv);
              notify(
                `Impor CSV selesai: ${res.inserted} masuk, ${res.skipped} dilewati.`,
                res.inserted > 0 ? 'ok' : 'err',
              );
              await refreshAll();
            }}
            onDelete={async (id: number) => {
              await deletePerformance(token, id);
              notify(`Log #${id} dihapus.`);
              await refreshAll();
            }}
            onNotify={notify}
          />
        )}

        {!initialLoading && tab === 'settings' && (
          <SettingsView config={autoPick} onSave={handleSaveSettings} />
        )}

        {!initialLoading && tab === 'tutorial' && (
          <TutorialView onJumpToTab={handleJump} />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-slate-200 bg-white md:hidden">
        {navItems.map((n) => {
          const Icon = n.icon;
          const active = tab === n.key;
          return (
            <button
              key={n.key}
              type="button"
              onClick={() => setTab(n.key)}
              className={`relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${
                active ? 'text-slate-900' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{n.shortLabel}</span>
              {n.badge != null && (
                <span className="absolute top-1 right-1/4 rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white">
                  {n.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed right-4 bottom-20 z-30 max-w-xs rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg md:bottom-5 ${
            toast.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-900 text-white'
              : 'border-rose-300 bg-rose-700 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
