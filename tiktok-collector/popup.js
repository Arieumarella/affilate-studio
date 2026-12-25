const STORAGE_KEY = 'as_tiktok_captures_v1';

const countText = document.getElementById('countText');
const sizeText = document.getElementById('sizeText');
const endpointList = document.getElementById('endpointList');
const emptyState = document.getElementById('emptyState');
const downloadBtn = document.getElementById('downloadBtn');
const resetBtn = document.getElementById('resetBtn');

function shortEndpoint(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return String(rawUrl || '').slice(0, 80);
  }
}

async function render() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const list = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
  const totalBytes = list.reduce((sum, x) => sum + (Number(x.size) || 0), 0);

  countText.textContent = `${list.length} respons unik`;
  sizeText.textContent = `${(totalBytes / 1024).toFixed(1)} KB`;
  downloadBtn.disabled = list.length === 0;

  endpointList.innerHTML = '';
  if (list.length === 0) {
    emptyState.style.display = 'block';
    return;
  }
  emptyState.style.display = 'none';

  const grouped = new Map();
  for (const entry of list) {
    const ep = shortEndpoint(entry.url);
    grouped.set(ep, (grouped.get(ep) || 0) + 1);
  }
  for (const [ep, n] of grouped.entries()) {
    const li = document.createElement('li');
    li.textContent = `[${n}x] ${ep}`;
    endpointList.appendChild(li);
  }
}

downloadBtn.addEventListener('click', async () => {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const list = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
  if (list.length === 0) return;

  const clean = list.map(({ __key, ...rest }) => rest);
  const payload = {
    source: 'tiktok-collector-v0.1',
    exported_at: new Date().toISOString(),
    count: clean.length,
    captures: clean,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tiktok-affiliate-capture-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

resetBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove(STORAGE_KEY);
  await render();
});

render();
