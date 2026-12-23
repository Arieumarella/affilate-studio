(() => {
  const MSG_SOURCE = 'as-shopee-collector';
  const PRODUCTS_KEY = 'as_shopee_products_v2';
  const STATUS_KEY = 'as_shopee_last_hook';
  const MAX_PRODUCTS = 500;
  const parser = globalThis.ShopeeCollectorParser;

  chrome.storage.local.set({ [STATUS_KEY]: new Date().toISOString() }).catch(() => {});

  let writeQueue = Promise.resolve();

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

        for (const rec of records) {
          map[rec.item_id] = parser.mergeProduct(map[rec.item_id], rec);
        }

        // Trim oldest entries only if exceeding MAX_PRODUCTS.
        const keys = Object.keys(map);
        if (keys.length > MAX_PRODUCTS) {
          keys
            .sort((a, b) => (map[a].captured_at || '').localeCompare(map[b].captured_at || ''))
            .slice(0, keys.length - MAX_PRODUCTS)
            .forEach((k) => delete map[k]);
        }

        await chrome.storage.local.set({ [PRODUCTS_KEY]: map });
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
