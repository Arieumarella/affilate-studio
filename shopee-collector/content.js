(() => {
  const MSG_SOURCE = 'as-shopee-collector';
  const PRODUCTS_KEY = 'as_shopee_products_v2';
  const STATUS_KEY = 'as_shopee_last_hook';
  const MAX_PRODUCTS = 500;
  const AUTO_SYNC_DEBOUNCE_MS = 2500;
  const parser = globalThis.ShopeeCollectorParser;

  chrome.storage.local.set({ [STATUS_KEY]: new Date().toISOString() }).catch(() => {});

  let writeQueue = Promise.resolve();
  const pendingKeywords = new Map();

  function scheduleAutoSync(keyword) {
    if (!keyword) return;
    const prev = pendingKeywords.get(keyword);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      pendingKeywords.delete(keyword);
      chrome.runtime
        .sendMessage({ type: 'sync_keyword', keyword, manual: false })
        .catch(() => {});
    }, AUTO_SYNC_DEBOUNCE_MS);
    pendingKeywords.set(keyword, timer);
  }

  function ingestPayload(payload) {
    if (!parser) return;
    const records = parser.parseShopeePayload(payload);
    if (records.length === 0) return;

    writeQueue = writeQueue
      .then(async () => {
        const stored = await chrome.storage.local.get(PRODUCTS_KEY);
        const map =
          stored[PRODUCTS_KEY] && typeof stored[PRODUCTS_KEY] === 'object'
            ? stored[PRODUCTS_KEY]
            : {};

        const touchedKeywords = new Set();
        for (const rec of records) {
          map[rec.item_id] = parser.mergeProduct(map[rec.item_id], rec);
          if (rec.source_keyword) touchedKeywords.add(rec.source_keyword);
        }

        const keys = Object.keys(map);
        if (keys.length > MAX_PRODUCTS) {
          keys
            .sort((a, b) => (map[a].captured_at || '').localeCompare(map[b].captured_at || ''))
            .slice(0, keys.length - MAX_PRODUCTS)
            .forEach((k) => delete map[k]);
        }

        await chrome.storage.local.set({ [PRODUCTS_KEY]: map });
        for (const kw of touchedKeywords) {
          scheduleAutoSync(kw);
        }
      })
      .catch(() => {});
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const msg = ev.data;
    if (!msg || msg.source !== MSG_SOURCE || !msg.payload) return;
    ingestPayload(msg.payload);
  });
})();
