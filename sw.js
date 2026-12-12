// Atlas release assets only. Never cache authenticated data or external chart requests.
const VERSION='0.2.0',CACHE='atlas-release-'+VERSION;
const ROOT=new URL('./',self.location.href).href,HTML=new URL('index.html',ROOT).href;
const ECHARTS='https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js';
const ASSETS=['manifest.webmanifest','icon-192.png','icon-512.png'].map(p=>new URL(p,ROOT).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  try{
    const html=await fetch(HTML,{cache:'reload'});
    if(!html.ok||!(await html.clone().text()).includes('<meta name="atlas-version" content="'+VERSION+'">'))throw Error('Release HTML does not match worker');
    await cache.put(HTML,html);
    for(const url of ASSETS){const response=await fetch(url,{cache:'reload'});if(!response.ok)throw Error('Incomplete release');await cache.put(url,response)}
    const engine=await fetch(ECHARTS,{cache:'reload',mode:'cors',integrity:'sha384-pPi0zxBAoDu6+JXW/C68UZLvBUUtU+7zonhif43rqj7pxsGyqyqzcian2Rj37Rss'});
    if(!engine.ok)throw Error('Chart engine unavailable');await cache.put(ECHARTS,engine);
  }catch(error){await caches.delete(CACHE);throw error}
})()));
self.addEventListener('message',event=>{if(event.data?.type==='ATLAS_ACTIVATE')event.waitUntil(self.skipWaiting());else if(event.data?.type==='ATLAS_VERSION')event.ports[0]?.postMessage({version:VERSION})});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  // Keep the previous complete release; never touch financial data or other apps.
  const keys=(await caches.keys()).filter(k=>k.startsWith('atlas-release-')||k.startsWith('atlas-embed-lab-'));
  const previous=keys.filter(k=>k!==CACHE).at(-1);
  await Promise.all(keys.filter(k=>k!==CACHE&&k!==previous).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const r=event.request;if(r.method!=='GET')return;
  const url=new URL(r.url);
  const root=new URL(ROOT);
  const navigation=r.mode==='navigate'&&url.origin===root.origin&&(url.pathname===root.pathname||url.pathname===new URL(HTML).pathname);
  if(!navigation&&!ASSETS.includes(r.url)&&r.url!==ECHARTS)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE),key=navigation?HTML:r.url;
    const hit=await cache.match(key);if(hit)return hit;
    // Never serve a mismatched HTML release through this worker.
    const response=await fetch(key,{cache:'no-store'});
    if(navigation&&(!response.ok||!(await response.clone().text()).includes('<meta name="atlas-version" content="'+VERSION+'">')))return Response.error();
    return response;
  })());
});
