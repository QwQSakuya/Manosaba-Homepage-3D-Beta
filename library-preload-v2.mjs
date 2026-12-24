// Same-origin, revision-bound CacheStorage warming for Manosaba's library.
// No hidden renderer, no HTML/Reader/audio caching, no navigation delay.
// The sibling library worker is a strict, fail-open reader of verified data.
const PREFIX='manosaba-library-startup-cache-v2-', MiB=1024*1024;
const order={'metadata / other':0,'JS / decoders':0,'GLTF manifest':1,'geometry buffers':2,'overview textures':3,'actual lightmaps':4,'native colour LUT':5,'file atlases':6,'archive atlases':6,'spine repair':6,'fonts':7};
const assetRE=/\.(?:json|m?js|wasm|bin|gltf|ktx2|png|jpe?g|webp|woff2|css)$/i;
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
export function startLibraryPreload({onStatus=()=>{},initialDelayMS=1250,libraryBase='/Manosaba-Library-3D-Beta/',geometryTier=null}={}){
  const base=new URL(libraryBase,location.origin);
  if(base.origin!==location.origin||!base.pathname.endsWith('/')||base.search||base.hash)throw new Error('Library preload requires a same-origin library directory');
  const workerURL=new URL('library-startup-cache-worker-v2.js',base).href,manifestURL=new URL('library-startup-cache-manifest-v2.json',base).href;
  const touch=/iPad|iPhone|iPod|Android/i.test(navigator.userAgent)||(navigator.maxTouchPoints>0&&/Macintosh/i.test(navigator.userAgent));
  const tier=geometryTier==='mobile'?'mobile':geometryTier==='general'?'general':touch?'mobile':'general';
  const net=()=>navigator.connection;
  const disabled=()=>!!(navigator.onLine===false||net()?.saveData||navigator.deviceMemory&&navigator.deviceMemory<=2||['slow-2g','2g'].includes(net()?.effectiveType));
  const slow=()=>net()?.effectiveType==='3g'||(net()?.downlink>0&&net().downlink<2);
  const fast=()=>net()?.type==='wifi'||net()?.type==='ethernet'||(tier==='general'&&net()?.effectiveType==='4g'&&net()?.downlink>=8);
  let started=false,urgent=false,paused=false,departing=false,stopped=false,unavailable=false,loaded=false,phase='idle';
  let timer=0,idleID=0,prepareJob=null,rows=[],revision=null,ttlMS=0,cache=null,cacheName=null,workerReady=false,storageCap=140*MiB;
  let planned=0,plannedBytes=0,done=0,completedBytes=0,failed=0,cacheHits=0,stored=0,attemptedBytes=0,networkBytes=0,abortedOrFailedBytes=0,failuresInRow=0;
  const active=new Map(), retries=new Map();
  const budget=()=>Math.min(storageCap,disabled()?0:slow()?(urgent?20:8)*MiB:urgent||fast()?140*MiB:(tier==='mobile'?65:108)*MiB);
  const reserved=()=>[...active.values()].reduce((n,j)=>n+(j.charged?0:j.row.size),0);
  const consumed=()=>attemptedBytes+reserved();
  function status(){return {phase,tier,started,urgent,paused,departing,stopped,workerReady,revision,cacheName,completed:done,failed,planned,completedBytes,plannedBytes,cacheHits,verifiedStored:stored,attemptedBytes,networkBytes,abortedOrFailedBytes,budgetBytes:budget(),storageBudgetBytes:storageCap,inFlight:active.size,remaining:rows.length}}
  function report(x){phase=x;try{onStatus(status())}catch{}}
  function clearSchedule(){if(timer)clearTimeout(timer);if(idleID&&window.cancelIdleCallback)cancelIdleCallback(idleID);timer=idleID=0}
  function canRun(){return started&&!stopped&&!paused&&!departing&&!document.hidden&&!disabled()&&!unavailable}
  function schedule(delay=0){if(timer||idleID||!canRun())return;timer=setTimeout(()=>{timer=0;if(!canRun())return;if(window.requestIdleCallback&&!urgent)idleID=requestIdleCallback(()=>{idleID=0;pump()},{timeout:1500});else pump()},delay)}
  function allowedURL(s){const u=new URL(s,base);if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)||u.hash||!assetRE.test(u.pathname))return null;return u.href}
  function metaURL(url){const u=new URL('__manosaba-startup-cache-meta-v2__',base);u.searchParams.set('asset',url);return u.href}
  function fresh(m,integrity){const now=Date.now();return m?.revision===revision&&m.integrity===integrity&&Number.isFinite(m.storedAt)&&m.storedAt<=now+60000&&now-m.storedAt<ttlMS}
  async function verifiedHit(row){
    const key=metaURL(row.url),meta=await cache.match(key,{ignoreVary:true});
    if(meta){
      const m=await meta.json().catch(()=>null);
      if(fresh(m,row.integrity)){const r=await cache.match(row.url,{ignoreVary:true});if(r?.ok){try{await r.body?.cancel()}catch{}return true}}
      await cache.delete(key,{ignoreVary:true});await cache.delete(row.url,{ignoreVary:true});
    }
    return false
  }
  async function hello(worker,signal){
    if(!worker||worker.state!=='activated'||signal.aborted)return false;
    return new Promise(resolve=>{
      let channel,timeout;
      function finish(ok){clearTimeout(timeout);signal.removeEventListener('abort',cancel);channel?.port1.close();resolve(ok)}
      function cancel(){finish(false)}
      try{
        channel=new MessageChannel();channel.port1.onmessage=e=>finish(e.data?.type==='manosaba-startup-cache-ready'&&e.data.revision===revision&&e.data.scope===base.href&&e.data.ttlMS===ttlMS);
        signal.addEventListener('abort',cancel,{once:true});timeout=setTimeout(cancel,500);worker.postMessage({type:'manosaba-startup-cache-hello'},[channel.port2])
      }catch{finish(false)}
    })
  }
  async function registerWorker(signal){
    const existing=await navigator.serviceWorker.getRegistration(base.href);
    if(existing?.scope===base.href){
      const workers=[existing.active,existing.waiting,existing.installing].filter(Boolean);
      if(workers.some(w=>w.scriptURL!==workerURL))throw new Error('Existing distinct library service worker');
    }
    const reg=await navigator.serviceWorker.register(workerURL,{scope:base.pathname,updateViaCache:'none'});
    if(reg.scope!==base.href)throw new Error('Service worker scope mismatch');
    const end=performance.now()+12000;
    while(!signal.aborted&&performance.now()<end){if(await hello(reg.active,signal))return true;await new Promise(r=>setTimeout(r,150))}
    throw new Error('Library cache worker not active for this revision')
  }
  async function prepare(){
    if(prepareJob||loaded||!canRun())return;
    const job=prepareJob=new AbortController(),signal=job.signal;report('preparing-cache');
    try{
      if(!isSecureContext||!navigator.serviceWorker||!window.caches||!crypto.subtle)throw new Error('Secure CacheStorage not available');
      const res=await fetch(manifestURL,{cache:'no-store',credentials:'same-origin',priority:'low',signal});
      if(!res.ok)throw new Error('Startup manifest unavailable');
      const m=await res.json(),{revision:rev,...payload}=m;
      if(m.schema!==2||! /^[0-9a-f]{64}$/.test(rev)||! Number.isSafeInteger(m.ttlMS)||m.ttlMS<60000||m.ttlMS>3600000)throw new Error('Startup manifest identity invalid');
      const computed=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))));
      if(computed!==rev)throw new Error('Startup manifest digest mismatch');
      // Some older/private browser implementations may expose fetch but not
      // Request.integrity. Never cache unverifiable bytes on those devices.
      const testIntegrity=m.common?.[0]?.[3];
      if(typeof testIntegrity!=='string'||new Request(manifestURL,{integrity:testIntegrity}).integrity!==testIntegrity)throw new Error('Native integrity verification unavailable');
      revision=rev;ttlMS=m.ttlMS;cacheName=PREFIX+revision;
      if(!await registerWorker(signal))throw new Error('Library cache worker unavailable');
      if(signal.aborted)throw new DOMException('Preload paused','AbortError');
      workerReady=true;cache=await caches.open(cacheName);
      try{
        const est=await navigator.storage?.estimate?.();
        if(Number.isFinite(est?.quota)&&Number.isFinite(est?.usage))storageCap=Math.min(140*MiB,Math.max(0,Math.floor((est.quota-est.usage-32*MiB)*.8)));
      }catch{}
      const seen=new Set();
      rows=[...m.common,...m[tier]].map(([path,size,category,integrity],i)=>({url:allowedURL(path),size,category,integrity,i})).filter(x=>x.url&&Number.isSafeInteger(x.size)&&x.size>0&&order[x.category]!==undefined&&/^sha256-[A-Za-z0-9+/]{43}=$/.test(x.integrity)&&!seen.has(x.url)&&seen.add(x.url));
      rows.sort((a,b)=>order[a.category]-order[b.category]||a.i-b.i);planned=rows.length;plannedBytes=rows.reduce((n,r)=>n+r.size,0);loaded=true;report(storageCap>0?'warming':'storage-budget-reached');
    }catch(e){if(!signal.aborted){unavailable=true;report('cache-unavailable')}}finally{if(prepareJob===job)prepareJob=null;schedule()}
  }
  async function networkWarm(j){
    const {row,controller}=j,signal=controller.signal;
    if(signal.aborted)throw signal.reason;
    if(await verifiedHit(row)){cacheHits++;return true}
    if(signal.aborted)throw signal.reason;
    // Charge the whole asset before network dispatch, even if later aborted.
    // Native SRI verifies the decoded bytes inside fetch without copying a
    // 40/64MB ArrayBuffer into JS. CacheStorage is explicit; no HTTP cache
    // freshness/eviction assumption (and no stale request-cache override).
    if(attemptedBytes+row.size>budget())return false;
    attemptedBytes+=row.size;j.charged=true;
    const begin=performance.now();
    const r=await fetch(row.url,{cache:'no-store',mode:'same-origin',credentials:'same-origin',priority:urgent?'auto':'low',integrity:row.integrity,signal});
    if(!r.ok||!r.body)throw new Error(r.status===404?'asset-not-found':'asset unavailable');
    await cache.put(row.url,r);
    // If fetch/put completed before pause/departure, preserve the verified
    // response; only its tiny metadata write remains and no network is needed.
    await cache.put(metaURL(row.url),new Response(JSON.stringify({revision,integrity:row.integrity,storedAt:Date.now()}),{headers:{'Content-Type':'application/json'}}));
    const rt=performance.getEntriesByName(row.url).filter(x=>x.entryType==='resource'&&x.startTime>=begin-1).at(-1);if(rt)networkBytes+=rt.transferSize||0;
    stored++;return true
  }
  async function warm(j){
    const {row,controller}=j,signal=controller.signal;
    let complete=false;
    try{
      // Web Locks is optional. A second tab cannot race the same verified
      // asset on supporting browsers; a waiting lock is abortable.
      const action=()=>networkWarm(j);
      const ok=navigator.locks?.request?await navigator.locks.request(cacheName+':'+row.url,{signal},action):await action();
      if(!ok){rows.push(row);return}
      complete=true;done++;completedBytes+=row.size;failuresInRow=0
    }catch(e){
      if(j.charged)abortedOrFailedBytes+=row.size;
      // Never retain unverified data / dangling metadata after a failed write.
      if(j.charged){try{await cache.delete(row.url,{ignoreVary:true});await cache.delete(metaURL(row.url),{ignoreVary:true})}catch{}}
      if(signal.aborted){if(!stopped)rows.unshift(row)}
      else if(e?.name==='QuotaExceededError'||e?.name==='SecurityError'){unavailable=true;report('storage-unavailable');failed++}
      else{const n=(retries.get(row.url)||0)+1;retries.set(row.url,n);failuresInRow++;if(n<2&&e?.message!=='asset-not-found')rows.push(row);else failed++;if(failuresInRow>=4){unavailable=true;report('network-unavailable')}}
    }finally{active.delete(row.url);if(!stopped&&!departing&&!paused&&!unavailable)report(complete?'warming':'waiting');schedule(urgent?0:90)}
  }
  function pump(){
    if(!canRun())return;if(!loaded){prepare();return}
    if(!rows.length&&!active.size){report(failed?'partial':'warm-complete');return}
    const concurrency=urgent&&!slow()?2:1;
    while(active.size<concurrency){
      const left=budget()-consumed(),idx=rows.findIndex(row=>row.size<=left);
      if(idx<0){if(!active.size)report('budget-reached');return}
      const [row]=rows.splice(idx,1),j={row,controller:new AbortController(),charged:false};active.set(row.url,j);report('warming');warm(j)
    }
  }
  function cancelPending(){clearSchedule();prepareJob?.abort();for(const j of active.values())j.controller.abort()}
  function start(){if(stopped||started)return;started=true;report(disabled()?'data-saver':'waiting-for-idle');schedule(Math.max(0,initialDelayMS))}
  function prioritize(){if(stopped||departing)return;if(urgent){if(canRun())schedule();return}started=true;urgent=true;report(disabled()?'data-saver':'priority');clearSchedule();schedule()}
  function pause({abortInflight=true}={}){if(stopped)return;paused=true;clearSchedule();if(abortInflight)cancelPending();report('paused')}
  function resume(){if(stopped||(!paused&&!departing))return;paused=false;departing=false;report(disabled()?'data-saver':'resuming');schedule()}
  function depart(){if(stopped)return;departing=true;cancelPending();report('departing')}
  function abort(){stopped=true;cancelPending();report('stopped');document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pagehide);window.removeEventListener('pageshow',pageshow);window.removeEventListener('online',network);window.removeEventListener('offline',network);net()?.removeEventListener?.('change',network)}
  function visibility(){if(document.hidden){cancelPending();if(started&&!stopped)report('hidden')}else if(canRun())schedule()}
  function network(){if(disabled()){cancelPending();report('data-saver')}else{if(consumed()>budget()&&active.size)cancelPending();if(canRun()){report('resuming');schedule()}}}
  function pagehide(){depart()}
  function pageshow(e){if(e.persisted&&started&&!stopped){departing=false;if(!paused)schedule()}}
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pagehide);window.addEventListener('pageshow',pageshow);window.addEventListener('online',network);window.addEventListener('offline',network);net()?.addEventListener?.('change',network);
  return {start,prioritize,pause,resume,depart,abort,status}
}
