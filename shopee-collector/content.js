(() => {
  const MSG_SOURCE = 'as-shopee-collector';
  const STORAGE_KEY = 'as_shopee_captures_v1';
  const STATUS_KEY = 'as_shopee_last_hook';
  const MAX_ENTRIES = 80;
  const MAX_TOTAL_BYTES = 7 * 1024 * 1024;

  chrome.storage.local.set({ [STATUS_KEY]: new Date().toISOString() }).catch(() => {});

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  function endpointKey(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return `${u.host}${u.pathname}`;
    } catch {
      return rawUrl.split('?')[0];
    }
  }

  let writeQueue = Promise.resolve();

  function saveCapture(payload) {
    writeQueue = writeQueue
      .then(async () => {
        const serializedBody = JSON.stringify(payload.body);
        const fingerprint = `${endpointKey(payload.url)}:${hashString(serializedBody)}`;
        const stored = await chrome.storage.local.get(STORAGE_KEY);
        const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];

        if (entries.some((e) => e.fingerprint === fingerprint)) {
          return;
        }

        const entry = {
          fingerprint,
          endpoint: endpointKey(payload.url),
          url: payload.url,
          method: payload.method,
          status: payload.status,
          captured_at: payload.captured_at,
          size_bytes: serializedBody.length,
          body: payload.body,
        };

        const next = [...entries, entry].slice(-MAX_ENTRIES);
        let total = next.reduce((acc, e) => acc + (e.size_bytes || 0), 0);
        while (total > MAX_TOTAL_BYTES && next.length > 1) {
          const dropped = next.shift();
          total -= dropped?.size_bytes || 0;
        }

        await chrome.storage.local.set({ [STORAGE_KEY]: next });
      })
      .catch(() => {});
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const msg = ev.data;
    if (!msg || msg.source !== MSG_SOURCE || !msg.payload) return;
    saveCapture(msg.payload);
  });
})();
