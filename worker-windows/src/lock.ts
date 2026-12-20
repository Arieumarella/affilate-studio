import fs from 'node:fs';
import path from 'node:path';

export interface LockHandle {
  lockPath: string;
  release: () => void;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prevents two worker processes from sharing the same persistent Chromium profile.
 * Recovers automatically from stale lock files whose PID is no longer alive.
 */
export function acquireWorkerLock(lockPath: string): LockHandle {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const tryCreate = (): boolean => {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }),
        'utf8',
      );
      fs.closeSync(fd);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      return false;
    }
  };

  if (!tryCreate()) {
    try {
      const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number };
      if (existing.pid && !isPidAlive(existing.pid)) {
        fs.unlinkSync(lockPath);
        if (!tryCreate()) {
          throw new Error(`worker.lock sedang dipakai proses lain: ${lockPath}`);
        }
      } else {
        throw new Error(
          `Worker lain sudah berjalan (PID ${existing.pid ?? 'unknown'}, lock: ${lockPath}). Tutup instance lama terlebih dahulu.`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Worker lain')) throw err;
      throw new Error(`Gagal memperoleh worker.lock di ${lockPath}: ${String(err)}`);
    }
  }

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      if (fs.existsSync(lockPath)) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // ignore cleanup errors on shutdown
    }
  };

  return { lockPath, release };
}
