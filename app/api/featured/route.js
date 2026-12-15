import { NextResponse } from 'next/server';
import { supabase } from '../../../lib/db.mjs';
import { featuredCache } from '../../../lib/voting.mjs';
export const dynamic = 'force-dynamic';
export async function GET() {
 try {
  const data = await supabase('rpc/featured_moment', {});
  return NextResponse.json(data, { headers: featuredCache(data) });
 } catch { return NextResponse.json({ error: 'The next reveal is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
}
