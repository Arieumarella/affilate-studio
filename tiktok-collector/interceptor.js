(() => {
  if (window.__asTiktokHooked) return;
  window.__asTiktokHooked = true;

  const MSG_SOURCE = 'as-tiktok-collector';
  const MAX_BODY_CHARS = 1500000;

  // Skip auth, telemetry, and static noise; never inspect headers/cookies.
  const IGNORE_RE =
    /\/(passport|login|logout|auth|oauth|captcha|verify|slardar|monitor|metrics|telemetry|report|beacon|log|logs|track|tea|heartbeat|collect|config|abtest|i18n|locale)\b/i;
  const INTERESTING_RE =
    /\/(api|oec|affiliate|marketplace|product|products|search|offer|item|items|goods|campaign|showcase|selection|creator|graphql|v\d+)\b/i;

  function matchTarget(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''), location.href);
      if (parsed.protocol !== 'https:') return null;
      if (IGNORE_RE.test(parsed.pathname)) return null;
      if (!INTERESTING_RE.test(parsed.pathname)) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function looksLikeProductPayload(body, rawText) {
    if (!body || typeof body !== 'object') return false;
    if (rawText.length < 180) return false;
    return /product_id|item_id|commission|sold_count|sale_count|seller_name|shop_name|cover_image|product_name|price_info|title/i.test(
      rawText.slice(0, 60000),
    );
  }

  function emit(rawUrl, method, status, rawText) {
    const url = matchTarget(rawUrl);
    if (!url || !rawText || rawText.length > MAX_BODY_CHARS) return;
    const trimmed = rawText.trimStart();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;
    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!looksLikeProductPayload(body, rawText)) return;
    window.postMessage(
      {
        source: MSG_SOURCE,
        payload: {
          url,
          method: String(method || 'GET').toUpperCase(),
          status: Number(status) || 0,
          size: rawText.length,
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
    this.__asTkMeta = { method, url: String(url || '') };
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const meta = this.__asTkMeta;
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
