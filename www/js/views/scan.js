// Leitura de QR code pela câmera (BarcodeDetector nativo ou jsQR).
import { $, html, toast, loadScript } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, { nav }) {
  el.innerHTML = html`${pageHead('Ler QR code da sala', 'Aponte a câmera para o QR code fixado na sala.')}
    <div class="scan-box card"><video id="v" playsinline muted></video><canvas id="c" hidden></canvas><div class="scan-frame" aria-hidden="true"></div></div>
    <p id="msg" class="muted">Iniciando câmera…</p>
    <details class="card"><summary>Digitar o código manualmente</summary>
      <form id="f" class="row"><input name="t" placeholder="Código do QR (ou link)" required><button class="btn">Abrir</button></form></details>`;
  const go = (text) => {
    const m = String(text).match(/qr\/([a-f0-9]{8,})/i) || String(text).match(/^([a-f0-9]{8,})$/i);
    if (!m) { toast('QR code não reconhecido.', 'error'); return false; }
    stop(); nav('/qr/' + m[1]); return true;
  };
  $('#f', el).onsubmit = (e) => { e.preventDefault(); go(e.target.t.value.trim()); };
  let stream, raf, stopped = false;
  const stop = () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  window.addEventListener('hashchange', stop, { once: true });
  const video = $('#v', el);
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = stream; await video.play();
    $('#msg', el).textContent = 'Procurando QR code…';
  } catch {
    $('#msg', el).textContent = 'Não foi possível acessar a câmera. Permita o acesso ou digite o código.'; return;
  }
  let detector = null;
  if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch {} }
  if (!detector) await loadScript('js/vendor/jsQR.js');
  const canvas = $('#c', el), g = canvas.getContext('2d', { willReadFrequently: true });
  const tick = async () => {
    if (stopped) return;
    if (video.readyState >= 2) {
      try {
        if (detector) { const r = await detector.detect(video); if (r[0] && go(r[0].rawValue)) return; }
        else {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight; g.drawImage(video, 0, 0);
          const r = window.jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
          if (r && go(r.data)) return;
        }
      } catch {}
    }
    raf = requestAnimationFrame(tick);
  };
  tick();
}
