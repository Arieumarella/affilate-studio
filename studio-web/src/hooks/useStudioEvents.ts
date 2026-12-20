import { useEffect, useRef, useState } from 'react';
import type { StudioEvent } from '../types';

/**
 * Connects to /api/events using fetch() ReadableStream so the Bearer token
 * stays strictly in the Authorization header (never leaked into query strings).
 */
export function useStudioEvents(
  token: string,
  onEvent: (event: StudioEvent) => void,
  onUnauthorized?: () => void,
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  const onUnauthRef = useRef(onUnauthorized);
  onEventRef.current = onEvent;
  onUnauthRef.current = onUnauthorized;

  useEffect(() => {
    if (!token) {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let controller: AbortController | null = null;
    let retryTimer: number | null = null;

    const connect = async () => {
      if (cancelled) return;
      controller = new AbortController();

      try {
        const resp = await fetch('/api/events', {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
        });

        if (resp.status === 401 || resp.status === 403) {
          setConnected(false);
          onUnauthRef.current?.();
          return;
        }
        if (!resp.ok || !resp.body) {
          throw new Error(`SSE HTTP ${resp.status}`);
        }

        setConnected(true);
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const lines = block.split(/\r?\n/);
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
            if (dataLines.length === 0) continue;
            const raw = dataLines.join('\n');
            try {
              const parsed = JSON.parse(raw) as StudioEvent;
              if (parsed && typeof parsed.type === 'string') {
                onEventRef.current(parsed);
              }
            } catch {
              // ignore non-JSON keepalive
            }
          }
        }
      } catch {
        // retry silently unless cancelled
      } finally {
        setConnected(false);
        if (!cancelled) {
          retryTimer = window.setTimeout(connect, 4000);
        }
      }
    };

    connect();

    return () => {
      cancelled = true;
      controller?.abort();
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [token]);

  return { connected };
}
