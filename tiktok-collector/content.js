(() => {
  const MSG_SOURCE = 'as-tiktok-collector';
  const STORAGE_KEY = 'as_tiktok_captures_v1';
  const MAX_ENTRIES = 60;
  const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

  let writeQueue = Promise.resolve();

  function keyOf(payload) {
    try {
      const u = new URL(payload.url);
      return `${payload.method}:${u.hostname}${u.pathname}?${u.searchParams.toString()}:${payload.size}`;
    } catch {
      return `${payload.method}:${payload.url}:${payload.size}`;
    }
  }

  function saveEntry(payload) {
    writeQueue = writeQueue
      .then(async () => {
        const res = await chrome.storage.local.get(STORAGE_KEY);
        const list = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
        const key = keyOf(payload);
        const filtered = list.filter((item) => item.__key !== key);
        filtered.push({ ...payload, __key: key });

        while (filtered.length > MAX_ENTRIES) {
          filtered.shift();
        }
        let approxBytes = JSON.stringify(filtered).length;
        while (approxBytes > MAX_TOTAL_BYTES && filtered.length > 1) {
          filtered.shift();
          approxBytes = JSON.stringify(filtered).length;
        }
        await chrome.storage.local.set({ [STORAGE_KEY]: filtered });
      })
      .catch(() => {});
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (!event.data || event.data.source !== MSG_SOURCE || !event.data.payload) return;
    saveEntry(event.data.payload);
  });
})();
