import { useEffect, useState } from 'react';
import { fetchMediaBlob } from '../api';

export function useMediaUrl(
  token: string,
  itemId: number | null,
  kind: 'video' | 'ref' | 'thumb',
  enabled: boolean,
): { url: string | null; loading: boolean; error: string | null } {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !token || itemId === null) {
      setUrl(null);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let objectUrl: string | null = null;
    setLoading(true);
    setError(null);

    fetchMediaBlob(token, itemId, kind, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setUrl(null);
        setError(err instanceof Error ? err.message : 'Gagal memuat media');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [token, itemId, kind, enabled]);

  return { url, loading, error };
}
