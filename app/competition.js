'use client';
import { useCallback, useEffect, useState } from 'react';
import { countdown, serverOffset } from '../lib/voting.mjs';
import { momentMessage } from '../lib/camera.mjs';

export function VoteControls() {
 const [vote, setVote] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
 const refresh = useCallback(async () => {
  const res = await fetch('/api/vote', { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  setVote({ ...data, offset: serverOffset(data, res) });
 }, []);
 useEffect(() => { refresh().catch(e => setError(e.message)); }, [refresh]);
 useEffect(() => {
  if (!vote) return;
  const delay = Math.max(1000, Date.parse(vote.ends_at) - Date.now() - vote.offset + 250);
  const timer = setTimeout(() => refresh().catch(e => setError(e.message)), delay);
  return () => clearTimeout(timer);
 }, [vote, refresh]);
 async function submit(value) {
  setBusy(true); setError('');
  try {
   const res = await fetch('/api/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value, round_id: vote.round_id }), cache: 'no-store' });
   const data = await res.json();
   if (!res.ok) { if (res.status === 409) await refresh(); throw new Error(data.error); }
   setVote({ ...data, offset: serverOffset(data, res) });
  } catch (e) { setError(e.message); } finally { setBusy(false); }
 }
 return <div className="moment-voting">
  {vote?.eligible && <><div className="vote-buttons">{[[1, 'Like'], [-1, 'Dislike']].map(([value, label]) => <button key={value} type="button" disabled={busy} aria-pressed={vote.selected === value} onClick={() => submit(value)}>
   <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" style={value === -1 ? { transform: 'rotate(180deg)' } : undefined}><path d="M7 10v11H3V10h4Zm0 10h11a2 2 0 0 0 2-1.6l2-8A2 2 0 0 0 20 8h-6l1-4c.4-2-2-3-3-1L7 10" /></svg>{label}
  </button>)}</div><p>Your vote could make this moment the world&apos;s favourite.</p></>}
  {error && <p role="status">{error} <button type="button" onClick={() => refresh().then(() => setError('')).catch(e => setError(e.message))}>Retry</button></p>}
 </div>;
}

export default function FeaturedMoment() {
 const [data, setData] = useState(null), [now, setNow] = useState(Date.now()), [error, setError] = useState(''), [retry, setRetry] = useState(0);
 useEffect(() => {
  let stopped = false, timer;
  async function load(attempt = 0) {
   try {
    const res = await fetch('/api/featured');
    const next = await res.json();
    if (!res.ok) throw new Error(next.error);
    const offset = serverOffset(next, res);
    if (stopped) return;
    if (Date.parse(next.ends_at) <= Date.now() + offset) throw new Error('The next reveal is being prepared.');
    setData({ ...next, offset }); setError('');
    // One request per boundary, small jitter to spread simultaneous visitors.
    timer = setTimeout(() => load(), Math.max(1000, Date.parse(next.ends_at) - Date.now() - offset + 500 + Math.random() * 2000));
   } catch (e) {
    if (stopped) return;
    setError(e.message);
    if (attempt < 4) timer = setTimeout(() => load(attempt + 1), 2000 * 2 ** attempt);
   }
  }
  load();
  return () => { stopped = true; clearTimeout(timer); };
 }, [retry]);
 useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
 const featured = data?.featured;
 return <section className="featured-moment" aria-labelledby="featured-title">
  <h2 id="featured-title">The World&apos;s Favourite Moment</h2>
  {featured ? <figure className="featured-print"><img src={featured.image_url || `/api/featured/image?edition=${featured.edition}`} alt="The world's favourite camera moment" loading="lazy" /><figcaption><span>Edition {featured.edition} · {featured.likes} {featured.likes === 1 ? 'like' : 'likes'}</span><p>{momentMessage(featured.captured_at, now + data.offset)}</p></figcaption></figure> : <p className="first-reveal">The world is choosing its favourite moment.</p>}
  {data && <p className="reveal-countdown">Next reveal in <time>{countdown(data.ends_at, now + data.offset)}</time></p>}
  {error && <p role="status">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>Retry reveal</button></p>}
 </section>;
}
