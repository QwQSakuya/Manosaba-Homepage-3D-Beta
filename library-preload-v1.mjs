// Warming the existing library's HTTP cache, not a second renderer, iframe,
// service worker, or a replacement library. Uses only exact startup URLs from
// the current immutable release audit; no story/audio/book-interaction assets.
export function startLibraryPreload({
  onStatus=()=>{}, initialDelayMS=1250,
  libraryBase='/Manosaba-Library-3D-Beta/',
  geometryTier=null, manifestURL=new URL('./library-preload-manifest-v1.json',import.meta.url),
}={}) {
  const base=new URL(libraryBase,location.origin);
  if(base.origin!==location.origin||!base.pathname.endsWith('/'))throw new Error('Library preload requires a same-origin directory');
  const touch=/iPad|iPhone|iPod|Android/i.test(navigator.userAgent)||(navigator.maxTouchPoints>0&&/Macintosh/i.test(navigator.userAgent));
  const tier=geometryTier==='mobile'?'mobile':geometryTier==='general'?'general':touch?'mobile':'general';
  const net=()=>navigator.connection;
  const disabled=()=>!!(navigator.onLine===false||net()?.saveData||navigator.deviceMemory&&navigator.deviceMemory<=2||['slow-2g','2g'].includes(net()?.effectiveType));
  const slow=()=>net()?.effectiveType==='3g'||(net()?.downlink>0&&net().downlink<2);
  const fast=()=>net()?.type==='wifi'||net()?.type==='ethernet'||(tier==='general'&&net()?.effectiveType==='4g'&&net()?.downlink>=8);
  const maxBudget=()=>disabled()?0:slow()?(urgent?20:8)*1024*1024:urgent||fast()?140*1024*1024:(tier==='mobile'?65:108)*1024*1024;
  // JS/config first, then the single expensive geometry buffer, surface maps,
  // actual lightmaps, and exact 406-volume atlas/deferred setup payloads.
  const order={'metadata / other':0,'JS / decoders':0,'GLTF manifest':1,'geometry buffers':2,'overview textures':3,'actual lightmaps':4,'native colour LUT':5,'file atlases':6,'archive atlases':6,'spine repair':6,'fonts':7};
  let started=false, urgent=false, paused=false, departing=false, stopped=false, timer=0,idleID=0,manifestJob=null, loaded=false, rows=[],done=0,failed=0,bytes=0,wastedBytes=0,wireBytes=0,total=0,totalBytes=0,failuresInRow=0,unavailable=false;
  let note='idle';const active=new Map(), retries=new Map();
  function status(){return {phase:note,tier,started,urgent,paused,departing,stopped,completed:done,failed,planned:total,completedBytes:bytes,plannedBytes:totalBytes,networkBytes:wireBytes,abortedOrFailedBytes:wastedBytes,budgetBytes:maxBudget(),inFlight:active.size,remaining:rows.length};}
  function report(phase){note=phase;try{onStatus(status())}catch{}}
  function clearSchedule(){if(timer)clearTimeout(timer);if(idleID&&window.cancelIdleCallback)cancelIdleCallback(idleID);timer=idleID=0;}
  function canRun(){return started&&!stopped&&!paused&&!departing&&!document.hidden&&!disabled()&&!unavailable;}
  function allowedURL(s){
    const u=new URL(s,base);
    if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)||! /\.(?:json|m?js|wasm|bin|gltf|ktx2|png|jpe?g|webp|woff2|css)$/i.test(u.pathname))return null;
    return u.href;
  }
  function schedule(delay=0){if(timer||idleID||!canRun())return;
    timer=setTimeout(()=>{timer=0;if(!canRun())return;if(window.requestIdleCallback&&!urgent)idleID=requestIdleCallback(()=>{idleID=0;pump()},{timeout:1500});else pump()},delay);
  }
  async function loadManifest(){
    if(manifestJob||loaded||!canRun())return;
    manifestJob=new AbortController();
    const job=manifestJob;
    try {
      const u=new URL(manifestURL,location.href);if(u.origin!==location.origin)throw new Error('preload manifest is cross-origin');
      const res=await fetch(u.href,{cache:'default',priority:'low',signal:job.signal});
      if(!res.ok)throw new Error('preload manifest unavailable');
      const m=await res.json(), source=[...m.common,...m[tier]];
      const seen=new Set();
      rows=source.map(([path,size,category],i)=>({url:allowedURL(path),size,category,i})).filter(x=>x.url&&Number.isSafeInteger(x.size)&&x.size>0&&order[x.category]!==undefined&&!seen.has(x.url)&&seen.add(x.url));
      rows.sort((a,b)=>order[a.category]-order[b.category]||a.i-b.i);
      total=rows.length;totalBytes=rows.reduce((n,r)=>n+r.size,0);loaded=true;
      report('warming');
    }catch(e){if(!job.signal.aborted){stopped=true;report('manifest-unavailable')}}finally{if(manifestJob===job)manifestJob=null;schedule();}
  }
  function consumed(){return bytes+wastedBytes+[...active.values()].reduce((n,x)=>n+x.row.size,0)}
  async function warm(row, controller) {
    let actual=0, complete=false;
    try{
      const begin=performance.now();
      const r=await fetch(row.url,{cache:'default',credentials:'same-origin',priority:urgent?'auto':'low',signal:controller.signal});
      if(!r.ok||!r.body)throw new Error(r.status===404?'asset-not-found':'asset unavailable');
      const reader=r.body.getReader();
      try{for(;;){const part=await reader.read();if(part.done)break;actual+=part.value.byteLength}}finally{reader.releaseLock()}
      if(actual!==row.size)throw new Error('release asset size changed');
      complete=true;done++;bytes+=actual;failuresInRow=0;
      const rt=performance.getEntriesByName(row.url).filter(x=>x.entryType==='resource'&&x.startTime>=begin-1).at(-1);
      if(rt)wireBytes+=rt.transferSize||0;
    }catch(e){
      wastedBytes+=actual;
      if(!controller.signal.aborted){failuresInRow++;const n=(retries.get(row.url)||0)+1;retries.set(row.url,n);if(n<2&&e.message!=='asset-not-found'&&e.message!=='release asset size changed')rows.push(row);else failed++;if(failuresInRow>=4){unavailable=true;report('network-unavailable')}}
      else if(!stopped)rows.unshift(row)
    }finally{
      active.delete(row.url);if(!stopped&&!departing&&!paused&&!unavailable)report(complete?'warming':'waiting');
      schedule(urgent?0:90)
    }
  }
  function pump(){
    if(!canRun())return;
    if(!loaded){loadManifest();return}
    if(!rows.length&&!active.size){report(failed?'partial':'warm-complete');return}
    // Two parallel streams on capable devices only. Low priority, no GPU load.
    const concurrency=urgent&&!slow()?2:1;
    while(active.size<concurrency){
      const left=maxBudget()-consumed();
      const idx=rows.findIndex(row=>row.size<=left);
      if(idx<0){if(!active.size)report('budget-reached');return}
      const [row]=rows.splice(idx,1),controller=new AbortController();
      active.set(row.url,{controller,row});
      report('warming');warm(row,controller)
    }
  }
  function cancelPending(){
    clearSchedule();manifestJob?.abort();
    // AbortController causes unfinished exact asset to be queued for a later
    // resume. Completed entries remain in Chromium/Safari's normal HTTP cache.
    for(const j of active.values())j.controller.abort()
  }
  function start(){if(stopped||started)return;started=true;report(disabled()?'data-saver':'waiting-for-idle');schedule(Math.max(0,initialDelayMS));}
  function prioritize(){if(stopped||departing)return;if(urgent){if(canRun())schedule();return}started=true;const first=!urgent;urgent=true;departing=false;if(first&&unavailable){unavailable=false;failuresInRow=0;}report(disabled()?'data-saver':'priority');clearSchedule();schedule()}
  function pause({abortInflight=true}={}){if(stopped)return;paused=true;clearSchedule();if(abortInflight)cancelPending();report('paused')}
  function resume(){if(stopped||(!paused&&!departing))return;paused=false;departing=false;report(disabled()?'data-saver':'resuming');schedule()}
  function depart(){if(stopped)return;departing=true;cancelPending();report('departing')}
  function abort(){stopped=true;cancelPending();report('stopped');document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pagehide);window.removeEventListener('pageshow',pageshow);window.removeEventListener('online',network);window.removeEventListener('offline',network);net()?.removeEventListener?.('change',network)}
  function visibility(){if(document.hidden){cancelPending();if(started&&!stopped)report('hidden')}else if(canRun())schedule()}
  function network(){if(disabled()){cancelPending();report('data-saver')}else{unavailable=false;failuresInRow=0;if(consumed()>maxBudget()&&active.size)cancelPending();if(canRun()){report('resuming');schedule()}}}
  function pagehide(){depart()}
  function pageshow(e){if(e.persisted&&started&&!stopped){departing=false;if(!paused)schedule()}}
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pagehide);window.addEventListener('pageshow',pageshow);window.addEventListener('online',network);window.addEventListener('offline',network);net()?.addEventListener?.('change',network);
  return {start,prioritize,pause,resume,depart,abort,status};
}
