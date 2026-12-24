import * as T from 'three';
import {applySourceSlateGrade} from './roof-grade-v1.mjs';
import {Walker,sweep,normalizeLimits,lookLimits,BASE_GENERAL,BASE_MOBILE,CORRIDOR,PROVISIONAL_WALK} from './walk-physics-v1.mjs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoaderNative.js';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {RectAreaLightUniformsLib} from 'three/addons/lights/RectAreaLightUniformsLib.js';
// Directly mounted, genuinely rendered V33 scene. Materials/lights are kept
// equivalent to the independently validated web export. No source CG projection.
export async function createEntranceRenderer(root,{coarse=false,onFailure=()=>{},onPhase=()=>{},canRender=()=>true,shouldCancel=()=>false,abortSignal,onPose=()=>{},onWalkStatus=()=>{}}={}){
const audit={phases:[],errors:[],cache:[],firstFrame:false,renderCount:0,firstFrameMS:null};
const start=performance.now(),phase=name=>{audit.phases.push({name,elapsedMS:Math.round(performance.now()-start)});onPhase(audit.phases.at(-1));};
let renderer,scene,camera,meta,mats,release,overview,lut,ktxLoader,cube,detailMap=new Map(),tier='general',generalFile='overview.native-light.compressed.glb',mobileFile=null,mobileLimit=1.15,upgradePromise=null,upgradeFailed=false,pendingGeneral=null,revealToken=0;
let live=true,motion=false,disposed=false,frame=0,resizeTimer=0,lastDraw=0,basePos,baseQ,gl,drawFence=null,resetTimer=0;
// Continuous first-person motion in real metres. The initial pose and optics
// remain the approved source view; movement does not change render resolution.
const walker=new Walker();let current=walker.pose.slice(),W=0,H=0,portraitScale=1;
let nearGroup=null,walkGroup=null,perimeterGroup=null,walkPromise=null,walkReady=false,walkRequested=false,walkFailed=false,portal=null;
let completedFrames=0,pendingPose=null,lastCompletedPose=[0,25,0,0],rayCamera=null,lastSim=0,dirty=true;
let doorMeshes=[],doorBox=null;const raycaster=new T.Raycaster();
const poses=[];const euler=new T.Euler(0,0,0,'YXZ'),rotation=new T.Quaternion();
const clamp=(a,x,b)=>Math.max(a,Math.min(b,x));
const renderSizes=new Set();
const transferAbort=new AbortController();if(abortSignal?.aborted)transferAbort.abort();else abortSignal?.addEventListener('abort',()=>transferAbort.abort(),{once:true});
const transferOptions={signal:transferAbort.signal};
const url=p=>new URL(p,import.meta.url).href;
const json=async p=>{const r=await fetch(url(p),transferOptions);if(!r.ok)throw Error(p+' '+r.status);return r.json()};
function cacheRecord(file,result,bytes=0){audit.cache.push({file,result,bytes})}
function geometryManifest(file){return [release?.overview,release?.mobileOverview,release?.near,release?.walkGeneral,release?.walkMobile,release?.perimeter].find(x=>x?.file===file&&/^[0-9a-f]{64}$/.test(x.sha256)&&Number.isSafeInteger(x.bytes))}
function versionURL(record){const u=new URL(url(record.file));u.searchParams.set('asset_sha',record.sha256);return u.href}
async function validateBytes(buf,record){
 if(buf.byteLength!==record.bytes)return false;
 if(!crypto.subtle)return true;
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',buf));return Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')===record.sha256;
}
async function pruneGeometry(cache){
 // Only this application's public GLB cache, never other site/user storage.
 const valid=new Set([release?.overview,release?.mobileOverview,release?.near,release?.walkGeneral,release?.walkMobile,release?.perimeter].filter(x=>x?.file&&/^[0-9a-f]{64}$/.test(x.sha256)).map(versionURL));
 for(const request of await cache.keys())if(!valid.has(request.url))await cache.delete(request);
}
async function modelBytes(file){
 const record=geometryManifest(file);
 if(!record){const r=await fetch(url(file),transferOptions);if(!r.ok)throw Error(file+' '+r.status);const bytes=await r.arrayBuffer();cacheRecord(file,'network-no-manifest',bytes.byteLength);return bytes}
 const key=versionURL(record);let storage;
 try{if('caches' in window)storage=await caches.open('manosaba-entrance-geometry-v1:'+new URL('./',document.baseURI).pathname)}catch(e){cacheRecord(file,'cache-unavailable')}
 if(storage){
  try{
   const hit=await storage.match(key);
   if(hit?.ok){const data=await hit.arrayBuffer();if(await validateBytes(data,record)){cacheRecord(file,'verified-cache-hit',data.byteLength);void pruneGeometry(storage).catch(()=>{});return data}await storage.delete(key);cacheRecord(file,'invalid-cache-removed')}
  }catch(e){cacheRecord(file,'cache-read-unavailable')}
 }
 // SHA is also verified by the browser during the network request; stale
 // unversioned HTTP responses can never masquerade as the current release.
 const integrity='sha256-'+btoa(String.fromCharCode(...record.sha256.match(/../g).map(s=>parseInt(s,16))));
 const response=await fetch(key,{integrity,...transferOptions});if(!response.ok)throw Error(file+' '+response.status);
 const data=await response.arrayBuffer();
 if(!await validateBytes(data,record))throw Error('Verified geometry length/hash mismatch: '+file);
 cacheRecord(file,'verified-network',data.byteLength);
 // Cache only after length and SHA are validated. No UI or first frame awaits
 // the optional storage write, and no storage permission prompt is requested.
 if(storage){try{void storage.put(key,new Response(data,{headers:{'Content-Type':'model/gltf-binary'}})).then(()=>pruneGeometry(storage)).then(()=>cacheRecord(file,'cache-saved',record.bytes)).catch(()=>cacheRecord(file,'cache-write-unavailable'))}catch(e){cacheRecord(file,'cache-write-unavailable')}}
 return data;
}
const stageW=()=>root.clientWidth||window.innerWidth||1,stageH=()=>root.clientHeight||window.innerHeight||1;
const smooth=(lo,hi,value)=>{const u=Math.max(0,Math.min(1,(value-lo)/(hi-lo)));return u*u*(3-2*u)};
function projection(){
 const p=meta.projection.flat().slice(),a=W/H;
 if(a<2)p[0]*=2/a;else{p[5]*=a/2;p[6]*=a/2}
 // Keep an honest perspective: on narrow devices widen both axes equally,
 // so the foreground garden and tower survive in a real portrait composition.
 // The full source framing is unchanged when the available aspect is >=1.20.
 const portrait=1-smooth(.5,1.20,a);
 // The .67 trial revealed an unseen squared cap beyond the source CG.
 // A .75 floor on tall phones (gently .78 toward iPad portrait) keeps
 // the source crop honest, still substantially wider than the old 1.0 crop.
 const portraitFloor=.75+.03*smooth(.5,.76,a);
 portraitScale=Math.max(portraitFloor,1-.33*portrait);
 p[0]*=portraitScale;p[5]*=portraitScale;p[6]*=1-.40*portrait;
 camera.projectionMatrix.set(...p);camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
function resize(force=false){
 const w=stageW(),h=stageH();if(!force&&w===W&&h===H)return false;
 W=w;H=h;
 // Normal mode never blurs the moving world: same sharp backing store
 // before, during and after input. At least one pixel per CSS pixel, up to
 // 2x device sampling; a fixed 4MP cap applies only to extra supersampling.
 // This is independent of motion, geometry tier, or interaction.
 const native=Math.max(1,Math.min(2,devicePixelRatio||1)),dpr=Math.max(1,Math.min(native,Math.sqrt(4e6/Math.max(1,W*H))));
 renderer.setPixelRatio(dpr);renderer.setSize(W,H,false);projection();dirty=true;return true;
}
function initCamera(){
 camera=new T.PerspectiveCamera(41.112,2,.05,300);
 camera.matrixWorld.set(...meta.cameraWorld.flat());
 camera.matrixWorld.decompose(camera.position,camera.quaternion,camera.scale);
 camera.updateMatrixWorld(true);basePos=camera.position.clone();baseQ=camera.quaternion.clone();
}
// Do not queue many expensive WebGL frames behind a weak GPU. Only one
// submitted frame may be in flight; the browser stays responsive while waiting.
function frameComplete(){
 if(!drawFence||!gl?.clientWaitSync)return true;
 const state=gl.clientWaitSync(drawFence,0,0);
 if(state===gl.TIMEOUT_EXPIRED)return false;
 gl.deleteSync(drawFence);drawFence=null;if(pendingPose){completedFrames++;lastCompletedPose=pendingPose.slice();pendingPose=null;if(audit.firstFrame)onPose(doorScreen());}
 if(state===gl.WAIT_FAILED){onFailure(Error('GPU fence failed'));return false;}
 return true;
}
function render(){
 if(disposed||!frameComplete())return false;
 renderer.render(scene,camera);audit.renderCount++;pendingPose=current.slice();dirty=false;renderSizes.add(renderer.domElement.width+"x"+renderer.domElement.height);
 if(!gl?.fenceSync){completedFrames++;lastCompletedPose=pendingPose;pendingPose=null;if(audit.firstFrame)onPose(doorScreen());}
 if(audit.firstFrame){poses.push(current.map(x=>Math.round(x*1000)/1000));if(poses.length>240)poses.shift()}
 if(gl?.fenceSync){drawFence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush()}
 return true;
}
async function waitForFirstFrame(){
 const begin=performance.now();
 while(!frameComplete()){
  if(disposed||shouldCancel()||performance.now()-begin>25000)throw Error('No completed first frame');
  await new Promise(resolve=>setTimeout(resolve,30));
 }
}
function suspend(){root.dataset.suspended='true';revealToken++}
async function revealResizedFrame(){
 const token=++revealToken,begin=performance.now();
 try{
  while(!frameComplete()){
   if(disposed||token!==revealToken||performance.now()-begin>25000)return;
   await new Promise(resolve=>setTimeout(resolve,40));
  }
  if(!disposed&&token===revealToken&&root.isConnected&&Math.abs(stageW()/stageH()-W/H)<.035&&!(tier==='mobile'&&W/H>mobileLimit)){
   root.dataset.suspended='false';
  }
 }catch(e){onFailure(e)}
}
function dropGeometry(group){
 const gs=new Set(),ms=new Set();group?.traverse(o=>{if(o.geometry)gs.add(o.geometry);if(o.material)for(const m of (Array.isArray(o.material)?o.material:[o.material]))ms.add(m)});gs.forEach(x=>x.dispose());ms.forEach(x=>x.dispose());
 // All material maps are retained in the shared source-material texture cache.
}
function makeKTX(){const loader=new KTX2Loader().setTranscoderPath(url('./vendor/examples/jsm/libs/basis/')).setWorkerLimit(coarse?1:2);loader.detectSupport(renderer);return loader}
function baseBounds(){return tier==='mobile'?BASE_MOBILE:BASE_GENERAL}
function walkBounds(){return normalizeLimits((tier==='mobile'?release?.walkMobile:release?.walkGeneral)?.bounds??release?.walkBounds,PROVISIONAL_WALK)}
function applyPose(p=walker.pose){
 current=p.slice();camera.position.copy(basePos);camera.position.x=p[0];camera.position.z=p[1];
 euler.set(p[3],p[2],0,'YXZ');rotation.setFromEuler(euler);camera.quaternion.copy(baseQ).multiply(rotation);camera.updateMatrixWorld(true);
 // Overlapping visibility unions are exact disjoint source subsets. Keep
 // extra geometry hidden only inside the proven original overview envelope.
 const sourceView=tier==='mobile'?(Math.abs(p[0])<.035&&p[1]>=24.98&&Math.abs(p[2])<.002&&Math.abs(p[3])<.002):(Math.abs(p[0])<=.28&&p[1]>=24.4&&Math.abs(p[2])<.012&&Math.abs(p[3])<.008);
 if(nearGroup)nearGroup.visible=!sourceView;
 if(walkGroup)walkGroup.visible=!sourceView;
 if(perimeterGroup)perimeterGroup.visible=!sourceView;
}
function findDoor(){
 doorMeshes=[];doorBox=new T.Box3();overview?.updateMatrixWorld(true);
 overview?.traverse(o=>{if(o.isMesh&&/actual[ _]+vertical[ _]+double[ _]+oak[ _]+door[ _]+leaves/i.test(o.name+' '+(o.userData.name||''))){doorMeshes.push(o);doorBox.union(new T.Box3().setFromObject(o));}});
 if(doorBox.isEmpty())doorBox=null
}
function cameraAt(p,cam){
 cam.position.copy(basePos);cam.position.x=p[0];cam.position.z=p[1];
 const q=new T.Quaternion().setFromEuler(new T.Euler(p[3],p[2],0,'YXZ'));cam.quaternion.copy(baseQ).multiply(q);
 cam.projectionMatrix.copy(camera.projectionMatrix);cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);cam.updateMatrixWorld(true);return cam
}
function doorScreen(){
 if(!doorBox||!camera)return null;
 const r=renderer.domElement.getBoundingClientRect(),v=new T.Vector3(),corners=[];
 const cam=cameraAt(lastCompletedPose,rayCamera??=camera.clone());
 const center=doorBox.getCenter(new T.Vector3()),forward=cam.getWorldDirection(new T.Vector3());
 if(center.clone().sub(cam.position).dot(forward)<=.1)return null;
 for(const x of [doorBox.min.x,doorBox.max.x])for(const y of [doorBox.min.y,doorBox.max.y])for(const z of [doorBox.min.z,doorBox.max.z]){
  v.set(x,y,z).project(cam);corners.push([(v.x+1)*.5*r.width+r.left,(1-v.y)*.5*r.height+r.top]);
 }
 const a=center.clone();a.y=doorBox.min.y+.04;a.z=doorBox.max.z;a.project(cam);
 const screen={x:(a.x+1)*.5*r.width+r.left,y:(1-a.y)*.5*r.height+r.top,minX:Math.min(...corners.map(x=>x[0])),maxX:Math.max(...corners.map(x=>x[0])),minY:Math.min(...corners.map(x=>x[1])),maxY:Math.max(...corners.map(x=>x[1])),meshes:doorMeshes.length};
 if(screen.maxX<r.left||screen.minX>r.right||screen.maxY<r.top||screen.minY>r.bottom)return null;
 return screen
}
function hitDoor(clientX,clientY){
 if(!audit.firstFrame||!doorMeshes.length)return false;
 const r=renderer.domElement.getBoundingClientRect();cameraAt(lastCompletedPose,rayCamera??=camera.clone());
 raycaster.setFromCamera(new T.Vector2(2*(clientX-r.left)/r.width-1,1-2*(clientY-r.top)/r.height),rayCamera);
 return raycaster.intersectObjects(doorMeshes,false).length>0
}
function nearDoor(){
 if(!doorBox)return false;
 const c=doorBox.getCenter(new T.Vector3()),p=lastCompletedPose;
 // When the real portal is nearby or directly aimed at, E is an alternative
 // to its mouse/touch ray interaction. Does not claim a modeled interior.
 const dist=Math.hypot(c.x-p[0],c.z-p[1]);
 const r=renderer.domElement.getBoundingClientRect();return dist<8.0||hitDoor(r.left+r.width/2,r.top+r.height/2)
}
function reportWalk(state,extra={}){
 audit.walkStatus={state,tier,...extra};onWalkStatus(audit.walkStatus)
}
function ensureWalk(){
 walkRequested=true;
 if(disposed||walkReady||walkPromise||walkFailed||!audit.firstFrame)return walkPromise;
 if(upgradePromise)return upgradePromise.then(()=>ensureWalk());
 const activeTier=tier;
 reportWalk('loading');phase('actual-walk-assets-requested');
 const loader=makeKTX();ktxLoader=loader;
 walkPromise=(async()=>{
  if(activeTier==='general'&&!nearGroup&&release?.near?.file){
   const group=await loadAsset(release.near.file,false);
   if(disposed||tier!==activeTier){dropGeometry(group);return}
   nearGroup=group;scene.add(group);walker.limits(CORRIDOR);dirty=true;phase('actual-corridor-ready');reportWalk('corridor');schedule();
  }
  const record=activeTier==='mobile'?release?.walkMobile:release?.walkGeneral;
  if(!record?.file){walkFailed=true;reportWalk('limited');return}
  const group=await loadAsset(record.file,false);
  if(disposed||tier!==activeTier){dropGeometry(group);return}
  let boundary=null;
  try{
   if(release?.perimeter?.file){phase('physical-perimeter-extension-requested');boundary=await loadAsset(release.perimeter.file,false)}
  }catch(e){dropGeometry(group);throw e}
  if(disposed||tier!==activeTier){dropGeometry(group);if(boundary)dropGeometry(boundary);return}
  walkGroup=group;scene.add(group);if(boundary){perimeterGroup=boundary;scene.add(boundary);phase('physical-perimeter-extension-ready')}
  walkReady=true;walker.limits(walkBounds());dirty=true;
  phase('actual-walk-coverage-ready');reportWalk('ready',{bounds:walker.bounds});schedule()
 })().catch(e=>{if(!disposed){walkFailed=true;reportWalk('limited',{reason:String(e?.message??e)});phase('walk-coverage-unavailable-safe-envelope-retained')}})
 .finally(()=>{if(ktxLoader===loader)ktxLoader=null;loader.dispose();walkPromise=null;if(!walkReady&&walkRequested&&tier!==activeTier&&!disposed)ensureWalk()});
 return walkPromise
}
function adoptGeneral(){
 if(!pendingGeneral||!frameComplete())return false;
 const prior=overview;scene.remove(prior);overview=pendingGeneral;pendingGeneral=null;scene.add(overview);dropGeometry(prior);
 if(walkGroup){scene.remove(walkGroup);dropGeometry(walkGroup);walkGroup=null}if(perimeterGroup){scene.remove(perimeterGroup);dropGeometry(perimeterGroup);perimeterGroup=null}
 tier='general';walkReady=false;walkFailed=false;walker.reset();walker.limits(BASE_GENERAL);findDoor();applyPose();dirty=true;phase('general-overview-adopted');
 if(walkRequested)setTimeout(()=>ensureWalk(),0);return true
}
function ensureGeneral(){
 if(tier!=='mobile'||upgradePromise||upgradeFailed||disposed)return;
 if(walkPromise){walkPromise.finally(()=>{if(!disposed&&tier==='mobile'&&stageW()/stageH()>mobileLimit)ensureGeneral()});return}
 suspend();phase('general-overview-requested-after-orientation');const loader=makeKTX();ktxLoader=loader;
 upgradePromise=loadAsset(generalFile,false).then(x=>{if(disposed){dropGeometry(x);return}pendingGeneral=x;phase('general-overview-decoded');resizeWhenReady()})
 .catch(e=>{if(!disposed){upgradeFailed=true;audit.errors.push('General orientation asset unavailable; native CG retained: '+String(e?.message??e))}})
 .finally(()=>{if(ktxLoader===loader)ktxLoader=null;loader.dispose();upgradePromise=null})
}
function resizeWhenReady(){
 clearTimeout(resizeTimer);if(!live||disposed||!root.isConnected||!root.clientWidth||!root.clientHeight)return;
 const a=stageW()/stageH(),outside=tier==='mobile'&&a>mobileLimit;
 if(outside&&!pendingGeneral){suspend();ensureGeneral();return}
 if(tier==='mobile'&&!outside&&upgradeFailed)upgradeFailed=false;
 if(!frameComplete()){resizeTimer=setTimeout(resizeWhenReady,100);return}
 const swapped=adoptGeneral(),changed=resize();
 if(swapped||changed||root.dataset.suspended==='true'){applyPose();render();if(root.dataset.suspended==='true')revealResizedFrame()}
}
function input(x,z,sprint=false){
 if(!motion||!live||portal||disposed)return false;
 if(Math.hypot(x,z)>.01)ensureWalk();
 walker.setInput(x,z,sprint);schedule();return true
}
function stopInput(){walker.stop();schedule()}
function look(yaw,pitch){
 if(!motion||!live||portal||disposed)return false;
 if(Math.abs(yaw)+Math.abs(pitch)>.0002)ensureWalk();
 walker.turn(yaw,pitch);schedule();return true
}
function reset(){
 clearPortal(false);walker.reset();lastSim=0;dirty=true;
 if(!disposed&&live&&audit.firstFrame){
  if(frameComplete()){applyPose();render();schedule()}else if(motion)schedule();else{clearTimeout(resetTimer);resetTimer=setTimeout(reset,90)}
 }
}
function clearPortal(ok){if(!portal)return;const old=portal;portal=null;clearTimeout(old.timer);old.resolve(ok)}
function finishPortal(reason){
 if(!portal)return;
 const completed=completedFrames-portal.completed;
 audit.portalResult={start:portal.pose,end:lastCompletedPose.slice(),submitted:audit.renderCount-portal.frames,completed,reason};clearPortal(completed>0)
}
function approach(){
 if(disposed||!live||!motion||portal||!audit.firstFrame)return Promise.resolve(false);
 walker.stop();const p=walker.pose,b=walker.bounds;
 const goal=[0,Math.max(b.minZ,p[1]-2.4)];
 return new Promise(resolve=>{
  portal={resolve,begin:performance.now(),pose:lastCompletedPose.slice(),goal,frames:audit.renderCount,completed:completedFrames,timer:setTimeout(()=>finishPortal('bounded-time'),3600)};
  phase('actual-door-approach');lastSim=0;schedule()
 })
}
function portalStep(dt){
 const p=walker.pose,g=portal.goal,dx=g[0]-p[0],dz=g[1]-p[1],k=1-Math.exp(-dt*3.6);
 const q=sweep(p,dx*k,dz*k,walker.bounds);walker.pose=q.pose;
 if(q.blocked)walker.collisions++;
 // Recenter toward the actual oak portal and original camera eye height.
 const lim=lookLimits(walker.pose,walker.bounds),want=clamp(-lim.yaw,Math.atan2(walker.pose[0],walker.pose[1]-1.25),lim.yaw);
 walker.pose[2]+=(want-walker.pose[2])*k;walker.pose[3]+=(0-walker.pose[3])*k;
 if(Math.abs(walker.pose[2]-want)<.003)walker.pose[2]=want;if(Math.abs(walker.pose[3])<.003)walker.pose[3]=0;
 walker.look=[walker.pose[2],walker.pose[3]];
 if(Math.hypot(dx,dz)<.025&&Math.abs(walker.pose[2]-want)<.003&&Math.abs(walker.pose[3])<.003)portal.arrived=true
}
function differing(p,q){return Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1])>.002||Math.abs(p[2]-q[2])+Math.abs(p[3]-q[3])>.0004}
function schedule(){if(!frame&&live&&motion&&!disposed&&audit.firstFrame)frame=requestAnimationFrame(tick)}
function tick(now){
 frame=0;if(disposed||!live||!motion||root.dataset.suspended==='true')return;
 // Simulate continuously even when the GPU has one expensive frame in flight.
 // A long browser suspension is capped, then collision is swept substep-wise.
 const dt=Math.min(.13,lastSim?Math.max(.001,(now-lastSim)/1000):.016);lastSim=now;
 if(portal)portalStep(dt);else if(walker.active())walker.step(dt);
 const pending=!frameComplete();
 if(!pending&&now-lastDraw>=15&&(dirty||differing(walker.pose,current))){lastDraw=now;applyPose();render()}
 if(portal?.arrived&&!drawFence&&!differing(walker.pose,current))finishPortal('settled-real-frame');
 if(drawFence||dirty||portal||walker.active()||differing(walker.pose,current))schedule()
 else lastSim=0
}
function activity(state){
 const wasLive=live,wasMotion=motion;live=!!state.visible;motion=live&&!!state.motion;
 if(!motion){walker.stop();lastSim=0;if(frame){cancelAnimationFrame(frame);frame=0}}
 if(live&&!wasLive){resizeWhenReady();lastDraw=0}
 if(live&&motion&&!wasMotion){lastSim=0;lastDraw=0;schedule()}
 if(!motion&&!state.outgoing&&portal)clearPortal(false)
}
function contextLoss(e){e.preventDefault();if(!disposed){audit.errors.push('WebGL context lost');onFailure(Error('WebGL context lost'))}}
function dispose(){
 if(disposed)return;disposed=true;clearPortal(false);transferAbort.abort();clearTimeout(resizeTimer);clearTimeout(resetTimer);cancelAnimationFrame(frame);if(drawFence){gl?.deleteSync(drawFence);drawFence=null}observer?.disconnect();renderer?.domElement.removeEventListener('webglcontextlost',contextLoss);
 const geometries=new Set(),materials=new Set(),textures=new Set();
 if(pendingGeneral)dropGeometry(pendingGeneral);pendingGeneral=null;scene?.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material){for(const m of (Array.isArray(o.material)?o.material:[o.material])){materials.add(m);for(const v of Object.values(m))if(v?.isTexture)textures.add(v)}}});
 for(const t of detailMap.values())textures.add(t);if(cube)textures.add(cube);if(lut)textures.add(lut);
 geometries.forEach(x=>x.dispose());materials.forEach(x=>x.dispose());textures.forEach(x=>x.dispose());ktxLoader?.dispose();renderer?.dispose();renderer?.forceContextLoss();renderer?.domElement.remove();
}
let observer;
async function setupLUT(){
 const [j,buf]=await Promise.all([json('./native-lut.json'),fetch(url('./native-lut-rgba16f.bin'),transferOptions).then(r=>r.arrayBuffer())]);
 if(buf.byteLength!==j.byteLength)throw Error('Native lookup bytes mismatch');
 lut=new T.Data3DTexture(new Uint16Array(buf),j.size,j.size,j.size);lut.format=T.RGBAFormat;lut.type=T.HalfFloatType;lut.colorSpace=T.NoColorSpace;lut.minFilter=lut.magFilter=T.LinearFilter;lut.wrapR=lut.wrapS=lut.wrapT=T.ClampToEdgeWrapping;lut.generateMipmaps=false;lut.unpackAlignment=1;lut.needsUpdate=true;
 const old='vec3 CustomToneMapping( vec3 color ) { return color; }';
 if(!T.ShaderChunk.tonemapping_pars_fragment.includes(old)&&!T.ShaderChunk.tonemapping_pars_fragment.includes('uNativeLook'))throw Error('Tone mapping source mismatch');
 T.ShaderChunk.tonemapping_pars_fragment=T.ShaderChunk.tonemapping_pars_fragment.replace(old,`uniform highp sampler3D uNativeLook; vec3 CustomToneMapping(vec3 color){vec3 v=clamp(color*toneMappingExposure,vec3(0.),vec3(${j.maxSceneLinear.toFixed(1)}));vec3 uv=log2(1.+v*${j.gain.toFixed(1)})/${j.logRange.toFixed(10)};uv=uv*${((j.size-1)/j.size).toFixed(10)}+vec3(${(.5/j.size).toFixed(10)});return texture(uNativeLook,uv).rgb;}`);
 renderer.toneMapping=T.CustomToneMapping;renderer.toneMappingExposure=Math.pow(2,meta.nativeExposure);audit.nativeLUT=j.nativeLook;
}
// Material radiance compensation derived from source matched WebGL/native evidence.
const nativeMaterialCalibration={"glass":[0.78309,0.0,0.00387],"niche":[0.90203,0.0,0.02139],"facade":[0.76424,0.0,0.0],"facade-mortar":[0.89287,0.0,0.0084],"perimeter":[1,0,0],"trim":[1.21693,0.0,0.0],"roof":[1.06395,0.0,0.00838],"iron":[0.80121,0.0,0.01644],"oak":[1.27194,0.0,0.0],"lawn":[1.11388,0.0,0.0],"path-joints":[4.40532,0.0,0.03374],"path-stone":[1.19419,0.0,0.0084],"grass":[1.15486,0.0,0.02199],"bark":[0.7223,0.0,0.01465],"ivy":[1.9277,0.0,0.0084],"deciduous":[1.05953,0.0,0.00658],"shrub":[1.06522,0.0,0.01928],"flowers-white":[1.38738,0.0,0.0],"flowers-rose":[2.60252,0.0,0.0],"flowers-purple":[2.64131,0.0,0.00631],"flowers-yellow":[4.70907,0.0,0.0],"flower-stems":[1.10147,0.0,0.00829],"spruce":[1.73258,0.0,0.01673],"pine":[0.99075,0.0,0.00467],"hedge":[0.87429,0.0,0.00707],"other":[1.47094,0.0,0.0084]};
function materialClass(rec,o){
 const n=rec.name.toLowerCase(),g=o.name.toLowerCase().replaceAll('_',' ');
 if(n.includes('lead-glass'))return 'glass';
 if(n.includes('dark lime mortar'))return 'facade-mortar';
 if(n.includes('perimeter rough'))return 'perimeter';
 if(n.includes('ashlar aged'))return 'facade';
 if(n.includes('niche')||n.includes('recess')||n.includes('saint'))return 'niche';
 if(n.includes('limestone')||n.includes('stone moulding'))return 'trim';
 if(n.includes('slate'))return 'roof';
 if(n.includes('forged iron'))return 'iron';
 if(n.includes('oak plank'))return 'oak';
 if(n.includes('moss and lawn'))return 'lawn';
 if(n.includes('flagstone mortar'))return 'path-joints';
 if(n.includes('field stone')||n.includes('fieldstone arrises'))return 'path-stone';
 if(n.includes('meadow blade'))return 'grass';
 if(n.includes('bark'))return g.startsWith('full detail')?'twigs':'bark';
 if(n.includes('ivy leaf'))return 'ivy';
 if(g.includes('flower stems'))return 'flower-stems';
 if(n.includes('foreground hedge'))return 'hedge';
 if(g.includes('rounded garden shrub leaf'))return 'shrub';
 if(n.includes('dense interior leaf shade'))return 'canopy-core';
 if(n.includes('sunlit emerald canopy')||n.includes('right woodland shade')||n.includes('deciduous broadleaf'))return g.includes('shrub')?'shrub':'deciduous';
 if(n.match(/^white \d/))return 'flowers-white';
 if(n.match(/^rose \d/))return 'flowers-rose';
 if(n.match(/^purple \d/))return 'flowers-purple';
 if(n.match(/^yellow \d/))return 'flowers-yellow';
 if(g.includes('flower stems'))return 'flower-stems';
 if(n.includes('old foreground pine'))return 'pine';
 if(n.includes('spruce foliage'))return 'spruce';
 if(g.includes('twig')||g.includes('petiole'))return 'twigs';
 return 'other'
}

