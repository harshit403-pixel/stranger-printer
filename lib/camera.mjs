// A late permission response must never leave a camera running after dismissal.
export function createCameraSession(getUserMedia) {
 let version = 0, stream = null;
 function stop() {
  version++;
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
 }
 return {
  stop,
  async open(facingMode) {
   stop();
   const request = version;
   const next = await getUserMedia({ audio: false, video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 640 } } });
   if (request !== version) { next.getTracks().forEach(track => track.stop()); return null; }
   stream = next;
   return stream;
  },
 };
}

export function momentMessage(capturedAt, now = Date.now()) {
 const captured = Date.parse(capturedAt);
 if (!Number.isFinite(captured)) return "A real moment from a stranger's life.";
 const minutes = Math.floor(Math.max(0, now - captured) / 60000);
 if (minutes < 1) return 'A stranger captured this moment just now.';
 const [amount, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
 return `A stranger captured this moment ${amount} ${unit}${amount === 1 ? '' : 's'} ago.`;
}
