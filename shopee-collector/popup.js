const STORAGE_KEY = 'as_shopee_captures_v1';

const statEl = document.getElementById('stat');
const listEl = document.getElementById('list');
const downloadBtn = document.getElementById('download');
const clearBtn = document.getElementById('clear');
const msgEl = document.getElementById('msg');

let cachedEntries = [];

function render(entries) {
  cachedEntries = entries;
  const totalBytes = entries.reduce((acc, e) => acc + (e.size_bytes || 0), 0);
  const kb = (totalBytes / 1024).toFixed(1);
  statEl.textContent = `${entries.length} respons JSON unik (${kb} KB)`;
  downloadBtn.disabled = entries.length === 0;

  if (entries.length === 0) {
    listEl.textContent = 'Belum ada data terekam. Buka Penawaran Produk & cari keyword.';
    return;
  }

  const grouped = new Map();
  for (const e of entries) {
    const key = e.endpoint || e.url;
    grouped.set(key, (grouped.get(key) || 0) + 1);
  }

  listEl.innerHTML = '';
  for (const [ep, count] of grouped.entries()) {
    const row = document.createElement('div');
    row.className = 'row';
    const name = document.createElement('span');
    name.textContent = ep;
    const badge = document.createElement('span');
    badge.className = 'count';
    badge.textContent = `${count}x`;
    row.appendChild(name);
    row.appendChild(badge);
    listEl.appendChild(row);
  }
}

async function refresh() {
  const stored = await chrome.storage.local.get([STORAGE_KEY, 'as_shopee_last_hook']);
  const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
  render(entries);
  if (entries.length === 0 && !stored.as_shopee_last_hook) {
    msgEl.textContent = 'Tip: refresh (F5) tab Shopee Affiliate setelah memasang ekstensi.';
  } else if (entries.length === 0) {
    msgEl.textContent = 'Ekstensi aktif. Klik halaman 2 / cari keyword baru.';
  }
}

downloadBtn.addEventListener('click', () => {
  if (cachedEntries.length === 0) return;
  const payload = {
    exported_at: new Date().toISOString(),
    total_entries: cachedEntries.length,
    entries: cachedEntries,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const a = document.createElement('a');
  a.href = url;
  a.download = `shopee_affiliate_capture_${ts}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  msgEl.textContent = `Downloaded ${cachedEntries.length} respons JSON.`;
});

clearBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove(STORAGE_KEY);
  msgEl.textContent = 'Buffer dibersihkan.';
  render([]);
});

refresh();
