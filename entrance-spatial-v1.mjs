const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const coarse=matchMedia('(pointer: coarse)');
const forceStatic=new URLSearchParams(location.search).get('entrance')==='static';
const audit=window.entranceHomepageAudit={renderer:'v37-spatial-v1',phase:'poster',events:[],ready:false,active:false,mounts:0,loads:0,interaction:[]};
let layer,renderer,job,loadTimer=0,idleHandle=0,loading=false,failed=false,queued=false,navToken=0,navPending=false,navLeaf,navTimer,navURL;
const state=()=>{const main=document.querySelector('main[data-page="theatre"]'),theatre=main?.querySelector('.spatial-theatre'),projection=theatre?.querySelector('.projection'),pane=projection?.querySelector('.exposure.current');return {main,theatre,projection,pane,fast:main?.dataset.mode==='fast',motion:main?.dataset.motion==='on'&&!reduced.matches&&!main?.querySelector('dialog[open]')&&!main?.inert}};
const restricted=()=>forceStatic||!!navigator.connection?.saveData||!!(navigator.deviceMemory&&navigator.deviceMemory<=2);
const eligible=s=>!!(s.theatre&&s.pane&&!s.fast&&!restricted()&&!failed);
function mark(x){audit.interaction.push(x);if(audit.interaction.length>60)audit.interaction.shift()}
function clearStart(){if(loadTimer){clearTimeout(loadTimer);loadTimer=0}if(idleHandle&&window.cancelIdleCallback){cancelIdleCallback(idleHandle);idleHandle=0}}
function queueLoad(){if(loadTimer||idleHandle||loading||renderer||failed)return;loadTimer=setTimeout(()=>{loadTimer=0;if(window.requestIdleCallback)idleHandle=requestIdleCallback(()=>{idleHandle=0;start()},{timeout:500});else start()},120)}
function release(){job?.abort();job=null;renderer?.dispose();renderer=null;layer?.remove();layer=null;audit.ready=false;mark({event:'renderer released'});}
function fail(e){failed=true;loading=false;release();audit.phase='poster-fallback';audit.events.push('retained native entrance poster: '+String(e?.message??e));schedule()}
function updateDoor(p){const s=state(),a=s.theatre?.querySelector('.spatial-door-link');if(!a||!p)return;const r=s.theatre.getBoundingClientRect();a.style.setProperty('--door-x',Math.round(p.x-r.left)+'px');a.style.setProperty('--door-y',Math.round(p.y-r.top+2)+'px');audit.door=p}
function isMotion(){const s=state();return eligible(s)&&s.motion&&audit.ready&&!document.hidden&&!navPending}
function onDoor(){mark({event:'physical oak mesh ray hit',worldCamera:renderer?.details().camera});window.entranceSpatialNavigate(new URL('/Manosaba-Library-3D-Beta/',location.origin).href,{physical:true})}
function bindInput(canvas,owner){
 let drag=null,hoverAt=0;
 const hover=(x,y)=>{if(!renderer||!audit.ready)return;const hit=renderer.hitDoor(x,y);owner.dataset.doorHover=String(hit);const th=state().theatre;if(th)th.dataset.doorHover=String(hit)};
 canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0||!e.isPrimary||navPending)return;if(drag){drag=null;return}
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false};
  try{canvas.setPointerCapture(e.pointerId);canvas.focus({preventScroll:true})}catch{}e.preventDefault()
 });
 canvas.addEventListener('pointermove',e=>{
  if(drag?.id===e.pointerId){
   const r=canvas.getBoundingClientRect(),dx=e.clientX-drag.x,dy=e.clientY-drag.y;
   if(Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)>6)drag.moved=true;
   drag.x=e.clientX;drag.y=e.clientY;
   if(drag.moved&&isMotion()){owner.dataset.dragging='true';renderer.move(-dx/Math.min(r.width,850)*3.6,dy/Math.min(r.height,850)*10.5);e.preventDefault()}
  }else if(e.pointerType==='mouse'&&performance.now()-hoverAt>45){hoverAt=performance.now();hover(e.clientX,e.clientY)}
 });
 function end(e,cancel=false){if(drag?.id!==e.pointerId)return;const d=drag;drag=null;owner.dataset.dragging='false';try{if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId)}catch{}
  if(cancel)return;
  if(d.moved){mark({event:'physical drag',pointer:e.pointerType,dx:Math.round(e.clientX-d.startX),dy:Math.round(e.clientY-d.startY),target:renderer?.details().physicalTarget});return}
  if(renderer?.hitDoor(e.clientX,e.clientY))onDoor();
 }
 canvas.addEventListener('pointerup',e=>end(e));canvas.addEventListener('pointercancel',e=>end(e,true));canvas.addEventListener('lostpointercapture',e=>{if(drag?.id===e.pointerId){drag=null;owner.dataset.dragging='false'}});
 canvas.addEventListener('pointerleave',()=>{if(!drag){owner.dataset.doorHover='false';const th=state().theatre;if(th)th.dataset.doorHover='false'}});
 canvas.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey||!isMotion())return;e.preventDefault();const k=e.deltaMode===1?24:e.deltaMode===2?canvas.clientHeight:1;renderer.move(e.deltaX*k*.0035,-e.deltaY*k*.009);mark({event:'physical wheel',dx:Math.round(e.deltaX),dy:Math.round(e.deltaY),target:renderer.details().physicalTarget})},{passive:false});
}
document.addEventListener('keydown',e=>{
 if(e.ctrlKey||e.metaKey||e.altKey||!isMotion()||e.target?.closest?.('input,select,textarea,button,a,[contenteditable]'))return;
 const step={ArrowLeft:[-.32,0],ArrowRight:[.32,0],ArrowUp:[0,-.58],ArrowDown:[0,.58],a:[-.32,0],d:[.32,0],w:[0,-.58],s:[0,.58]}[e.key];
 if(step){e.preventDefault();renderer.move(...step);mark({event:'physical keyboard',key:e.key,target:renderer.details().physicalTarget})}
});
async function start(){
 const s=state();if(!eligible(s)||document.hidden||loading||renderer)return;
 loading=true;job=new AbortController();const currentJob=job;audit.phase='loading';audit.loads++;audit.events.push('actual spatial V37 entrance requested');
 layer=document.createElement('div');layer.className='entrance-scene-layer scene';layer.setAttribute('aria-hidden','true');layer.dataset.ready='false';s.pane.append(layer);audit.mounts++;
 try{
  const module=await import('./entrance/v37/spatial-renderer-v1.mjs');
  if(currentJob.signal.aborted)throw new DOMException('Entrance canceled','AbortError');
  const result=await module.createEntranceRenderer(layer,{abortSignal:currentJob.signal,coarse:coarse.matches||innerWidth<700,onFailure:fail,canRender:()=>eligible(state())&&!document.hidden,shouldCancel:()=>!eligible(state())||currentJob.signal.aborted,onPhase:x=>(audit.loadingPhases??=[]).push(x),onPose:updateDoor});
  if(currentJob.signal.aborted||failed){result.dispose();return}
  renderer=result;renderer.canvas.tabIndex=-1;bindInput(renderer.canvas,layer);
  loading=false;job=null;audit.ready=true;audit.events.push('actual first rendered frame');audit.inspect=()=>renderer?.details();audit.details=renderer.details();updateDoor(renderer.doorScreen());schedule();
 }catch(e){if(e?.name==='AbortError'||currentJob.signal.aborted){loading=false;if(job===currentJob)job=null;layer?.remove();layer=null;audit.ready=false;schedule()}else fail(e)}
}
function update(){
 queued=false;if(document.querySelector('astro-island[ssr]'))return;
 const s=state(),ok=eligible(s),visible=ok&&!document.hidden;
 if(!ok){clearStart();if(loading)job?.abort();if(renderer&&!loading)release()}else if(visible&&!renderer&&!loading)queueLoad();
 const live3d=!!(audit.ready&&renderer&&ok&&layer?.dataset.suspended!=='true');
 if(s.theatre){const val=String(live3d);if(s.theatre.dataset.spatialReady!==val)s.theatre.dataset.spatialReady=val}
 if(s.projection){const val=String(live3d);if(s.projection.dataset.entranceLive!==val)s.projection.dataset.entranceLive=val}
 if(layer&&s.pane&&ok&&layer.parentElement!==s.pane){s.pane.append(layer);renderer?.refresh()}
 if(layer&&layer.dataset.ready!==String(audit.ready))layer.dataset.ready=String(audit.ready);
 renderer?.activity({visible,motion:s.motion&&!document.hidden,outgoing:navPending});
 audit.active=visible;
 audit.phase=ok?(live3d?'native3d':'loading'):'poster-fallback';if(renderer)audit.details=renderer.details();
}
function schedule(){if(!queued){queued=true;queueMicrotask(update)}}
function clearLeaving(){clearTimeout(navTimer);navLeaf?.remove();navLeaf=null;const th=state().theatre;if(th)th.dataset.spatialDeparting='false'}
function leaveNow(url,token){
 if(token!==navToken)return;const s=state();
 const native=s.main?.querySelector('.page-turn'),motion=s.main?.dataset.mode==='full'&&s.main?.dataset.motion==='on'&&!reduced.matches&&!navigator.connection?.saveData;
 if(motion&&native){navLeaf=native.cloneNode(false);navLeaf.setAttribute('aria-hidden','true');navLeaf.dataset.spatialDeparting='';s.main.append(navLeaf);mark({event:'native exit after actual camera',animation:getComputedStyle(navLeaf).animationName,pose:renderer?.details().physicalPose});
 navTimer=setTimeout(()=>{if(token===navToken)location.assign(url)},220)}
 else location.assign(url)
}
window.entranceSpatialCancel=()=>{if(!navPending)return;navToken++;navPending=false;navURL=null;clearLeaving();renderer?.reset();schedule()};
window.entranceSpatialNavigate=(url,{physical=false}={})=>{
 const u=new URL(url,location.href),expected=new URL('/Manosaba-Library-3D-Beta/',location.origin).href;
 if(u.href!==expected)return false;
 if(navPending)return true;
 const s=state(),token=++navToken;navPending=true;navURL=u.href;
 const animate=!!(renderer&&audit.ready&&eligible(s)&&s.main?.dataset.motion==='on'&&!reduced.matches&&!document.hidden);
 if(s.theatre)s.theatre.dataset.spatialDeparting='true';
 document.querySelector('dialog.menu[open] button.plate-close')?.click();
 if(!animate){leaveNow(u.href,token);return true}
 // Menu must close before the renderer's explicit camera interaction is live.
 const run=()=>{if(token!==navToken)return;const q=state();renderer?.activity({visible:true,motion:!!q.motion,outgoing:true});mark({event:'door approach requested',pose:renderer?.details().physicalPose});
  Promise.resolve(renderer?.approach({allowNear:physical})).then(ok=>{if(token!==navToken)return;mark({event:'door approach complete',realMotion:!!ok,result:renderer?.details().portalResult,pose:renderer?.details().physicalPose});leaveNow(u.href,token)}).catch(()=>leaveNow(u.href,token));
 };
 if(document.querySelector('dialog[open]'))setTimeout(run,280);else run();
 return true
};
new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['ssr','data-page','data-mode','data-motion','open','data-suspended','inert']});
document.addEventListener('visibilitychange',schedule);
reduced.addEventListener?.('change',()=>{if(navPending&&navURL){const url=navURL;navToken++;clearLeaving();location.assign(url)}schedule()});navigator.connection?.addEventListener?.('change',schedule);
window.addEventListener('pageshow',e=>{if(e.persisted){navToken++;navPending=false;navURL=null;clearLeaving();renderer?.reset();schedule()}});
window.addEventListener('pagehide',()=>{clearLeaving();clearStart()});
schedule();
