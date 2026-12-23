(() => {
  if (window.__asShopeeHooked) return;
  window.__asShopeeHooked = true;

  const MSG_SOURCE = 'as-shopee-collector';
  const MAX_BODY_CHARS = 1500000;
  const TARGET_PATHS = [
    '/api/v3/offer/product/list',
    '/api/v3/offer/product',
  ];

  function matchTarget(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''), location.href);
      if (!parsed.hostname.toLowerCase().includes('affiliate.shopee.co.id')) return null;
      const hit = TARGET_PATHS.find((p) => parsed.pathname === p);
      if (!hit) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function emit(rawUrl, method, status, rawText) {
    const url = matchTarget(rawUrl);
    if (!url || !rawText || rawText.length > MAX_BODY_CHARS) return;
    const trimmed = rawText.trimStart();
    if (!trimmed.startsWith('{')) return;
    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      return;
    }
    window.postMessage(
      {
        source: MSG_SOURCE,
        payload: {
          url,
          method: String(method || 'GET').toUpperCase(),
          status: Number(status) || 0,
          captured_at: new Date().toISOString(),
          body,
        },
      },
      location.origin,
    );
  }

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const input = args[0];
    const init = args[1] || {};
    const url = typeof input === 'string' ? input : input?.url || '';
    const method = init.method || (typeof input !== 'string' ? input?.method : 'GET') || 'GET';

    const promise = origFetch.apply(this, args);
    if (matchTarget(url)) {
      promise
        .then((resp) => {
          resp
            .clone()
            .text()
            .then((text) => emit(resp.url || url, method, resp.status, text))
            .catch(() => {});
        })
        .catch(() => {});
    }
    return promise;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__asMeta = { method, url: String(url || '') };
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const meta = this.__asMeta;
    if (meta && matchTarget(meta.url)) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === 'json' && this.response != null) {
            emit(this.responseURL || meta.url, meta.method, this.status, JSON.stringify(this.response));
            return;
          }
          if (this.responseType && this.responseType !== 'text') return;
          emit(this.responseURL || meta.url, meta.method, this.status, this.responseText);
        } catch {
          // read-only observer must never disrupt page logic
        }
      });
    }
    return origSend.apply(this, args);
  };
})();
