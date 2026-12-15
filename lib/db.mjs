// Server-side HTTPS calls to Supabase PostgREST; no per-instance database sockets.
export async function supabase(path, body, prefer) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase configuration missing');
  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    method: 'POST', cache: 'no-store',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
  return response.status === 204 || response.headers.get('content-length') === '0' ? null : response.text().then(t => t ? JSON.parse(t) : null);
}
export function exchangeMoment(id, action, image = null, duration = null, options = {}) {
  return supabase('rpc/exchange_moment', { p_id: id, p_action: action, p_image: image, p_duration: duration, p_cached_key: options.cachedKey ?? null });
}

// Per-instance burst protection bounds work before an RPC; the database separately
// serializes votes and enforces a cross-instance one-second vote-change cooldown.
const bursts = new Map();
export function allowRequest(key, limit = 60, now = Date.now()) {
 let entry = bursts.get(key);
 if (!entry || entry.until <= now) {
  if (bursts.size >= 10000) bursts.delete(bursts.keys().next().value);
  entry = { count: 0, until: now + 60000 }; bursts.set(key, entry);
 }
 return ++entry.count <= limit;
}
export async function boundedJson(req, limit) {
 const reader = req.body?.getReader();
 if (!reader) throw new Error('Missing body');
 const chunks = []; let size = 0;
 try {
  while (true) {
   const { done, value } = await reader.read();
   if (done) break;
   size += value.byteLength;
   if (size > limit) { await reader.cancel(); throw new Error('Body too large'); }
   chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
 } finally { reader.releaseLock(); }
}