function sourceNativeWeight(region){return region.includes('arbor_trunks')?.42:region.includes('oak_door')?.35:region.includes('roof_tiles')?.58:region.includes('ashlar_masonry')?.67:region.includes('mouldings')?.65:region.includes('flower')?.8:.80;}
function patchMaterial(m,rec,geometry,o){
 const baked=o.userData.nativeBakedMode, combined=baked==='COMBINED_RADIANCE'||baked==='COMBINED_INSTANCE_RADIANCE',inst=baked==='COMBINED_INSTANCE_RADIANCE';
 if(combined){m=new T.MeshBasicMaterial({color:0xffffff,side:T.DoubleSide,toneMapped:true,vertexColors:false});m.name=rec.name+' | native combined radiance';}
 else {m=m.clone();if(!geometry.attributes.uv&&m.map){m.map=null;m.normalMap=null;m.color.setRGB(...rec.baseColor.slice(0,3));}}
 const region=o.name,calClass=materialClass(rec,o),cal=nativeMaterialCalibration[calClass]??[1,0,0];
 // Bake uses source corner samples. Interpolate radiance linearly rather than
 // logarithmically, and mix a bounded per-pixel analytical diffuse estimate
 // where edge-biased corners do not sample the central panel surface.
 const nativeWeight=sourceNativeWeight(region);
 const floralFallback={"73":0.26798,"74":0.26449,"75":0.2566,"76":0.23388,"77":0.22039,"78":0.22169,"79":0.24504,"80":0.24516,"81":0.2549,"82":0.27452,"83":0.26127}[rec.id];
 const old=m.onBeforeCompile,oldkey=m.customProgramCacheKey,attr=!!geometry.attributes._native_light;
 m.onBeforeCompile=function(shader,r){old?.call(m,shader,r);shader.uniforms.uNativeLook={value:lut};
  if(attr){shader.vertexShader='attribute vec3 _native_light; varying vec3 vNativeLight;\n'+shader.vertexShader;shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvNativeLight=max(vec3(0.),exp2(_native_light*4.08746284125)-vec3(1.));');shader.fragmentShader='varying vec3 vNativeLight;\n'+shader.fragmentShader;}
  const decode=v=>'max(vec3(0.),exp2('+v+'*4.08746284125)-vec3(1.))';
  if(inst){shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb *= '+decode('vColor.xyz')+';');}
  else if(combined&&attr){const sourceColor=rec.baseColor.slice(0,3).map(x=>x.toFixed(7)).join(',');const resolved=floralFallback===undefined?'vNativeLight':'mix(vNativeLight,max(vNativeLight,vec3('+sourceColor+')*'+floralFallback.toFixed(5)+'),0.72)';shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','outgoingLight *= '+resolved+';\n#include <opaque_fragment>');}
  else if(baked==='DIFFUSE_IRRADIANCE'&&attr){
   // No duplicate dynamic diffuse: original Cycles incident diffuse/direct+indirect
   // light for unit albedo, multiply actual source procedural base material once.
   shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nvec3 bakedNative='+'vNativeLight'+';vec3 analyticalDiffuse=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse;reflectedLight.directDiffuse=vec3(0.0);reflectedLight.indirectDiffuse=mix(analyticalDiffuse,bakedNative*diffuseColor.rgb,'+nativeWeight.toFixed(2)+');float nativeSpecVisibility=clamp(max(max(bakedNative.r,bakedNative.g),bakedNative.b)*1.6,0.0,1.0);reflectedLight.directSpecular*=nativeSpecVisibility;');
  }
  shader.fragmentShader=shader.fragmentShader.replace('#include <tonemapping_fragment>',`float yCal=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));\nfloat gainCal=${cal[0].toFixed(5)};\nfloat deltaCal=max(0.,${cal[1].toFixed(5)}-yCal*gainCal)+${cal[2].toFixed(5)};\ngl_FragColor.rgb=gl_FragColor.rgb*gainCal+deltaCal*mix(vec3(1.),gl_FragColor.rgb/max(0.0001,yCal),step(.0001,yCal));\n#ifdef USE_FOG\nfloat sourceMist=clamp((vFogDepth-${meta.fog.start.toFixed(3)})/${meta.fog.depth.toFixed(3)},0.,1.)*${meta.fog.maxMix.toFixed(4)};gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(${meta.fog.color.join(',')}),sourceMist);\n#endif\n#include <tonemapping_fragment>`).replace('#include <fog_fragment>','');
 applySourceSlateGrade(shader,rec,calClass);
 };m.customProgramCacheKey=()=>oldkey?.call(m)+'|native-material-calibration-'+calClass+'-'+baked+'-'+attr+'-'+nativeWeight+'-'+(floralFallback===undefined?'base':rec.id)+(calClass==='roof'?'|source-slate-v1-'+rec.id:'');m.needsUpdate=true;return m;
}
function patchScene(obj){
 const patched=new Map,records=new Map(mats.map(x=>[x.id,x]));
 obj.traverse(o=>{if(!o.isMesh)return;const mat=o.material,rec=records.get(mat.userData.sourceMaterialID)??mats.find(x=>x.name===mat.name);if(!rec)return;
  for(const key of ['map','normalMap']){const t=mat[key];if(!t)continue;const texkey=mat.userData.sourceMaterialID+'|'+key;if(detailMap.has(texkey)){mat[key]=detailMap.get(texkey);if(t!==mat[key])t.dispose();}else detailMap.set(texkey,t);}
  const key=mat.uuid+'|'+!!o.geometry.attributes.uv+'|'+o.userData.nativeBakedMode+'|'+!!o.geometry.attributes._native_light+'|'+sourceNativeWeight(o.name)+'|'+materialClass(rec,o);
  if(!patched.has(key))patched.set(key,patchMaterial(mat,rec,o.geometry,o));o.material=patched.get(key);o.castShadow=false;o.receiveShadow=false;
 });
}
async function loadAsset(file,attach=true){const loader=new GLTFLoader();loader.setMeshoptDecoder(MeshoptDecoder);if(ktxLoader)loader.setKTX2Loader(ktxLoader);const data=await modelBytes(file);if(disposed||transferAbort.signal.aborted)throw new DOMException('Disposed','AbortError');const a=await loader.parseAsync(data,new URL('./',url(file)).href);if(disposed){dropGeometry(a.scene);throw new DOMException('Disposed','AbortError')}patchScene(a.scene);if(attach)scene.add(a.scene);return a.scene}
function setupLight(){
 RectAreaLightUniformsLib.init();const color=c=>new T.Color().setRGB(...c);const amb=meta.ambient;
 scene.add(new T.HemisphereLight(color(amb.color),new T.Color().setRGB(.20,.24,.15),amb.strength*1.45));
 for(const l of meta.lights){
  let mat=new T.Matrix4().set(...l.matrixWorld.flat()),p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();mat.decompose(p,q,s);
  if(l.type==='AREA'){
   const size=l.size??1,sy=l.sizeY??size,areaFactor=l.shape==='DISK'||l.shape==='ELLIPSE'?Math.sqrt(Math.PI/4):1;
   const w=size*areaFactor,h=(l.shape==='DISK'?size:sy)*areaFactor,area=w*h;
   const light=new T.RectAreaLight(color(l.color),l.energy/(Math.PI*Math.max(.001,area)),w,h);light.position.copy(p);light.quaternion.copy(q);scene.add(light);
  }else if(l.type==='SUN'){
   const dir=new T.Vector3(0,0,-1).applyQuaternion(q).normalize(),target=new T.Vector3(0,3,8);
   const light=new T.DirectionalLight(color(l.color),l.energy);light.position.copy(target).addScaledVector(dir,-35);light.target.position.copy(target);scene.add(light,light.target);light.castShadow=false;light.shadow.mapSize.set(1024,1024);Object.assign(light.shadow.camera,{left:-25,right:25,top:25,bottom:-25,near:1,far:90});light.shadow.bias=-.0003;light.shadow.normalBias=.035;renderer.shadowMap.enabled=light.castShadow;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
  }
 }
}

function details(){
 return {...audit,renderedTriangles:renderer.info.render.triangles,drawCalls:renderer.info.render.calls,resolution:[renderer.domElement.width,renderer.domElement.height],viewport:[W,H],textures:renderer.info.memory.textures,geometries:renderer.info.memory.geometries,camera:[...camera.position],portraitScale,coarse,dpr:renderer.getPixelRatio(),actualGeometry:!!overview,nearReady:!!nearGroup,perimeterReady:!!perimeterGroup,walkReady,walkRequested,walkFailed,walkBounds:walker.bounds,physicalPose:walker.pose.slice(),physicalTarget:walker.pose.slice(),lastCompletedPose:lastCompletedPose.slice(),completedFrames,renderedPoses:poses.slice(),walkDistance:walker.distance,collisionCount:walker.collisions,velocity:walker.velocity.slice(),settled:!walker.active()&&!drawFence&&!dirty&&!differing(walker.pose,current),motionRaster:false,renderSizes:[...renderSizes],door:doorScreen(),tier,mobileLimit,suspended:root.dataset.suspended==='true'}
}
try{
 [meta,mats,release]=await Promise.all([json('./scene.json'),json('./materials.json'),json('./walk-release-v1.json')]);phase('metadata');
 renderer=new T.WebGLRenderer({antialias:!coarse,alpha:false,preserveDrawingBuffer:true});renderer.outputColorSpace=T.SRGBColorSpace;gl=renderer.getContext();
 renderer.domElement.setAttribute('aria-hidden','true');renderer.domElement.addEventListener('webglcontextlost',contextLoss);root.append(renderer.domElement);
 scene=new T.Scene();scene.background=new T.Color('#7596b8');scene.fog=new T.Fog(new T.Color().setRGB(...meta.fog.color),meta.fog.start,meta.fog.start+meta.fog.depth);
 initCamera();resize(true);setupLight();
 // Optional, evidence-gated mobile source subset. Existing releases without this
 // manifest field continue to use the exact same compressed general overview.
 const homepage=meta.homepageAssets||{};
 generalFile=homepage.overview||generalFile;mobileFile=homepage.mobileOverview||null;mobileLimit=Number(homepage.mobileMaxAspect)||1.15;
 tier=mobileFile&&coarse&&W/H<=mobileLimit?'mobile':'general';walker.limits(baseBounds());
 ktxLoader=makeKTX();

 // Independent fetch/decode work overlaps rather than waiting for LUT/sky before GLB.
 await Promise.all([
  setupLUT().then(()=>phase('native-look')),
  new T.CubeTextureLoader().loadAsync(['nx.webp','px.webp','py.webp','ny.webp','pz.webp','nz.webp'].map(x=>url('./sky/'+x))).then(x=>{cube=x;cube.colorSpace=T.SRGBColorSpace;scene.background=cube;phase('authored-sky')}),
  loadAsset(tier==='mobile'?mobileFile:generalFile).then(x=>{overview=x;phase(tier+'-overview-asset-ready')})
 ]);
 // Parallel shader preparation where the browser supports it. The CG and
 // original controls remain live throughout; no empty framebuffer is shown.
 // Do not perform first-frame shader preparation on a different native page.
 // An in-flight fetch may finish, but the GPU upload waits for the Gateway.
 const waiting=performance.now();while(!canRender()){
  if(shouldCancel()||performance.now()-waiting>30000)throw new DOMException('Gateway inactive','AbortError');
  await new Promise(resolve=>setTimeout(resolve,120));
 }
 // If rotation happened during the initial download, never show a mobile
 // subset outside its proven frustum: keep native CG until general geometry.
 if(tier==='mobile'&&stageW()/stageH()>mobileLimit){const x=await loadAsset(generalFile,false);scene.remove(overview);dropGeometry(overview);overview=x;scene.add(x);tier='general';walker.limits(BASE_GENERAL);phase('general-overview-ready-before-first-frame')}
 await new Promise(resolve=>setTimeout(resolve,0));phase('frame-preparation');
 findDoor();resize();applyPose();render();phase('overview-frame-submitted');await waitForFirstFrame();audit.firstFrame=true;onPose(doorScreen());audit.firstFrameMS=Math.round(performance.now()-start);phase('overview-frame-complete');
 ktxLoader.dispose();ktxLoader=null;
 observer=new ResizeObserver(()=>{
  if(!live||!root.isConnected||!root.clientWidth||!root.clientHeight)return;
  const a=stageW()/stageH();
  if((tier==='mobile'&&a>mobileLimit)||Math.abs(Math.log(a/(W/H)))>.16)suspend();
  clearTimeout(resizeTimer);resizeTimer=setTimeout(resizeWhenReady,100);
 });observer.observe(root);
 return {activity,input,stopInput,look,prepareWalk:ensureWalk,reset,approach,hitDoor,nearDoor,doorScreen,details,dispose,refresh(){resizeWhenReady();onPose(doorScreen())},canvas:renderer.domElement};
}catch(e){audit.errors.push(String(e?.message??e));dispose();throw e}
}
