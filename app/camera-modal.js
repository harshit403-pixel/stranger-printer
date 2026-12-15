'use client';
import { useEffect, useRef, useState } from 'react';
import { createCameraSession } from '../lib/camera.mjs';

export default function CameraModal({ onCancel, onSubmit }) {
 const dialog = useRef(null), video = useRef(null), camera = useRef(null), active = useRef(false), request = useRef(0);
 const [facing, setFacing] = useState('environment'), [picture, setPicture] = useState(null);
 const [ready, setReady] = useState(false), [error, setError] = useState(''), [submitting, setSubmitting] = useState(false);
 async function start(direction) {
  const ticket = ++request.current;
  setReady(false); setError(''); setPicture(null);
  try {
   if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS and a browser with camera support.');
   const stream = await camera.current.open(direction);
   if (!stream || !active.current || request.current !== ticket) return;
   video.current.srcObject = stream;
   await video.current.play();
  } catch (e) {
   if (!active.current || request.current !== ticket) return;
   camera.current.stop();
   setError(e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in your browser, then try again.' : e.name === 'NotFoundError' ? 'No camera was found on this device.' : e.name === 'NotReadableError' ? 'The camera is busy. Close other camera apps and try again.' : e.message || 'Unable to open the camera. Please try again.');
  }
 }
 useEffect(() => {
  active.current = true;
  camera.current = createCameraSession(constraints => navigator.mediaDevices.getUserMedia(constraints));
  const previousFocus = document.activeElement;
  dialog.current.showModal();
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  const stop = () => { request.current++; camera.current.stop(); setReady(false); };
  const visibility = () => { if (document.hidden) stop(); };
  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', visibility);
  start('environment');
  return () => {
   active.current = false; stop();
   window.removeEventListener('pagehide', stop);
   document.removeEventListener('visibilitychange', visibility);
   document.body.style.overflow = previousOverflow;
   previousFocus?.focus();
  };
 }, []);
 function capture() {
  const source = video.current;
  if (!ready || !source?.videoWidth || !source.videoHeight) return;
  const scale = Math.min(1, 320 / source.videoWidth, 640 / source.videoHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(source.videoHeight * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  setPicture(canvas.toDataURL('image/jpeg', .82));
  camera.current.stop(); setReady(false);
 }
 async function submit() {
  if (submitting || !picture) return;
  setSubmitting(true); setError('');
  try { await onSubmit(picture); }
  catch (e) { if (active.current) setError(e.message); }
  finally { if (active.current) setSubmitting(false); }
 }
 return <dialog ref={dialog} className="camera-modal" aria-labelledby="camera-title" onCancel={e => { e.preventDefault(); onCancel(); }} onClick={e => { if (e.target === dialog.current) onCancel(); }}>
  <div className="camera-content">
   <span className="right-now-label">Right Now</span>
   <h2 id="camera-title">Capture a moment</h2>
   <p>Capture a moment from your world. Receive one from someone else&apos;s.</p>
   <p>You can only upload live moments from the camera.</p>
   <div className="camera-preview">
    <video ref={video} autoPlay playsInline muted hidden={!!picture} onLoadedData={() => setReady(!!video.current?.srcObject?.getVideoTracks().some(track => track.readyState === 'live'))} />
    {picture && <img src={picture} alt="Your captured moment" />}
   </div>
   <p className="camera-status" role="status">{error || (submitting ? 'Sending your moment...' : picture ? 'A little piece of your world, ready to share.' : ready ? 'Take a picture of the world around you.' : 'Waiting for your camera. Allow access if prompted.')}</p>
   <div className="camera-actions">
    {picture ? <><button type="button" disabled={submitting} onClick={() => start(facing)}>Retake</button><button type="button" disabled={submitting} onClick={submit}>Submit moment</button></> : <><button type="button" onClick={() => { const next = facing === 'environment' ? 'user' : 'environment'; setFacing(next); start(next); }}>Use {facing === 'environment' ? 'front' : 'rear'} camera</button><button type="button" disabled={!ready} onClick={capture}>Capture</button>{!ready && <button type="button" onClick={() => start(facing)}>Retry camera</button>}</>}
    <button type="button" onClick={onCancel}>Cancel</button>
   </div>
  </div>
 </dialog>;
}
