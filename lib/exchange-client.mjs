// One cached assignment per browser, best effort. No credentials are stored here.
// sessionStorage keeps the image through refreshes without retaining it indefinitely.
const CACHE_SLOT = 'printer.assignment.v2.' + (process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE || 'fresh-v2');
function readCachedPicture() {
  try {
    const entry = JSON.parse(sessionStorage.getItem(CACHE_SLOT) || 'null');
    if (entry && /^[a-f0-9]{32}$/.test(entry.key) && typeof entry.image === 'string' && entry.image.startsWith('data:image/')) return entry;
  } catch {}
  return null;
}
function saveCachedPicture(data) {
  try {
    if (data.cache_key && data.image) sessionStorage.setItem(CACHE_SLOT, JSON.stringify({ key: data.cache_key, image: data.image }));
    else if (data.phase === 'print' || data.phase === 'upload') sessionStorage.removeItem(CACHE_SLOT);
  } catch {} // Private browsing, quota errors: next request fetches from the database.
}
export async function api(action, image) {
  const cached = readCachedPicture();
  async function request(entry) {
    const headers = { 'x-printer-cache-version': '1' };
    if (entry) headers['x-printer-cache-key'] = entry.key;
    if (action) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api/exchange', action ? { method: 'POST', headers, body: JSON.stringify({ action, image }), cache: 'no-store' } : { headers, cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) { const error = new Error(data.error || 'Something went wrong.'); error.data = data; throw error; }
    return data;
  }
  let data = await request(cached);
  if (data.image_unchanged) {
    if (cached && cached.key === data.cache_key) data.image = cached.image;
    else data = await request(null);
  }
  saveCachedPicture(data);
  return data;
}
