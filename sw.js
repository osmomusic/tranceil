/* TranceIL service worker: offline shell, fresh HTML first */
const V='til-v12',SHELL=['./','index.html','content.json','fonts/noto-sans-hebrew-hebrew-wght-normal.woff2','fonts/noto-sans-hebrew-latin-wght-normal.woff2','fonts/outfit-latin-wght-normal.woff2','banner.webp','banner.jpg','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==location.origin)return;
 if(r.mode==='navigate'){const home=u.pathname.replace(/index\.html$/,'')===new URL('./',location).pathname;e.respondWith(fetch(r).then(x=>{if(home&&x.ok){const c=x.clone();caches.open(V).then(k=>k.put('index.html',c))}return x}).catch(()=>caches.match('index.html')));return}
 e.respondWith(caches.match(r).then(h=>{const n=fetch(r).then(x=>{if(x.ok){const c=x.clone();caches.open(V).then(k=>k.put(r,c))}return x}).catch(()=>h);return h||n}))});
