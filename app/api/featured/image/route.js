import { supabase } from '../../../../lib/db.mjs';
import { validImageUrl } from '../../../../lib/image-reference.mjs';
export const dynamic = 'force-dynamic';
// Compatibility for already-open tabs and cached featured metadata. All image
// bytes now use the canonical shared endpoint, including featured photographs.
export async function GET(req) {
 const edition = new URL(req.url).searchParams.get('edition');
 const headers = { 'Cache-Control': 'no-store' };
 if (!/^[1-9][0-9]{0,14}$/.test(edition || '')) return new Response(null, { status: 400, headers });
 try {
  const data = await supabase('rpc/featured_image_reference', { p_edition: Number(edition) });
  if (!data || !validImageUrl(data.image_url)) return new Response(null, { status: 404, headers });
  return new Response(null, { status: 307, headers: { ...headers, Location: data.image_url } });
 } catch { return new Response(null, { status: 503, headers }); }
}
