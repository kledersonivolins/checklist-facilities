// Service worker: guarda o app no aparelho para abrir sem internet (versão web/PWA).
// Dados e fotos ficam no IndexedDB (fila offline); aqui só os arquivos do app.
const VERSION = 'cf-v1';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'img/icon.svg', 'img/icon-192.png',
  'js/app.js', 'js/api.js', 'js/config.js', 'js/util.js', 'js/idb.js', 'js/logic.js', 'js/photo.js', 'js/signature.js', 'js/export.js',
  'js/backend/demo.js', 'js/backend/supabase.js', 'js/vendor/supabase.js', 'js/vendor/capacitor.js', 'js/vendor/qrcode.js', 'js/vendor/jsQR.js',
  'js/vendor/jspdf.umd.min.js', 'js/vendor/jspdf.plugin.autotable.min.js', 'js/vendor/exceljs.min.js',
  'js/views/common.js', 'js/views/login.js', 'js/views/consent.js', 'js/views/home.js', 'js/views/checklist.js', 'js/views/grid.js',
  'js/views/grid-model.js', 'js/views/pendencies.js', 'js/views/reports.js', 'js/views/notifications.js', 'js/views/sync.js', 'js/views/scan.js',
  'js/views/admin-rooms.js', 'js/views/admin-items.js', 'js/views/admin-users.js', 'js/views/admin-misc.js', 'js/views/platform.js',
  'termos.html', 'privacidade.html',
];
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // rede primeiro (pega atualizações); sem rede, usa a cópia guardada
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.openWindow('./#/notifications')); });
