import { imageUrl } from './image-reference.mjs';

// Only URL metadata is retained in sessionStorage. JPEGs belong in the browser's
// HTTP cache, where moderation expiry and conditional revalidation can apply.
const namespace = process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE || 'fresh-v2';
const CACHE_SLOT = 'printer.assignment.v3.' + namespace + '.moment';
function cachedKey() {
 try {
  // Never restore historical Base64 entries, even if their assignment key matches.
  sessionStorage.removeItem('printer.assignment.v2.' + namespace);
  sessionStorage.removeItem('printer.assignment.v2.' + namespace + '.moment');
  const entry = JSON.parse(sessionStorage.getItem(CACHE_SLOT) || 'null');
  if (entry && /^[a-f0-9]{32}$/.test(entry.key) && imageUrl(entry.public_image_id) && entry.image_url === imageUrl(entry.public_image_id)) return entry.key;
 } catch {} // Storage is optional, including private browsing and quota errors.
 return null;
}
export async function api(action, image) {
 const key = cachedKey(), headers = {};
 if (key) headers['x-printer-cache-key'] = key;
 if (action) headers['Content-Type'] = 'application/json';
 const res = await fetch('/api/exchange?pool=moment', action
  ? { method: 'POST', headers, body: JSON.stringify({ action, ...(action === 'upload' ? { image } : {}) }), cache: 'no-store' }
  : { headers, cache: 'no-store' });
 const data = await res.json();
 if (!res.ok) { const error = new Error(data.error || 'Something went wrong.'); error.data = data; throw error; }
 // Require the latest server response to authorize displaying this assignment.
 // A stored URL alone is never a fallback for an excluded/missing assignment.
 const url = imageUrl(data.public_image_id);
 data.image_url = url && data.image_url === url ? url : null;
 delete data.image; // Discard the rollout alias; never accept inline bytes.
 try {
  if (data.image_url && /^[a-f0-9]{32}$/.test(data.cache_key || '')) {
   sessionStorage.setItem(CACHE_SLOT, JSON.stringify({ key: data.cache_key, public_image_id: data.public_image_id, image_url: data.image_url }));
  } else sessionStorage.removeItem(CACHE_SLOT);
 } catch {}
 return data;
}
