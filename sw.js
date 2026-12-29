const CACHE='ihero-v25';
const FILES=['./','index.html','app.js','parse.js','setlists.js','manifest.json','icon-180.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>(n.startsWith('fretlight-')||n.startsWith('ihero-'))&&n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
/* newest file when online, saved copy when offline or slow, so an update only needs the files that changed */
self.addEventListener('fetch',e=>{
  if (e.request.method!=='GET' || !e.request.url.startsWith(self.location.origin)) return;
  const saved=()=>caches.match(e.request,{ignoreSearch:true});
  const fresh=fetch(e.request.url,{cache:'no-cache'}).then(async r=>{
    if (!r.ok) return (await saved())||r;
    const copy=r.clone(); await (await caches.open(CACHE)).put(e.request,copy); return r;
  });
  e.waitUntil(fresh.catch(()=>{}));
  const slow=new Promise(ok=>setTimeout(ok,2500)).then(saved);
  e.respondWith(Promise.race([fresh,slow.then(r=>r||fresh)]).catch(async()=>(await saved())||Response.error()));
});
