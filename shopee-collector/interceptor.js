(() => {
  if (window.__asShopeeHooked) return;
  window.__asShopeeHooked = true;

  const MSG_SOURCE = 'as-shopee-collector';
  const MAX_BODY_CHARS = 500000;
  const SKIP_URL_PARTS = [
    '/login',
    '/passport',
    'captcha',
    'verify',
    'dem.shopee.com',
    'ubt.tracking',
    'monitor-report',
    'df.infra.sz.shopee',
    'analytics.google',
    'googletagmanager',
    'doubleclick',
    'content.garena.com',
    'deo.shopeemobile.com',
    'homepage/setting',
    'config/website',
    'user/profile',
    'user/status',
    'subcart',
  ];
  const SENSITIVE_PARAMS = new Set([
    'token',
    'access_token',
    'refresh_token',
    'sign',
    'signature',
    'device_id',
    'csrf',
    'csrf_token',
  ]);

  function shouldSkip(rawUrl) {
    const lower = String(rawUrl || '').toLowerCase();
    if (!lower.includes('shopee.co.id')) return true;
    if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|css|js|mp4)(\?|$)/.test(lower)) return true;
    return SKIP_URL_PARTS.some((part) => lower.includes(part));
  }

  function sanitizeUrl(rawUrl) {
    try {
      const u = new URL(rawUrl, location.href);
      for (const k of Array.from(u.searchParams.keys())) {
        if (SENSITIVE_PARAMS.has(k.toLowerCase())) {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    } catch {
      return String(rawUrl || '');
    }
  }

  function emit(url, method, status, rawText) {
    if (!rawText || rawText.length > MAX_BODY_CHARS) return;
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
          url: sanitizeUrl(url),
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
    if (!shouldSkip(url)) {
      promise
        .then((resp) => {
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (!ct.includes('json')) return;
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
    if (meta && !shouldSkip(meta.url)) {
      this.addEventListener('load', () => {
        try {
          const ct = (this.getResponseHeader('content-type') || '').toLowerCase();
          if (!ct.includes('json')) return;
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
