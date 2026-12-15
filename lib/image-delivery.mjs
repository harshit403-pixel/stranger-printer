import { supabase } from './db.mjs';
import { PUBLIC_IMAGE_ID } from './image-reference.mjs';

export const IMAGE_CDN_SECONDS = 60;
const pendingImages = new Map();

export function imageEtag(publicId) {
  return `"moment-${publicId}"`;
}

export function matchesEtag(value, etag) {
  return (value || '').split(',').some(candidate => {
    const normalized = candidate.trim();
    return normalized === '*' || normalized.replace(/^W\//, '') === etag;
  });
}

function headers(publicId, cacheable) {
  if (!cacheable) return { 'Cache-Control': 'no-store' };
  return {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'CDN-Cache-Control': 'no-store',
    'Vercel-CDN-Cache-Control': `public, s-maxage=${IMAGE_CDN_SECONDS}, must-revalidate`,
    'Vercel-Cache-Tag': `moment-images,moment-image-${publicId}`,
    ETag: imageEtag(publicId),
  };
}

function response(status, publicId, cacheable = false, extra = {}) {
  return new Response(null, {
    status,
    headers: { ...headers(publicId, cacheable), ...extra },
  });
}

async function fetchPayload(publicId) {
  const data = await supabase('rpc/deliver_moment_image', {
    p_public_id: publicId,
    p_cached: false,
  });
  if (!data || typeof data.image !== 'string') return null;
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data.image);
  if (!match) throw new Error('Supabase returned an invalid JPEG payload');
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.toString('base64') !== match[1] || bytes.length < 4
      || bytes[0] !== 0xff || bytes[1] !== 0xd8
      || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new Error('Supabase returned an invalid JPEG payload');
  }
  return bytes;
}

async function sharedPayload(publicId) {
  let pending = pendingImages.get(publicId);
  if (!pending) {
    pending = fetchPayload(publicId);
    pendingImages.set(publicId, pending);
    pending.finally(() => {
      if (pendingImages.get(publicId) === pending) pendingImages.delete(publicId);
    }).catch(() => {});
  }
  return pending;
}

export async function deliverImage(request, publicId) {
  if (!PUBLIC_IMAGE_ID.test(publicId || '')) return response(404, publicId);
  const url = new URL(request.url);
  if (url.search || url.hash) return response(400, publicId);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return response(405, publicId, false, { Allow: 'GET, HEAD' });
  }

  const etag = imageEtag(publicId);
  const conditional = matchesEtag(request.headers.get('if-none-match'), etag);
  if (conditional || request.method === 'HEAD') {
    try {
      const available = await supabase('rpc/deliver_moment_image', {
        p_public_id: publicId,
        p_cached: true,
      });
      if (!available?.available) return response(404, publicId);
      if (conditional) return response(304, publicId, true);
      return response(200, publicId, true, { 'Content-Type': 'image/jpeg' });
    } catch (error) {
      console.error(error);
      return response(503, publicId);
    }
  }

  try {
    const bytes = await sharedPayload(publicId);
    if (!bytes) return response(404, publicId);
    return new Response(bytes, {
      status: 200,
      headers: {
        ...headers(publicId, true),
        'Content-Type': 'image/jpeg',
        'Content-Length': String(bytes.length),
      },
    });
  } catch (error) {
    console.error(error);
    return response(error.message === 'Supabase returned an invalid JPEG payload' ? 502 : 503, publicId);
  }
}
