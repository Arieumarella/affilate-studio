const PRODUCTS_KEY = 'as_shopee_products_v2';
const CONFIG_KEY = 'as_shopee_studio_cfg';
const STATUS_KEY = 'as_shopee_last_hook';
const LAST_SYNC_KEY = 'as_shopee_last_sync';

const totalCountEl = document.getElementById('totalCount');
const eligibleCountEl = document.getElementById('eligibleCount');
const kwCountEl = document.getElementById('kwCount');
const listEl = document.getElementById('list');
const kwFilterEl = document.getElementById('kwFilter');
const sendBtn = document.getElementById('sendBtn');
const downloadBtn = document.getElementById('downloadBtn');
const clearBtn = document.getElementById('clearBtn');
const saveCfgBtn = document.getElementById('saveCfg');
const apiUrlEl = document.getElementById('apiUrl');
const workerTokenEl = document.getElementById('workerToken');
const autoSyncEl = document.getElementById('autoSync');
const msgEl = document.getElementById('msg');

let allProducts = [];
let activeFilter = '__ALL__';

function setMsg(text, isErr = false) {
  msgEl.textContent = text;
  msgEl.className = isErr ? 'msg err' : 'msg';
}

function isEligible(p) {
  const sold = Math.max(Number(p.sold_total || 0), Number(p.sold_30d || 0));
  return (
    p.commission_pct >= 10 &&
    Boolean(p.commission_xtra) &&
    sold >= 100 &&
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

function getFilteredProducts() {
  if (activeFilter === '__ALL__') return allProducts;
  if (activeFilter === '__HOME__') return allProducts.filter((p) => !p.source_keyword);
  return allProducts.filter((p) => p.source_keyword === activeFilter);
}

function buildFilterOptions(items) {
  const kwTimes = new Map();
  let homeCount = 0;
  for (const p of items) {
    if (!p.source_keyword) {
      homeCount += 1;
      continue;
    }
    const prev = kwTimes.get(p.source_keyword);
    const ts = p.captured_at || '';
    if (!prev) kwTimes.set(p.source_keyword, { count: 1, last: ts });
    else {
      prev.count += 1;
      if (ts > prev.last) prev.last = ts;
    }
  }

  const sortedKws = [...kwTimes.entries()].sort((a, b) => b[1].last.localeCompare(a[1].last));
  if (activeFilter === '__ALL__' && sortedKws.length > 0) {
    activeFilter = sortedKws[0][0];
  }

  kwFilterEl.innerHTML = '';
  for (const [kw, info] of sortedKws) {
    const opt = document.createElement('option');
    opt.value = kw;
    opt.textContent = `${kw} (${info.count})`;
    kwFilterEl.appendChild(opt);
  }
  if (homeCount > 0) {
    const opt = document.createElement('option');
    opt.value = '__HOME__';
    opt.textContent = `(Beranda / Tanpa Keyword) (${homeCount})`;
    kwFilterEl.appendChild(opt);
  }
  const allOpt = document.createElement('option');
  allOpt.value = '__ALL__';
  allOpt.textContent = `Semua Data (${items.length})`;
  kwFilterEl.appendChild(allOpt);

  kwFilterEl.value = [...kwFilterEl.options].some((o) => o.value === activeFilter)
    ? activeFilter
    : '__ALL__';
  activeFilter = kwFilterEl.value;
}

function render(items) {
  allProducts = items;
  buildFilterOptions(items);
  const filtered = getFilteredProducts();
  const eligible = filtered.filter(isEligible);
  const kws = new Set(items.map((p) => p.source_keyword).filter(Boolean));

  totalCountEl.textContent = String(filtered.length);
  eligibleCountEl.textContent = String(eligible.length);
  kwCountEl.textContent = String(kws.size);
  sendBtn.disabled = filtered.length === 0;
  downloadBtn.disabled = filtered.length === 0;

  if (filtered.length === 0) {
    listEl.textContent = 'Belum ada produk pada filter ini.';
    return;
  }

  const top = rankPreview(eligible.length > 0 ? eligible : filtered).slice(0, 6);
  listEl.innerHTML = '';
  for (const p of top) {
    const row = document.createElement('div');
    row.className = 'row';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = p.title;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${formatRp(p.price)} | Komisi ${p.commission_pct}%${p.commission_xtra ? ' XTRA' : ''} (${formatRp(p.commission_snapshot)}) | Terjual: ${p.sold_total ?? p.sold_30d ?? 0} | ★${p.rating} | ${p.image_urls?.length ?? 0} foto`;
    row.appendChild(title);
    row.appendChild(meta);
    listEl.appendChild(row);
  }
}

function formatSyncSummary(s) {
  if (!s) return '';
  if (!s.ok) return `Sync terakhir gagal (${s.keyword || '-'}): ${s.error}`;
  if (s.status === 'POOL_UPDATED') {
    return `Masuk daftar pilih [${s.keyword}]: ${s.pool_count} produk lolos filter — pilih di tab Riset!`;
  }
  if (s.status === 'QUEUED') {
    return `Auto-Sync OK [${s.keyword}]: #1 ${s.winner_title} (skor ${s.selection_score}, ${s.images_saved} foto)`;
  }
  if (s.status === 'ALREADY_QUEUED') {
    return `Sudah antre [${s.keyword}]: #1 ${s.winner_title}`;
  }
  return `Sync [${s.keyword}]: ${s.status}`;
}

async function refresh() {
  const stored = await chrome.storage.local.get([
    PRODUCTS_KEY,
    CONFIG_KEY,
    STATUS_KEY,
    LAST_SYNC_KEY,
  ]);
  const map =
    stored[PRODUCTS_KEY] && typeof stored[PRODUCTS_KEY] === 'object'
      ? stored[PRODUCTS_KEY]
      : {};
  render(Object.values(map));

  const cfg = stored[CONFIG_KEY] || {};
  apiUrlEl.value = cfg.apiUrl || '';
  workerTokenEl.value = cfg.workerToken || '';
  autoSyncEl.checked = cfg.autoSync !== false;

  if (stored[LAST_SYNC_KEY]) {
    setMsg(formatSyncSummary(stored[LAST_SYNC_KEY]), !stored[LAST_SYNC_KEY].ok);
  } else if (Object.keys(map).length === 0 && !stored[STATUS_KEY]) {
    setMsg('Tip: refresh (F5) tab Shopee Affiliate setelah update ekstensi.');
  }
}

kwFilterEl.addEventListener('change', () => {
  activeFilter = kwFilterEl.value;
  render(allProducts);
});

saveCfgBtn.addEventListener('click', async () => {
  const cfg = {
    apiUrl: apiUrlEl.value.trim().replace(/\/+$/, ''),
    workerToken: workerTokenEl.value.trim(),
    autoSync: Boolean(autoSyncEl.checked),
  };
  await chrome.storage.local.set({ [CONFIG_KEY]: cfg });
  setMsg(
    cfg.autoSync
      ? 'Tersimpan. Auto-Sync aktif setiap Anda cari keyword.'
      : 'Tersimpan (mode manual).',
  );
});

sendBtn.addEventListener('click', async () => {
  const apiUrl = apiUrlEl.value.trim().replace(/\/+$/, '');
  const workerToken = workerTokenEl.value.trim();
  const keyword =
    activeFilter !== '__ALL__' && activeFilter !== '__HOME__'
      ? activeFilter
      : 'shopee-batch';

  if (!apiUrl || !workerToken) {
    setMsg('Isi STUDIO_API_URL dan WORKER_TOKEN dulu di panel koneksi.', true);
    return;
  }

  await chrome.storage.local.set({
    [CONFIG_KEY]: {
      apiUrl,
      workerToken,
      autoSync: Boolean(autoSyncEl.checked),
    },
  });

  sendBtn.disabled = true;
  setMsg(`Mengirim "${keyword}" ke Studio...`);
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'sync_keyword',
      keyword,
      manual: true,
    });
    setMsg(formatSyncSummary(res), !res?.ok);
  } catch (err) {
    setMsg(`Gagal kirim: ${err instanceof Error ? err.message : String(err)}`, true);
  } finally {
    sendBtn.disabled = getFilteredProducts().length === 0;
  }
});

downloadBtn.addEventListener('click', () => {
  const scoped = getFilteredProducts();
  if (scoped.length === 0) return;
  const payload = {
    exported_at: new Date().toISOString(),
    keyword_filter: activeFilter,
    total_unique_products: scoped.length,
    products: rankPreview(scoped),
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
  setMsg(`Downloaded ${scoped.length} produk unik.`);
});

clearBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove([PRODUCTS_KEY, LAST_SYNC_KEY]);
  render([]);
  setMsg('Buffer produk dibersihkan.');
});

refresh();
