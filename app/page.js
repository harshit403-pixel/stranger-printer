'use client';
import { api } from '../lib/exchange-client.mjs';
import { useEffect, useRef, useState } from 'react';
const LEAD = 150, RATE = 90;
const COIN_ADDRESS = '5By9EQgNte1A5LHUZMHU6pbL1qavMArzFgYqXLjTpump';
function CoinCard() {
  const [copyStatus, setCopyStatus] = useState('');
  const address = useRef(null);
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(COIN_ADDRESS);
      setCopyStatus('Copied!');
    } catch {
      address.current?.focus();
      address.current?.select();
      setCopyStatus('Select and copy the address.');
    }
  }
  return <section className="coin-card" aria-label="$PRINTER — Stranger Printer Coin">
    <div className="coin-header">
      <div className="coin-identity"><img src="/icon.png" width="40" height="40" alt="" /><div><h2><a href="https://x.com/search?q=%24PRINTER+OR+solana%3A5By9EQgNte1A5LHUZMHU6pbL1qavMArzFgYqXLjTpump&src=smarttag_click" target="_blank" rel="noopener noreferrer">$PRINTER</a></h2><p>Stranger Printer Coin</p></div></div>
      <a className="coin-link" href={`https://pump.fun/coin/${COIN_ADDRESS}`} target="_blank" rel="noopener noreferrer">View on pump.fun</a>
    </div>
    <div className="coin-address-row">
      <input ref={address} className="coin-address" aria-label="Coin contract address" value={COIN_ADDRESS} readOnly onFocus={e => e.target.select()} />
      <button className="coin-copy" type="button" onClick={copyAddress} aria-label="Copy coin contract address"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" /></svg>{copyStatus === 'Copied!' ? 'Copied!' : 'Copy'}</button>
    </div>
    <span className="sr-only" role="status">{copyStatus}</span>
  </section>;
}
function NoteArrow() { return <svg className="note-arrow" viewBox="0 0 120 90" fill="none" aria-hidden="true"><path className="arrow-to-print" d="M8 78C13 54 19 31 40 27C60 23 84 24 110 23M96 10Q108 15 110 23L91 36" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><path className="arrow-from-leave" d="M6 24C34 21 75 20 91 32C101 40 104 55 105 72M91 62L105 72Q115 58 115 43" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function loadImage(src) { return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('That picture could not be read.')); img.src = src; }); }
export default function Page() {
  const [phase, setPhase] = useState('loading'), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [waiting, setWaiting] = useState(null), [uploadsEnabled, setUploadsEnabled] = useState(false);
  const printer = useRef(null), head = useRef(null), feed = useRef(null), sheet = useRef(null), file = useRef(null), raf = useRef(0), lock = useRef(false), alive = useRef(false), audio = useRef(null), soundTimer = useRef(null);
  function stopPrinterSound() { if (soundTimer.current) clearInterval(soundTimer.current); soundTimer.current = null; const s = audio.current; if (!s) return; s.nodes?.forEach(n => { try { n.stop?.(); n.disconnect(); } catch { } }); audio.current = null; }
  function startPrinterSound() {
    stopPrinterSound(); try { const Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx(), gain = ctx.createGain(), motor = ctx.createOscillator(), wobble = ctx.createOscillator(), wobbleGain = ctx.createGain(); gain.gain.value = .028; motor.type = 'sawtooth'; motor.frequency.value = 84; wobble.frequency.value = 19; wobbleGain.gain.value = 7; wobble.connect(wobbleGain).connect(motor.frequency); motor.connect(gain).connect(ctx.destination); motor.start(); wobble.start(); audio.current = { nodes: [motor, wobble, gain, wobbleGain] }; const click = () => { const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * .035), ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++)d[i] = (Math.random() * 2 - 1) * (1 - i / d.length); const n = ctx.createBufferSource(), g = ctx.createGain(); g.gain.value = .018; n.buffer = b; n.connect(g).connect(ctx.destination); n.start(); setTimeout(() => { try { n.disconnect(); g.disconnect(); } catch { } }, 80); }; click(); soundTimer.current = setInterval(click, 105); } catch { }
  }
  function layout(h) { const feedH = LEAD + h + 70, sheetH = feedH + h + 500; feed.current.style.height = feedH + 'px'; sheet.current.style.height = sheetH + 'px'; sheet.current.style.top = (LEAD - sheetH) + 'px'; return sheetH; }
  async function draw(src, animate) {
    const img = await loadImage(src); if (!alive.current) return; const w = 192, h = Math.min(1200, Math.max(1, Math.round(w * img.naturalHeight / img.naturalWidth))), dpr = Math.min(window.devicePixelRatio || 1, 3); const cv = document.createElement('canvas'); cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px'; const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, cv.width, cv.height); sheet.current.replaceChildren(cv); const sh = layout(h); const advance = a => { sheet.current.style.top = (LEAD - sh + a) + 'px'; }; if (!animate) { advance(h + 70); return; }
    printer.current.classList.add('run'); startPrinterSound(); await new Promise(resolve => { const t0 = performance.now(); function tick(now) { if (!alive.current) { resolve(); return; } const t = (now - t0) / 1000, k = t * RATE; advance(Math.min(k, h + 70)); head.current.style.left = (10 + (k < h ? (.5 + .5 * Math.sin(t * 38)) * 166 : 83)) + 'px'; if (k < h + 70) raf.current = requestAnimationFrame(tick); else { printer.current.classList.remove('run'); stopPrinterSound(); resolve(); } } raf.current = requestAnimationFrame(tick); });
  }
  async function restore(data) { if (!alive.current) return; setPhase(data.phase); setUploadsEnabled(data.uploads_enabled === true); if (data.waiting !== undefined) setWaiting(data.waiting); if (data.image) await draw(data.image, data.phase === 'printing'); if (!alive.current) return; if (data.phase === 'printing') { const finished = await api('complete'); setPhase(finished.phase); setUploadsEnabled(finished.uploads_enabled === true); setMsg('A stranger left this for you.'); } else if (data.phase === 'done') setMsg('A stranger left this for you.'); else setMsg(''); }
  async function run(fn) { if (lock.current) return; lock.current = true; setBusy(true); try { await fn(); } catch (e) { if (alive.current) { setMsg(e.message); if (typeof e.data?.uploads_enabled === 'boolean') { setUploadsEnabled(e.data.uploads_enabled); if (e.data.phase) setPhase(e.data.phase); else if (!e.data.uploads_enabled && phase === 'upload') setPhase('print'); } } } finally { lock.current = false; if (alive.current) setBusy(false); } }
  useEffect(() => {
    alive.current = true; layout(0);
    let cancelled = false;
    api().then(d => { if (!cancelled) return run(() => restore(d)); }).catch(e => { if (!cancelled) { setPhase('error'); setMsg(e.message); } });
    return () => { cancelled = true; alive.current = false; cancelAnimationFrame(raf.current); stopPrinterSound(); };
  }, []);
  async function upload(e) {
    const selected = e.target.files?.[0]; e.target.value = '';
    if (!selected || !uploadsEnabled) return;
    await run(async () => {
      if (!selected.type.startsWith('image/') || selected.size > 15 * 1024 * 1024) throw new Error('Choose an image under 15 MB.');
      const url = URL.createObjectURL(selected); let img;
      try { img = await loadImage(url); } finally { URL.revokeObjectURL(url); }
      const scale = Math.min(1, 320 / img.naturalWidth, 640 / img.naturalHeight), canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(img, 0, 0, canvas.width, canvas.height);
      await restore(await api('upload', canvas.toDataURL('image/jpeg', .82)));
    });
  }
  const printLoading = phase === 'loading' || (busy && ['print', 'error'].includes(phase));
  return <><CoinCard /><p className="exchange-instruction">{uploadsEnabled ? 'Drop a picture first to see a stranger’s picture.' : 'Print a random picture left by a stranger.'}</p><div className="action-bar"><div className="print-note">A stranger’s picture<br />is waiting for you<NoteArrow /></div><button id="recv" type="button" aria-busy={printLoading} aria-live="polite" disabled={busy || !['print', 'printing', 'error'].includes(phase)} onClick={() => run(async () => { await restore(phase === 'error' ? await api() : await api('print')); })}><span className="print-button-labels"><span className={`print-button-label ${printLoading ? 'is-visible' : ''}`} aria-hidden={!printLoading}><span className="button-spinner" aria-hidden="true" /><span>Picture is getting ready…</span></span><span className={`print-button-label ${!printLoading ? 'is-visible' : ''}`} aria-hidden={printLoading}>{phase === 'error' ? 'Reconnect' : phase === 'printing' ? 'Printing…' : 'Print picture'}</span></span></button><div className="leave-wrap"><span className="leave-note" id="uploads-paused">{uploadsEnabled ? <>Leave a picture first<br />for the next stranger</> : <>10000+ pictures<br />Uploads paused for now</>}<NoteArrow /></span><button id="pick" type="button" className={uploadsEnabled && phase === 'upload' ? 'hot' : ''} disabled={!uploadsEnabled || busy || phase !== 'upload'} onClick={() => file.current.click()} aria-describedby="uploads-paused">{busy && phase === 'upload' ? 'Leaving picture…' : 'Leave a picture'}</button></div></div><input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" hidden onChange={upload} /><div id="msg" className="sr-only" role="status">{msg}</div>
    <div className="stage"><div className="printer" ref={printer}>
      <div className="shell"></div>
      <div className="roll"></div>
      <div className="plate"><i></i><b></b></div>
      <div className="bar"></div>
      <div className="hub l"></div><div className="hub r"></div>
      <div className="panel"></div>
      <div className="seam"></div>
      <div className="vents"></div>
      <div className="screw" style={{ left: 11, top: 55 }}></div><div className="screw" style={{ right: 11, top: 55 }}></div>
      <div className="screw" style={{ left: 11, top: 210 }}></div><div className="screw" style={{ right: 11, top: 210 }}></div>
      <div className="label">PX-58  THERMAL</div>
      <div className="led"></div>
      <div className="btn"></div>
      <div className="teeth"></div>
      <div className="slot"><div className="head" ref={head}></div></div>
    </div>
      <div className="feed" ref={feed}><div className="sheet" ref={sheet}></div></div>
    </div>
    <footer className="site-footer">
      <p>Leave your favourite memory for someone.</p>
      <a href="https://x.com/hrstwt" target="_blank" rel="noopener noreferrer">made by @hrstwt</a>
    </footer>
  </>;
}
