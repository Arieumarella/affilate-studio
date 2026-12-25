import { StudioApiClient, type ClaimedJob, type WorkerStatusState } from './api';
import { loadConfig, type WorkerMode } from './config';
import { acquireWorkerLock } from './lock';
import { cleanupOldRawVideos } from './media';
import { MockAdapter } from './adapters/mock';
import { GeminiWebApiAdapter } from './adapters/gemini_web';
import { GoogleFlowCliAdapter } from './adapters/google_flow';
import { AuthRequiredError, type WorkerAdapter } from './adapters/types';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createAdapter(mode: WorkerMode): WorkerAdapter {
  if (mode === 'live') {
    throw new Error(
      'WORKER_MODE=live belum aktif — adapter riset TikTok/Shopee Playwright masih menunggu selector F12 (Milestone 4b). Gunakan WORKER_MODE=pro (Gemini Web Pro + gflow-cli) atau WORKER_MODE=hybrid (gflow-cli saja) sekarang.',
    );
  }
  if (mode === 'pro') {
    const mock = new MockAdapter();
    const gemini = new GeminiWebApiAdapter();
    const gflow = new GoogleFlowCliAdapter();
    return {
      name: 'pro (mock riset + gemini-webapi + gflow-cli)',
      handleResearch: (job, ctx) => mock.handleResearch(job, ctx),
      handleGeminiPrompt: (job, ctx) => gemini.handleGeminiPrompt(job, ctx),
      handleFlowRender: (job, ctx) => gflow.handleFlowRender(job, ctx),
    };
  }
  if (mode === 'hybrid') {
    const mock = new MockAdapter();
    const gflow = new GoogleFlowCliAdapter();
    return {
      name: 'hybrid (mock riset/gemini + gflow-cli)',
      handleResearch: (job, ctx) => mock.handleResearch(job, ctx),
      handleGeminiPrompt: (job, ctx) => mock.handleGeminiPrompt(job, ctx),
      handleFlowRender: (job, ctx) => gflow.handleFlowRender(job, ctx),
    };
  }
  return new MockAdapter();
}

