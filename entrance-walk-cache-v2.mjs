import {startLibraryPreload} from './library-preload-v2.mjs';
const reduced=matchMedia('(prefers-reduced-motion: reduce)'),coarse=matchMedia('(pointer: coarse)');
const forceStatic=new URLSearchParams(location.search).get('entrance')==='static';
const audit=window.entranceHomepageAudit={renderer:'v37-first-person-walk-v1',phase:'poster',events:[],ready:false,active:false,mounts:0,loads:0,interaction:[]};
let layer,renderer,job,loadTimer=0,idleHandle=0,loading=false,failed=false,queued=false,navToken=0,navPending=false,navLeaf,navTimer,navURL;
let preload=null,controlsAbort=null,used=false,walkStatus='idle',hint,stick,aim,walkKeys=new Set(),activeStick=null,touchLook=null,mouseDrag=null,lockCanvas=null,hoverAt=0,doorPri=false,lockPoint=null,lockAt=0,lockWarpPending=false;
const state=()=>{const main=document.querySelector('main[data-page="theatre"]'),theatre=main?.querySelector('.spatial-theatre'),projection=theatre?.querySelector('.projection'),pane=projection?.querySelector('.exposure.current');return {main,theatre,projection,pane,fast:main?.dataset.mode==='fast',motion:main?.dataset.motion==='on'&&!reduced.matches&&!main?.querySelector('dialog[open]')&&!main?.inert}};
const restricted=()=>forceStatic||!!navigator.connection?.saveData||!!(navigator.deviceMemory&&navigator.deviceMemory<=2);
const eligible=s=>!!(s.theatre&&s.pane&&!s.fast&&!restricted()&&!failed);
const locked=()=>document.pointerLockElement===lockCanvas&&!!lockCanvas;
function mark(x){audit.interaction.push(x);if(audit.interaction.length>100)audit.interaction.shift()}
function localeText(){
 const lang=document.documentElement.lang||'zh-Hans';return lang.startsWith('en')?{computer:'WASD · Click to look',touch:'Left: move · Right: look',loading:'Preparing the courtyard…',corridor:'Courtyard detail loading…',limited:'Limited exploration',exit:'ESC · release view',enter:'E · Enter'}:lang.startsWith('ja')?{computer:'WASD · クリックで視点操作',touch:'左：移動 · 右：視点',loading:'中庭を読み込み中…',corridor:'中庭の詳細を読み込み中…',limited:'移動範囲を制限中',exit:'ESC · 視点解除',enter:'E · 入る'}:lang.startsWith('zh-Hant')?{computer:'WASD · 點擊控制視角',touch:'左側移動 · 右側視角',loading:'載入前庭…',corridor:'載入前庭細節…',limited:'探索篍圍受限',exit:'ESC · 釋放視角'}:{computer:'WASD · 点击控制视角',touch:'左侧移动 · 右侧视角',loading:'载入前庭…',corridor:'载入前庭细节…',limited:'探索范围受限',exit:'ESC · 释放视角',enter:'E · 进入'}
}
function updateHint(){
 if(!hint)return;const t=localeText(),busy=walkStatus==='loading'||walkStatus==='corridor';
 hint.textContent=busy?(t[walkStatus]+(locked()?' · ESC':'')):locked()?(renderer?.nearDoor()?t.enter+' · '+t.exit:t.exit):walkStatus==='limited'?t.limited:coarse.matches?t.touch:t.computer;
 hint.dataset.visible=String(busy||locked()||!used||walkStatus==='limited')
}
function createControls(){
 const th=state().theatre;if(!th)return;if(hint?.isConnected)return;
 hint=document.createElement('div');hint.className='walk-hint';hint.setAttribute('aria-hidden','true');th.append(hint);
 stick=document.createElement('div');stick.className='walk-stick';stick.setAttribute('aria-hidden','true');stick.append(document.createElement('i'));th.append(stick);
 aim=document.createElement('div');aim.className='walk-crosshair';aim.setAttribute('aria-hidden','true');th.append(aim);
 th.setAttribute('aria-description',coarse.matches?'Touch left side to move; drag right side to look.':'WASD to walk; click or drag the scene to look. Escape releases the view. E enters the library when at the doorway.');
 updateHint()
}
function updateDoor(p){
 const s=state(),a=s.theatre?.querySelector('.spatial-door-link');if(!a)return;
 s.theatre.dataset.doorVisible=String(!!p);
 if(!p)return;
 const r=s.theatre.getBoundingClientRect(),pose=renderer?.details()?.lastCompletedPose;
 const close=!!(pose&&Math.hypot(pose[0]+.023,pose[1]-1.23)<8);a.dataset.closeDoor=String(close);
 // Very near the physical oak door its bottom can be below the viewport.
 // Keep the *single* actual doorway action legible on the visible door,
 // not on a separate HUD panel.
 const x=close?Math.max(r.left+56,Math.min(r.right-56,p.x)):p.x,y=close?Math.max(r.top+100,Math.min(r.bottom-110,p.y)):p.y;
 a.style.setProperty('--door-x',Math.round(x-r.left)+'px');a.style.setProperty('--door-y',Math.round(y-r.top+2)+'px');audit.door=p;if(locked())updateHint()
}
function startPreload(){if(preload||restricted()||!audit.ready)return;try{preload=startLibraryPreload({onStatus:s=>{audit.libraryPreload=s}});preload.start()}catch(e){audit.libraryPreload={phase:'unavailable',reason:String(e)}}}
function stopPreload(){preload?.abort();preload=null}
function onWalkStatus(s){
 audit.walkStatus=s;walkStatus=s.state;updateHint();
 if(s.state==='loading'||s.state==='corridor')preload?.pause();
 else if(s.state==='ready'||s.state==='limited')preload?.resume()
}
function prioritizeDoor(){if(!doorPri){doorPri=true;preload?.prioritize()}}
function clearStart(){if(loadTimer){clearTimeout(loadTimer);loadTimer=0}if(idleHandle&&window.cancelIdleCallback){cancelIdleCallback(idleHandle);idleHandle=0}}
function queueLoad(){if(loadTimer||idleHandle||loading||renderer||failed)return;loadTimer=setTimeout(()=>{loadTimer=0;if(window.requestIdleCallback)idleHandle=requestIdleCallback(()=>{idleHandle=0;start()},{timeout:500});else start()},120)}
function clearControls({unlock=true}={}){
 walkKeys.clear();activeStick=null;touchLook=null;mouseDrag=null;renderer?.stopInput();
 if(stick)stick.dataset.active='false';if(layer)layer.dataset.dragging='false';
 if(unlock&&locked())try{document.exitPointerLock()}catch{}
}
function release(){
 controlsAbort?.abort();controlsAbort=null;clearControls();lockCanvas=null;stopPreload();job?.abort();job=null;renderer?.dispose();renderer=null;layer?.remove();layer=null;
 for(const e of [hint,stick,aim])e?.remove();hint=stick=aim=null;used=false;walkStatus='idle';doorPri=false;audit.ready=false;mark({event:'renderer released'})
}
function fail(e){failed=true;loading=false;release();audit.phase='poster-fallback';audit.events.push('retained native entrance poster: '+String(e?.message??e));schedule()}
function canMove(){const s=state();return eligible(s)&&s.motion&&audit.ready&&!document.hidden&&!navPending}
function activate(){if(!used){used=true;updateHint()}renderer?.prepareWalk()}
function keyboardVector(){const k=walkKeys;return [Number(k.has('KeyD')||k.has('ArrowRight'))-Number(k.has('KeyA')||k.has('ArrowLeft')),Number(k.has('KeyW')||k.has('ArrowUp'))-Number(k.has('KeyS')||k.has('ArrowDown'))]}
function pushInput(){
 if(!canMove())return renderer?.stopInput();
 const [x,z]=keyboardVector(),v=activeStick?.vector||[0,0],a=x+v[0],b=z+v[1];
 const d=Math.max(1,Math.hypot(a,b));
 if(Math.hypot(a,b)>.02){activate();if(b>.15)prioritizeDoor()}
 renderer?.input(a/d,b/d,walkKeys.has('ShiftLeft')||walkKeys.has('ShiftRight'))
}
function look(dx,dy,sensitivity){
 if(!canMove())return;
 activate();renderer?.look(-dx*sensitivity,-dy*sensitivity)
}
function onDoor(source='physical oak mesh ray hit'){
 mark({event:source,worldCamera:renderer?.details().camera,pose:renderer?.details().lastCompletedPose});
 prioritizeDoor();clearControls();window.entranceSpatialNavigate(new URL('/Manosaba-Library-3D-Beta/',location.origin).href,{physical:true})
}
function bindInput(canvas,owner){
 controlsAbort?.abort();const ctrl=controlsAbort=new AbortController(),signal=ctrl.signal;lockCanvas=canvas;
 const opt={signal};
 function syncLock(){const l=locked();owner.dataset.walkLocked=String(l);const th=state().theatre;if(th)th.dataset.walkLocked=String(l);if(l){lockAt=performance.now();lockWarpPending=true;activate();mark({event:'explicit pointer lock acquired'})}else{walkKeys.clear();pushInput();mark({event:'pointer lock released'})}updateHint()}
 document.addEventListener('pointerlockchange',syncLock,opt);
 document.addEventListener('pointerlockerror',()=>{mark({event:'pointer lock unavailable; drag look remains'});updateHint()},opt);
 document.addEventListener('mousemove',e=>{if(!locked()||!canMove()||!(e.movementX||e.movementY))return;
  // Some Chromium/headless implementations warp the cursor to the origin
  // when acquiring pointer lock; that is not an intentional head turn.
  const dx=e.movementX,dy=e.movementY,warp=lockWarpPending&&lockPoint&&Math.abs(dx+lockPoint.x)<12&&Math.abs(dy+lockPoint.y)<12;
  if(lockWarpPending&&(warp||(performance.now()-lockAt<100&&Math.hypot(dx,dy)>240))){lockWarpPending=false;mark({event:'ignored lock acquisition cursor warp'});return}
  lockWarpPending=false;
  // Very large origin-reset/teleport samples are not a normal mouse delta.
  // This also protects a real game camera against one-frame OS cursor jumps.
  if(Math.hypot(dx,dy)>Math.max(320,Math.min(canvas.clientWidth,canvas.clientHeight)*.7)){mark({event:'ignored discontinuous locked mouse sample'});return}
  const x=Math.max(-120,Math.min(120,dx)),y=Math.max(-120,Math.min(120,dy));look(x,y,.00245);mark({event:'locked mouse look',dx:x,dy:y})},opt);
 function requestLock(x,y){
  if(!canvas.requestPointerLock||locked()||!canMove())return;
  // Click is an explicit user activation. No auto pointer lock on page load.
  lockPoint={x,y};try{const p=canvas.requestPointerLock();p?.catch?.(()=>mark({event:'pointer lock rejected; drag look available'}))}catch{mark({event:'pointer lock unavailable; drag look available'})}
 }
 function hover(x,y){if(!renderer||!audit.ready)return;const hit=renderer.hitDoor(x,y);owner.dataset.doorHover=String(hit);const th=state().theatre;if(th)th.dataset.doorHover=String(hit);if(hit)prioritizeDoor()}
 canvas.addEventListener('pointerdown',e=>{
  if(navPending||e.button!==0)return;
  const r=canvas.getBoundingClientRect();
  if(e.pointerType==='touch'){
   const p={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false,vector:[0,0],start:performance.now()};
   if(e.clientX<r.left+r.width*.5&&!activeStick){
    activeStick=p;const th=state().theatre?.getBoundingClientRect();if(th&&stick){stick.style.setProperty('--stick-x',Math.round(e.clientX-th.left)+'px');stick.style.setProperty('--stick-y',Math.round(e.clientY-th.top)+'px')}
   }else if(!touchLook)touchLook=p;else return;
  }else{
   if(locked()){if(renderer?.hitDoor(r.left+r.width*.5,r.top+r.height*.5))onDoor();e.preventDefault();return}
   mouseDrag={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false};
  }
  try{canvas.setPointerCapture(e.pointerId);canvas.focus({preventScroll:true})}catch{}e.preventDefault()
 },opt);
 canvas.addEventListener('pointermove',e=>{
  if(activeStick?.id===e.pointerId){
   const p=activeStick,dx=e.clientX-p.sx,dy=e.clientY-p.sy,d=Math.hypot(dx,dy),radius=52;
   if(d>7)p.moved=true;if(p.moved){const m=Math.max(radius,d);p.vector=d<7?[0,0]:[dx/m,-dy/m];if(stick){stick.dataset.active='true';stick.style.setProperty('--stick-dx',(dx/m*27)+'px');stick.style.setProperty('--stick-dy',(dy/m*27)+'px')}pushInput()}e.preventDefault();return
  }
  if(touchLook?.id===e.pointerId){const p=touchLook,dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;if(Math.hypot(e.clientX-p.sx,e.clientY-p.sy)>5)p.moved=true;if(p.moved)look(dx,dy,.0048);e.preventDefault();return}
  if(mouseDrag?.id===e.pointerId&&!locked()){const p=mouseDrag,dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;if(Math.hypot(e.clientX-p.sx,e.clientY-p.sy)>5)p.moved=true;if(p.moved){owner.dataset.dragging='true';look(dx,dy,.0038);e.preventDefault()}return}
  if(e.pointerType==='mouse'&&!locked()&&performance.now()-hoverAt>45){hoverAt=performance.now();hover(e.clientX,e.clientY)}
 },opt);
 function end(e,cancel=false){
  let p=null,kind='';
  if(activeStick?.id===e.pointerId){p=activeStick;kind='touch-move';activeStick=null;if(stick)stick.dataset.active='false';pushInput()}
  else if(touchLook?.id===e.pointerId){p=touchLook;kind='touch-look';touchLook=null}
  else if(mouseDrag?.id===e.pointerId){p=mouseDrag;kind='mouse-look';mouseDrag=null;owner.dataset.dragging='false'}
  if(!p)return;try{if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId)}catch{}
  if(cancel)return;
  if(p.moved){mark({event:kind,dx:Math.round(e.clientX-p.sx),dy:Math.round(e.clientY-p.sy),pose:renderer?.details().physicalPose});return}
  if(renderer?.hitDoor(e.clientX,e.clientY)){onDoor();return}
  if(kind==='mouse-look')requestLock(e.clientX,e.clientY)
 }
 canvas.addEventListener('pointerup',e=>end(e),opt);canvas.addEventListener('pointercancel',e=>end(e,true),opt);canvas.addEventListener('lostpointercapture',e=>end(e,true),opt);
 canvas.addEventListener('pointerleave',()=>{if(!mouseDrag&&!locked()){owner.dataset.doorHover='false';const th=state().theatre;if(th)th.dataset.doorHover='false'}},opt);
 // Holding physical key inputs follows the actual first-person heading,
 // unlike the old discrete gallery/zoom steps. No frame rate assumption.
 const keys=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight']);
 document.addEventListener('keydown',e=>{
  if((e.key==='Escape'||e.code==='Escape')&&locked()){e.preventDefault();e.stopPropagation();clearControls();mark({event:'explicit Escape released view'});return}
  if(e.ctrlKey||e.metaKey||e.altKey||!canMove()||e.target?.closest?.('input,select,textarea,button,a,[contenteditable]'))return;
  if(e.code==='KeyE'&&renderer?.nearDoor()){e.preventDefault();onDoor('keyboard E at actual doorway');return}
  if(!keys.has(e.code))return;
  e.preventDefault();if(!walkKeys.has(e.code)){walkKeys.add(e.code);mark({event:'walk key down',code:e.code});pushInput()}
 },opt);
 document.addEventListener('keyup',e=>{if(walkKeys.delete(e.code)){mark({event:'walk key up',code:e.code,pose:renderer?.details().physicalPose});pushInput()}},opt);
 window.addEventListener('blur',()=>clearControls(),opt);
 const th=state().theatre;
 th?.querySelector('.spatial-door-link')?.addEventListener('focus',prioritizeDoor,opt);
 th?.querySelector('.spatial-door-link')?.addEventListener('pointerenter',prioritizeDoor,opt);
}
async function start(){
 const s=state();if(!eligible(s)||document.hidden||loading||renderer)return;
 loading=true;job=new AbortController();const currentJob=job;audit.phase='loading';audit.loads++;audit.events.push('actual V37 first-person entrance requested');
 layer=document.createElement('div');layer.className='entrance-scene-layer scene';layer.setAttribute('aria-hidden','true');layer.dataset.ready='false';s.pane.append(layer);audit.mounts++;
 try{
  const module=await import('./entrance/v37/walk-renderer-v1.mjs');if(currentJob.signal.aborted)throw new DOMException('Entrance canceled','AbortError');
  const result=await module.createEntranceRenderer(layer,{abortSignal:currentJob.signal,coarse:coarse.matches||innerWidth<700,onFailure:fail,canRender:()=>eligible(state())&&!document.hidden,shouldCancel:()=>!eligible(state())||currentJob.signal.aborted,onPhase:x=>(audit.loadingPhases??=[]).push(x),onPose:updateDoor,onWalkStatus});
  if(currentJob.signal.aborted||failed){result.dispose();return}
  renderer=result;renderer.canvas.tabIndex=-1;bindInput(renderer.canvas,layer);
  loading=false;job=null;audit.ready=true;audit.events.push('actual first rendered frame');audit.inspect=()=>renderer?.details();audit.details=renderer.details();createControls();updateDoor(renderer.doorScreen());startPreload();schedule()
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
 if(!s.motion||!visible){if(walkKeys.size||activeStick||touchLook||mouseDrag||locked())clearControls()}
 renderer?.activity({visible,motion:s.motion&&!document.hidden,outgoing:navPending});
 audit.active=visible;audit.phase=ok?(live3d?'native3d':'loading'):'poster-fallback';if(renderer)audit.details=renderer.details()
}
function schedule(){if(!queued){queued=true;queueMicrotask(update)}}
function clearLeaving(){clearTimeout(navTimer);navLeaf?.remove();navLeaf=null;const th=state().theatre;if(th)th.dataset.spatialDeparting='false'}
function leaveNow(url,token){
 if(token!==navToken)return;const s=state(),native=s.main?.querySelector('.page-turn'),motion=s.main?.dataset.mode==='full'&&s.main?.dataset.motion==='on'&&!reduced.matches&&!navigator.connection?.saveData;
 const go=()=>{if(token===navToken){preload?.depart();location.assign(url)}};
 if(motion&&native){navLeaf=native.cloneNode(false);navLeaf.setAttribute('aria-hidden','true');navLeaf.dataset.spatialDeparting='';s.main.append(navLeaf);mark({event:'native exit',animation:getComputedStyle(navLeaf).animationName,pose:renderer?.details().lastCompletedPose});navTimer=setTimeout(go,220)}
 else go()
}
window.entranceSpatialCancel=()=>{if(!navPending)return;navToken++;navPending=false;navURL=null;clearLeaving();renderer?.stopInput();if(walkStatus==='loading'||walkStatus==='corridor')preload?.pause();else preload?.resume();schedule()};
window.entranceSpatialNavigate=(url,{physical=false}={})=>{
 const u=new URL(url,location.href),expected=new URL('/Manosaba-Library-3D-Beta/',location.origin).href;if(u.href!==expected)return false;if(navPending)return true;
 const s=state(),token=++navToken;navPending=true;navURL=u.href;clearControls();preload?.prioritize();
 const animate=!!(physical&&renderer&&audit.ready&&eligible(s)&&s.main?.dataset.motion==='on'&&!reduced.matches&&!document.hidden);
 if(s.theatre)s.theatre.dataset.spatialDeparting='true';
 document.querySelector('dialog.menu[open] button.plate-close')?.click();
 // Native header/menu is a real shortcut, never held for additional geometry,
 // a pretend walk, or speculative preload. The physical doorway can approach.
 if(!animate){leaveNow(u.href,token);return true}
 const run=()=>{if(token!==navToken)return;const q=state();renderer?.activity({visible:true,motion:!!q.motion,outgoing:true});mark({event:'door approach requested',pose:renderer?.details().lastCompletedPose});
 Promise.resolve(renderer?.approach()).then(ok=>{if(token!==navToken)return;mark({event:'door approach complete',realMotion:!!ok,result:renderer?.details().portalResult,pose:renderer?.details().lastCompletedPose});leaveNow(u.href,token)}).catch(()=>leaveNow(u.href,token))};
 if(document.querySelector('dialog[open]'))setTimeout(run,280);else run();return true
};
new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['ssr','data-page','data-mode','data-motion','open','data-suspended','inert']});
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearControls();schedule()});
reduced.addEventListener?.('change',()=>{clearControls();if(navPending&&navURL){const url=navURL;navToken++;clearLeaving();preload?.depart();location.assign(url)}schedule()});
navigator.connection?.addEventListener?.('change',schedule);
window.addEventListener('pageshow',e=>{if(e.persisted){navToken++;navPending=false;navURL=null;clearLeaving();clearControls();renderer?.reset();if(walkStatus==='loading'||walkStatus==='corridor')preload?.pause();else preload?.resume();schedule()}});
window.addEventListener('pagehide',()=>{clearLeaving();clearStart();clearControls();preload?.depart()});
schedule();
