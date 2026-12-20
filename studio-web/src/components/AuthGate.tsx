import { useState, type FormEvent } from 'react';
import { Lock, ArrowRight } from 'lucide-react';
import { getWorkerStatus, ApiError } from '../api';

export function AuthGate({
  initialError,
  onAuthenticated,
}: {
  initialError?: string | null;
  onAuthenticated: (token: string) => void;
}) {
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = token.trim();
    if (!cleaned) {
      setError('Masukkan ADMIN_TOKEN terlebih dahulu.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await getWorkerStatus(cleaned);
      onAuthenticated(cleaned);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError('ADMIN_TOKEN tidak valid.');
      } else {
        setError(
          err instanceof Error ? err.message : 'Gagal terhubung ke server studio-api.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Affiliate Studio</h1>
            <p className="text-xs text-slate-500">Autentikasi Panel Internal</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-token"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              Admin Bearer Token
            </label>
            <input
              id="admin-token"
              type="password"
              autoFocus
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Masukkan ADMIN_TOKEN..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
            />
            <p className="mt-1.5 text-[11px] text-slate-500">
              Token disimpan hanya di sesi browser ini (<code>sessionStorage</code>) dan
              dikirim lewat header <code>Authorization: Bearer</code>.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {loading ? 'Memverifikasi...' : 'Masuk Dashboard'}
            {!loading && <ArrowRight className="h-4 w-4" />}
          </button>
        </form>
      </div>
    </div>
  );
}