async function runDaemon(): Promise<void> {
  const cfg = loadConfig();
  const lock = acquireWorkerLock(cfg.lockFile);
  const api = new StudioApiClient(cfg);
  const adapter = createAdapter(cfg.workerMode);

  const cleaned = cleanupOldRawVideos(cfg.rawVideosDir, cfg.rawVideoRetentionDays);
  if (cleaned > 0) {
    console.log(`[cleanup] Menghapus ${cleaned} arsip media lama (> ${cfg.rawVideoRetentionDays} hari).`);
  }

  const state: {
    status: WorkerStatusState;
    currentJobId: number | null;
    lastErrorCode: string | null;
    lastErrorMsg: string | null;
    batchTotal: number;
    batchRemaining: number;
    stopGraceful: boolean;
    stopNow: boolean;
    shuttingDown: boolean;
  } = {
    status: 'IDLE_STANDBY',
    currentJobId: null,
    lastErrorCode: null,
    lastErrorMsg: null,
    batchTotal: 0,
    batchRemaining: 0,
    stopGraceful: false,
    stopNow: false,
    shuttingDown: false,
  };

  const cleanup = () => {
    state.shuttingDown = true;
    state.stopNow = true;
    lock.release();
  };
  process.on('SIGINT', () => {
    console.log('\n[worker] Menerima SIGINT, keluar rapi...');
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('exit', () => lock.release());

  console.log(
    `[worker] Aktif | id=${cfg.workerId} | mode=${adapter.name} | api=${cfg.studioApiUrl} | heartbeat=${cfg.heartbeatIntervalMs}ms`,
  );

  // Send immediate heartbeat so dashboard flips OFFLINE -> IDLE_STANDBY quickly.
  const applyAction = (
    action: 'START_BATCH' | 'RESUME' | 'STOP_GRACEFUL' | 'STOP_NOW' | null,
    maxJobsPerRun: number,
  ) => {
    if (!action) return;
    console.log(`[worker] Menerima perintah: ${action} (max_jobs=${maxJobsPerRun})`);
    switch (action) {
      case 'START_BATCH':
        state.stopGraceful = false;
        state.stopNow = false;
        state.lastErrorCode = null;
        state.lastErrorMsg = null;
        state.batchTotal = Math.min(30, Math.max(1, maxJobsPerRun || 6));
        state.batchRemaining = state.batchTotal;
        state.status = 'STARTING';
        break;
      case 'RESUME':
        // Keep browser window alive across PAUSED_AUTH -> RUNNING.
        if (state.status === 'PAUSED_AUTH' || state.status === 'PAUSED_ERROR') {
          state.lastErrorCode = null;
          state.lastErrorMsg = null;
          state.stopGraceful = false;
          state.stopNow = false;
          if (state.batchRemaining <= 0) {
            state.batchTotal = Math.min(30, Math.max(1, maxJobsPerRun || 6));
            state.batchRemaining = state.batchTotal;
          }
          state.status = 'RUNNING';
        }
        break;
      case 'STOP_GRACEFUL':
        if (state.status === 'RUNNING' || state.status === 'STARTING') {
          state.stopGraceful = true;
          state.status = 'STOPPING';
        }
        break;
      case 'STOP_NOW':
        state.stopNow = true;
        state.stopGraceful = false;
        state.batchRemaining = 0;
        state.status = 'IDLE_STANDBY';
        break;
    }
  };

  let hbOfflineStreak = 0;
  while (!state.shuttingDown) {
    try {
      const hb = await api.heartbeat({
        status: state.status,
        current_job_id: state.currentJobId,
        last_error_code: state.lastErrorCode,
        last_error_msg: state.lastErrorMsg,
      });
      if (hbOfflineStreak > 0) {
        console.log(
          `[worker] Koneksi ke STB pulih kembali (setelah ${hbOfflineStreak}x gangguan).`,
        );
        hbOfflineStreak = 0;
      }
      applyAction(hb.desired_action, hb.max_jobs_per_run);
    } catch (err) {
      hbOfflineStreak += 1;
      if (hbOfflineStreak <= 3 || hbOfflineStreak % 5 === 0) {
        console.error(
          `[worker] Heartbeat error (${hbOfflineStreak}x):`,
          err instanceof Error ? err.message : err,
        );
      }
      await sleep(cfg.heartbeatIntervalMs);
      continue;
    }

    if (state.status === 'STARTING' || state.status === 'RUNNING') {
      if (state.stopNow || state.batchRemaining <= 0) {
        if (state.stopNow) {
          console.log('[worker] Dihentikan oleh perintah STOP_NOW. Kembali ke IDLE_STANDBY.');
        } else if (state.batchTotal > 0) {
          console.log(
            `[worker] Batas batch (${state.batchTotal}/${state.batchTotal} job) tercapai — kembali ke IDLE_STANDBY. Klik "Jalankan Worker Browser" lagi bila masih ada antrean.`,
          );
        }
        state.status = 'IDLE_STANDBY';
        state.batchTotal = 0;
        state.batchRemaining = 0;
        state.stopGraceful = false;
        state.stopNow = false;
        await sleep(cfg.heartbeatIntervalMs);
        continue;
      }

      state.status = 'RUNNING';
      let job: ClaimedJob | null = null;
      try {
        job = await api.claimJob();
      } catch (err) {
        state.lastErrorCode = 'CLAIM_ERROR';
        state.lastErrorMsg = err instanceof Error ? err.message : String(err);
        state.status = 'PAUSED_ERROR';
        console.error('[worker] Claim error:', state.lastErrorMsg);
        await sleep(cfg.heartbeatIntervalMs);
        continue;
      }

      if (!job) {
        // Queue empty -> return to standby so worker stays polite.
        console.log('[worker] Antrean job kosong, kembali ke IDLE_STANDBY.');
        state.status = 'IDLE_STANDBY';
        state.batchRemaining = 0;
        await sleep(cfg.heartbeatIntervalMs);
        continue;
      }

      state.currentJobId = job.id;
      console.log(`[worker] Mengerjakan job #${job.id} (${job.job_type})`);

      // Keep sending heartbeats while long-running jobs (e.g. gflow render) execute,
      // so the dashboard stays RUNNING/Live and STOP_NOW/STOP_GRACEFUL arrive immediately.
      let hbInFlight = false;
      const hbTimer = setInterval(() => {
        if (hbInFlight || state.shuttingDown) return;
        hbInFlight = true;
        api
          .heartbeat({
            status: state.status,
            current_job_id: state.currentJobId,
            last_error_code: state.lastErrorCode,
            last_error_msg: state.lastErrorMsg,
          })
          .then((hb) => applyAction(hb.desired_action, hb.max_jobs_per_run))
          .catch(() => undefined)
          .finally(() => {
            hbInFlight = false;
          });
      }, cfg.heartbeatIntervalMs);

      try {
        const ctx = {
          config: cfg,
          api,
          shouldStopNow: () => state.stopNow || state.shuttingDown,
        };

        let completionPayload: Record<string, unknown>;
        switch (job.job_type) {
          case 'research':
            completionPayload = await adapter.handleResearch(job, ctx);
            break;
          case 'gemini_prompt':
            completionPayload = await adapter.handleGeminiPrompt(job, ctx);
            break;
          case 'flow_render':
            completionPayload = await adapter.handleFlowRender(job, ctx);
            break;
          default:
            throw new Error(`job_type tidak didukung worker: ${job.job_type}`);
        }

        const result = await api.completeJob(completionPayload);
        state.batchRemaining = Math.max(0, state.batchRemaining - 1);
        const doneInBatch = Math.max(1, state.batchTotal - state.batchRemaining);
        console.log(
          `[worker] Job #${job.id} selesai (${doneInBatch}/${state.batchTotal}):`,
          JSON.stringify(result),
        );
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          // CRITICAL: Do NOT close browser window so user can complete login/2FA/CAPTCHA.
          state.lastErrorCode = err.code;
          state.lastErrorMsg = err.message;
          state.status = 'PAUSED_AUTH';
          console.warn(`[worker] PAUSED_AUTH pada job #${job.id}: ${err.message}`);
          await api
            .completeJob({
              job_id: job.id,
              success: false,
              error_code: err.code,
              error_message: err.message,
            })
            .catch(() => undefined);
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          state.lastErrorCode = 'JOB_ERROR';
          state.lastErrorMsg = msg;
          state.status = 'PAUSED_ERROR';
          console.error(`[worker] Error pada job #${job.id}: ${msg}`);
          await api
            .completeJob({
              job_id: job.id,
              success: false,
              error_code: 'JOB_ERROR',
              error_message: msg,
            })
            .catch(() => undefined);
        }
      } finally {
        clearInterval(hbTimer);
        state.currentJobId = null;
      }

      if (
        state.stopGraceful ||
        state.stopNow ||
        (state.status === 'RUNNING' && state.batchRemaining <= 0)
      ) {
        if (state.stopNow) {
          console.log('[worker] Dihentikan oleh perintah STOP_NOW. Kembali ke IDLE_STANDBY.');
        } else if (state.stopGraceful) {
          console.log('[worker] Berhenti rapi (STOP_GRACEFUL). Kembali ke IDLE_STANDBY.');
        } else if (state.batchTotal > 0) {
          console.log(
            `[worker] Batas batch (${state.batchTotal}/${state.batchTotal} job) tercapai — kembali ke IDLE_STANDBY.`,
          );
        }
        state.stopGraceful = false;
        state.stopNow = false;
        state.batchTotal = 0;
        state.batchRemaining = 0;
        state.status = 'IDLE_STANDBY';
      }
      continue;
    }

    await sleep(cfg.heartbeatIntervalMs);
  }
}

runDaemon().catch((err) => {
  console.error('[worker] Fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
