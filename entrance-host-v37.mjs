// Gateway is still one of the native Theatre scenes. The canvas is part of the
// active exposure, so a film-strip cut moves the real image, rather than
// switching an independent iframe on top of the cut.
const audit=window.entranceHomepageAudit={renderer:'v37-polished',phase:'poster',events:[],ready:false,active:false,mounts:0,loads:0};
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const coarse=matchMedia('(pointer: coarse)');
const forceStatic=new URLSearchParams(location.search).get('entrance')==='static';
let layer,renderer,pendingAbort=null,loading=false,failed=false,loadTimer=0,idleHandle=0,releaseTimer=0,scheduled=false,lastPointer=0,lastRole='',lastActivity='';
function restricted(){return forceStatic||!!navigator.connection?.saveData||!!(navigator.deviceMemory&&navigator.deviceMemory<=2)}
function gateway(pane){return !!pane?.querySelector('img[src*="Background_019_001."]')}
function state(){
 const main=document.querySelector('main[data-page="theatre"]'),projection=main?.querySelector('.projection');
 const current=projection?.querySelector(':scope > .exposure.current');
 const previous=projection&&[...projection.querySelectorAll(':scope > .exposure:not(.current)')].find(gateway);
 return {main,projection,current,previous,matching:gateway(current),fast:main?.dataset.mode==='fast',motion:!reduced.matches&&!coarse.matches&&main?.dataset.motion==='on'&&!main?.querySelector('dialog[open],.collection')};
}
function clearStart(){if(loadTimer){clearTimeout(loadTimer);loadTimer=0}if(idleHandle&&window.cancelIdleCallback){cancelIdleCallback(idleHandle);idleHandle=0}}
function queueLoad(){
 if(loadTimer||idleHandle||loading||renderer||failed)return;
 // Native controls, text, and the exact CG have priority over decode work.
 loadTimer=setTimeout(()=>{loadTimer=0;if(window.requestIdleCallback)idleHandle=requestIdleCallback(()=>{idleHandle=0;start()}, {timeout:500});else start()},130);
}
function releaseLater(delay=45000){
 if(!renderer||releaseTimer)return;
 // Preserve instantaneous short film-strip returns, but don't keep a large
 // WebGL scene alive forever when the reader or another room is in use.
 releaseTimer=setTimeout(()=>{
  releaseTimer=0;const s=state();
  if(!s.matching&&!s.previous||s.fast||restricted()){
   renderer?.dispose();renderer=null;layer?.remove();layer=null;audit.ready=false;lastActivity='';audit.events.push('inactive scene released');schedule();
  }
 },delay);
}
function cancelRelease(){if(releaseTimer){clearTimeout(releaseTimer);releaseTimer=0}}
function failure(err){
 failed=true;pendingAbort?.abort();pendingAbort=null;loading=false;audit.ready=false;audit.phase='poster-fallback';audit.events.push('renderer failed; retained native Gateway CG: '+String(err?.message??err));renderer?.dispose();renderer=null;layer?.remove();layer=null;schedule();
}
async function start(){
 const s=state();if(!s.matching||s.fast||restricted()||document.hidden||loading||renderer||failed)return;
 loading=true;const jobAbort=pendingAbort=new AbortController();audit.phase='loading';audit.loads++;audit.events.push('physical V37 overview requested');
 layer=document.createElement('div');layer.className='entrance-scene-layer scene';layer.setAttribute('aria-hidden','true');layer.dataset.ready='false';
 s.current.append(layer);audit.mounts++;
 try{
  const module=await import('./entrance/v37/homepage-renderer.mjs');
  if(jobAbort.signal.aborted)throw new DOMException('Gateway load canceled','AbortError');
  renderer=await module.createEntranceRenderer(layer,{abortSignal:jobAbort.signal,coarse:coarse.matches||innerWidth<700,onFailure:failure,canRender:()=>layer?.isConnected&&state().matching&&!state().fast&&!restricted()&&!document.hidden,shouldCancel:()=>state().fast||restricted()||failed,onPhase:p=>{(audit.loadingPhases??=[]).push(p);void 0}});
  if(failed){renderer.dispose();renderer=null;return}
  if(jobAbort.signal.aborted)throw new DOMException('Gateway load canceled','AbortError');
  if(!document.hidden)await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(failed||!renderer)return;
  if(jobAbort.signal.aborted)throw new DOMException('Gateway load canceled','AbortError');
  loading=false;pendingAbort=null;audit.ready=true;audit.details=renderer.details();audit.events.push('actual first rendered frame');schedule();
 }catch(e){if(e?.name==='AbortError'){loading=false;pendingAbort=null;renderer?.dispose();renderer=null;layer?.remove();layer=null;audit.ready=false;audit.events.push('initial frame deferred while away');schedule()}else failure(e)}
}
function activity(visible,motion,outgoing){
 if(!renderer)return;const key=[visible,motion,outgoing].join();if(key===lastActivity)return;lastActivity=key;renderer.activity({visible,motion,outgoing});
}
function handleProjection(s,shown){
 const prior=document.querySelector('.projection[data-entrance-live="true"]');
 if(prior&&(!shown||prior!==s.projection))prior.dataset.entranceLive='false';
 if(shown&&s.projection?.dataset.entranceLive!=='true')s.projection.dataset.entranceLive='true';
}
function update(){
 scheduled=false;if(document.querySelector('astro-island[ssr]'))return;
 const s=state(),blocked=s.fast||restricted()||failed;
 if(blocked&&loading)pendingAbort?.abort();
 // The native Efficiency/save-data choice must release the costly scene too,
 // not just conceal it, so a low-resource device gets its GPU memory back.
 if(blocked&&renderer&&!loading){renderer.dispose();renderer=null;layer?.remove();layer=null;audit.ready=false;lastActivity='';audit.events.push('resource mode released scene')}
 const eligible=s.matching&&!blocked,outgoing=!eligible&&!blocked&&!!s.previous&&audit.ready;
 const pane=eligible?s.current:outgoing?s.previous:null;
 const role=eligible?'current':outgoing?'previous':'';
 audit.active=eligible&&!document.hidden;
 if(eligible&&!document.hidden){cancelRelease();if(!renderer&&!loading)queueLoad()}
 else clearStart();
 if(layer&&pane){
  if(layer.parentElement!==pane){pane.append(layer);audit.mounts++;if(renderer)renderer.refresh()}
  if(layer.dataset.ready!==String(audit.ready))layer.dataset.ready=String(audit.ready);
 }else if(layer?.isConnected)layer.remove();
 if(lastRole!==role){if(lastRole||role)audit.events.push('native exposure '+(role||'inactive'));lastRole=role}
 handleProjection(s,!!pane&&audit.ready&&layer?.dataset.suspended!=='true');
 activity(!!pane&&!document.hidden,eligible&&s.motion&&!document.hidden,outgoing);
 if(eligible)audit.phase=audit.ready?'native3d':'loading';
 else if(s.matching&&blocked)audit.phase='poster-fallback';
 else audit.phase='poster';
 if(audit.ready&&renderer){audit.details=renderer.details();audit.inspect=()=>renderer?.details()}
 if(!pane)releaseLater(s.main?45000:coarse.matches?6000:15000);
}
function schedule(){if(!scheduled){scheduled=true;queueMicrotask(update)}}
new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['ssr','src','data-page','data-mode','data-motion','data-cut','class','open','data-suspended']});
window.addEventListener('hashchange',schedule);document.addEventListener('visibilitychange',schedule);
reduced.addEventListener?.('change',schedule);coarse.addEventListener?.('change',schedule);navigator.connection?.addEventListener?.('change',schedule);
window.addEventListener('pointermove',e=>{
 if(!audit.active||!audit.ready||!state().motion||e.pointerType!=='mouse'||performance.now()-lastPointer<48)return;
 lastPointer=performance.now();
 // Don't drag the room behind the user's pointer while they work the controls.
 if(e.target?.closest?.('header,.playbill,dialog,.collection,.moth'))renderer?.pointer(0,0);
 else renderer?.pointer(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight);
},{passive:true});
document.addEventListener('pointerout',e=>{if(!e.relatedTarget)renderer?.pointer(0,0)},{passive:true});
schedule();
