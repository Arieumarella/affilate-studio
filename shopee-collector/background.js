importScripts('parser.js');

const PRODUCTS_KEY = 'as_shopee_products_v2';
const CONFIG_KEY = 'as_shopee_studio_cfg';
const LAST_SYNC_KEY = 'as_shopee_last_sync';

function isEligible(p) {
  const sold = Math.max(Number(p.sold_total || 0), Number(p.sold_30d || 0));
  return (
    Number(p.commission_pct || 0) >= 10 &&
    Boolean(p.commission_xtra) &&
    sold >= 100 &&
    Number(p.rating || 0) >= 4.6 &&
    Number(p.review_count || 0) >= 30 &&
    p.stock_ok !== false
  );
}

function rankPreview(items) {
  return [...items].sort((a, b) => {
    const scoreA = (a.commission_snapshot || 0) * Math.log1p(a.sold_30d || a.sold_total || 0);
    const scoreB = (b.commission_snapshot || 0) * Math.log1p(b.sold_30d || b.sold_total || 0);
    return scoreB - scoreA;
  });
}

async function syncKeywordToStudio(keyword, isManual) {
  const kw = String(keyword || '').trim();
  if (!kw) {
    return { ok: false, error: 'Keyword kosong.' };
  }

  const stored = await chrome.storage.local.get([PRODUCTS_KEY, CONFIG_KEY]);
  const cfg = stored[CONFIG_KEY] || {};
  const apiUrl = String(cfg.apiUrl || '').trim().replace(/\/+$/, '');
  const workerToken = String(cfg.workerToken || '').trim();

  if (!apiUrl || !workerToken) {
    return { ok: false, error: 'STUDIO_API_URL / WORKER_TOKEN belum diisi.' };
  }
  if (!isManual && cfg.autoSync === false) {
    return { ok: false, skipped: true, error: 'Auto-Sync nonaktif.' };
  }

  const map =
    stored[PRODUCTS_KEY] && typeof stored[PRODUCTS_KEY] === 'object'
      ? stored[PRODUCTS_KEY]
      : {};
  const scoped =
    kw === 'shopee-batch'
      ? Object.values(map)
      : kw === '__HOME__'
        ? Object.values(map).filter((p) => !p.source_keyword)
        : Object.values(map).filter((p) => p.source_keyword === kw);
  if (scoped.length === 0) {
    return { ok: false, error: `Tidak ada produk untuk keyword "${kw}".` };
  }

  const eligible = scoped.filter(isEligible);
  const pool = rankPreview(eligible.length > 0 ? eligible : scoped).slice(0, 40);
  const parser = globalThis.ShopeeCollectorParser;
  const candidates = pool.map((p) => ({
    ...parser.toApiCandidate(p),
    image_urls: Array.isArray(p.image_urls) ? p.image_urls.slice(0, 5) : [],
  }));

  try {
    const resp = await fetch(`${apiUrl}/api/worker/shopee-import`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        keyword: kw,
        worker_id: 'default',
        candidates,
      }),
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 180)}`);
    }
    const data = JSON.parse(text);
    const summary = {
      ok: true,
      keyword: kw,
      status: data.status,
      pool_count: data.pool_count ?? null,
      winner_title: data.winner_title || null,
      selection_score: data.selection_score ?? null,
      images_saved: data.images_saved ?? 0,
      ranked_count: data.ranked_count ?? 0,
      synced_at: new Date().toISOString(),
    };
    await chrome.storage.local.set({ [LAST_SYNC_KEY]: summary });
    return summary;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const fail = {
      ok: false,
      keyword: kw,
      error: message,
      synced_at: new Date().toISOString(),
    };
    await chrome.storage.local.set({ [LAST_SYNC_KEY]: fail });
    return fail;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'sync_keyword') return false;
  syncKeywordToStudio(msg.keyword, Boolean(msg.manual)).then(sendResponse);
  return true;
});
