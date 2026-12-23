const PRODUCTS_KEY = 'as_shopee_products_v2';
const CONFIG_KEY = 'as_shopee_studio_cfg';
const STATUS_KEY = 'as_shopee_last_hook';

const totalCountEl = document.getElementById('totalCount');
const eligibleCountEl = document.getElementById('eligibleCount');
const kwCountEl = document.getElementById('kwCount');
const listEl = document.getElementById('list');
const sendBtn = document.getElementById('sendBtn');
const downloadBtn = document.getElementById('downloadBtn');
const clearBtn = document.getElementById('clearBtn');
const saveCfgBtn = document.getElementById('saveCfg');
const apiUrlEl = document.getElementById('apiUrl');
const workerTokenEl = document.getElementById('workerToken');
const keywordIdEl = document.getElementById('keywordId');
const msgEl = document.getElementById('msg');

let products = [];

function setMsg(text, isErr = false) {
  msgEl.textContent = text;
  msgEl.className = isErr ? 'msg err' : 'msg';
}

function isEligible(p) {
  return (
    p.commission_pct >= 5 &&
    p.rating >= 4.6 &&
    p.review_count >= 30 &&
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

function formatRp(n) {
  if (!n) return 'Rp0';
  return `Rp${Number(n).toLocaleString('id-ID')}`;
}

function render(items) {
  products = items;
  const eligible = items.filter(isEligible);
  const kws = new Set(items.map((p) => p.source_keyword).filter(Boolean));

  totalCountEl.textContent = String(items.length);
  eligibleCountEl.textContent = String(eligible.length);
  kwCountEl.textContent = String(kws.size);
  sendBtn.disabled = items.length === 0;
  downloadBtn.disabled = items.length === 0;

  if (items.length === 0) {
    listEl.textContent = 'Belum ada produk unik terekam.';
    return;
  }

  const top = rankPreview(eligible.length > 0 ? eligible : items).slice(0, 6);
  listEl.innerHTML = '';
  for (const p of top) {
    const row = document.createElement('div');
    row.className = 'row';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = p.title;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${formatRp(p.price)} | Komisi ${p.commission_pct}% (${formatRp(p.commission_snapshot)}) | 30hr: ${p.sold_30d ?? 0} | ★${p.rating} | ${p.image_urls?.length ?? 0} foto`;
    row.appendChild(title);
    row.appendChild(meta);
    listEl.appendChild(row);
  }
}

async function refresh() {
  const stored = await chrome.storage.local.get([PRODUCTS_KEY, CONFIG_KEY, STATUS_KEY]);
  const map = stored[PRODUCTS_KEY] && typeof stored[PRODUCTS_KEY] === 'object' ? stored[PRODUCTS_KEY] : {};
  const items = Object.values(map);
  render(items);

  const cfg = stored[CONFIG_KEY] || {};
  apiUrlEl.value = cfg.apiUrl || '';
  workerTokenEl.value = cfg.workerToken || '';
  keywordIdEl.value = cfg.keywordId || '';

  if (items.length === 0 && !stored[STATUS_KEY]) {
    setMsg('Tip: refresh (F5) tab Shopee Affiliate setelah update ekstensi.');
  }
}

saveCfgBtn.addEventListener('click', async () => {
  const cfg = {
    apiUrl: apiUrlEl.value.trim().replace(/\/+$/, ''),
    workerToken: workerTokenEl.value.trim(),
    keywordId: keywordIdEl.value.trim(),
  };
  await chrome.storage.local.set({ [CONFIG_KEY]: cfg });
  setMsg('Pengaturan koneksi disimpan.');
});

sendBtn.addEventListener('click', async () => {
  const apiUrl = apiUrlEl.value.trim().replace(/\/+$/, '');
  const workerToken = workerTokenEl.value.trim();
  const keywordId = Number.parseInt(keywordIdEl.value.trim(), 10);

  if (!apiUrl || !workerToken || !Number.isInteger(keywordId) || keywordId < 1) {
    setMsg('Isi STUDIO_API_URL, WORKER_TOKEN, dan Keyword ID dulu.', true);
    return;
  }

  await chrome.storage.local.set({
    [CONFIG_KEY]: { apiUrl, workerToken, keywordId: String(keywordId) },
  });

  const parser = globalThis.ShopeeCollectorParser;
  const candidates = rankPreview(products.filter(isEligible).length > 0 ? products.filter(isEligible) : products)
    .slice(0, 60)
    .map((p) => parser.toApiCandidate(p));

  sendBtn.disabled = true;
  setMsg(`Mengirim ${candidates.length} kandidat ke Studio...`);
  try {
    const resp = await fetch(`${apiUrl}/api/worker/candidates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${workerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        keyword_id: keywordId,
        worker_id: 'default',
        candidates,
      }),
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 180)}`);
    }
    const data = JSON.parse(text);
    const winner = data.ranked?.[0];
    setMsg(
      winner
        ? `Sukses! ${data.ranked.length} lolos. #1: ${winner.title} (skor ${winner.selection_score})`
        : `Terkirim. 0 lolos filter (${data.disqualified?.length || 0} gugur).`,
    );
  } catch (err) {
    setMsg(`Gagal kirim: ${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    sendBtn.disabled = products.length === 0;
  }
});

downloadBtn.addEventListener('click', () => {
  if (products.length === 0) return;
  const payload = {
    exported_at: new Date().toISOString(),
    total_unique_products: products.length,
    products: rankPreview(products),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const a = document.createElement('a');
  a.href = url;
  a.download = `shopee_products_${ts}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  setMsg(`Downloaded ${products.length} produk unik.`);
});

clearBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove(PRODUCTS_KEY);
  render([]);
  setMsg('Buffer produk dibersihkan.');
});

refresh();
