export function featuredCache(data, now = Date.now()) {
 // Never retain metadata across a reveal boundary; no stale-while-revalidate.
 const ttl = Math.max(0, Math.min(60, Math.floor((Date.parse(data.ends_at) - now) / 1000)));
 return { 'Vercel-Cache-Tag': 'moment-images,featured-metadata', 'Cache-Control': 'public, max-age=0, must-revalidate', 'Vercel-CDN-Cache-Control': `public, s-maxage=${ttl}, must-revalidate` };
}
export function serverOffset(data, response, received = Date.now()) {
 // CDN metadata may be up to a minute old. Account for its Age header.
 const age = Number(response.headers.get('age') || 0) * 1000;
 return Date.parse(data.server_now) + age - received;
}
export function countdown(end, now) {
 const seconds = Math.max(0, Math.ceil((Date.parse(end) - now) / 1000));
 return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}
