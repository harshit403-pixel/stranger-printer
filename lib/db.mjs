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
export function exchange(id, action, image = null, duration = null, options = {}) {
  return supabase('rpc/exchange_v2', { p_id: id, p_action: action, p_image: image, p_duration: duration, p_cached_key: options.cachedKey ?? null });
}
