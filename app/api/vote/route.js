import { NextResponse } from 'next/server';
import { supabase, allowRequest, boundedJson } from '../../../lib/db.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const COOKIE = 'pp_visitor_' + Buffer.from(process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE || 'fresh-v2').toString('hex');
const reply = (data, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
async function handle(req, write) {
 const id = req.cookies.get(COOKIE)?.value;
 if (!/^[a-f0-9]{64}$/.test(id || '')) return reply({ error: 'Reload to start your session.' }, 401);
 if (!allowRequest('vote:'+id, 60)) return reply({ error: 'Please slow down.' }, 429);
 let body = {};
 if (write) {
  if (req.headers.get('origin') !== new URL(req.url).origin) return reply({ error: 'Invalid origin.' }, 403);
  try {
   body = await boundedJson(req, 256);
   if (!body || ![-1, 1].includes(body.value) || typeof body.round_id !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(body.round_id) || !Number.isFinite(Date.parse(body.round_id)) || Object.keys(body).some(k => !['value', 'round_id'].includes(k))) return reply({ error: 'Invalid vote.' }, 400);
  } catch { return reply({ error: 'Invalid request.' }, 400); }
 }
 try {
  const data = await supabase('rpc/moment_voting', { p_id: id, p_round: body.round_id ?? null, p_value: body.value ?? null });
  return reply(data, data.status || 200);
 } catch { return reply({ error: 'Voting unavailable. Try again.' }, 503); }
}
export const GET = req => handle(req, false);
export const POST = req => handle(req, true);
