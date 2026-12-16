// Assinatura na tela (dedo, caneta ou mouse) com Pointer Events.
export function signaturePad(canvas) {
  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  const g = canvas.getContext('2d');
  let drawing = false, empty = true, last = null;
  function resize() {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * ratio; canvas.height = r.height * ratio;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, r.width, r.height);
    g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#13233f';
    empty = true;
  }
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); g.beginPath(); g.arc(last.x, last.y, 1.1, 0, 7); g.fillStyle = '#13233f'; g.fill(); empty = false; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = pos(e); g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(p.x, p.y); g.stroke(); last = p; empty = false;
  });
  const stop = () => { drawing = false; };
  canvas.addEventListener('pointerup', stop); canvas.addEventListener('pointercancel', stop);
  requestAnimationFrame(resize);
  return { clear: resize, isEmpty: () => empty, toDataURL: () => canvas.toDataURL('image/png') };
}
