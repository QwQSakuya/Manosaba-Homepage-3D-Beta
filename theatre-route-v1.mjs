// An additive adapter for the already-existing Memory Theatre Story link.
// The release host declares the genuine Row406 route; no guessed routes, no
// new UI, no jump into an unbuilt entrance/interior.
const raw=document.querySelector('meta[name="manosaba-library-entry"]')?.content;
const matchedDestination=document.querySelector('meta[name="manosaba-library-match"]')?.content==='1';
let target=null;
try{
  if(raw){
    const candidate=new URL(raw,location.href);
    if(candidate.origin===location.origin&&/^https?:$/.test(candidate.protocol)&&!candidate.hash&&candidate.pathname!==location.pathname)target=candidate;
  }
}catch{}
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const originalStoryLinks='main .house-links a, dialog.menu .directory a';
const marked='data-theatre-library-route';
let pending=null,queued=false;
function theatre(){return document.querySelector('main[data-page="theatre"]')}
function original(a){return a?.getAttribute('href')==='#story'||a?.hasAttribute(marked)}
function eligible(a){return !!(target&&theatre()&&a?.matches(originalStoryLinks)&&original(a))}
function refresh(){
  queued=false;
  // Avoid modifying Astro's server-rendered markup before React hydration.
  if(document.querySelector('astro-island[ssr]'))return;
  for(const a of document.querySelectorAll(originalStoryLinks)){
    if(eligible(a)){
      if(!a.hasAttribute(marked))a.setAttribute(marked,'');
      if(a.href!==target.href)a.href=target.href;
    }else if(a.hasAttribute(marked)){
      a.removeAttribute(marked);
      if(a.href===target?.href)a.setAttribute('href','#story');
    }
  }
}
function queue(){if(!queued){queued=true;queueMicrotask(refresh)}}
function motionEnabled(main){return main?.dataset.mode==='full'&&main.dataset.motion==='on'&&!reduced.matches&&!navigator.connection?.saveData}
function isSettledLibrary(main){
  const projection=main.querySelector('.projection');
  const image=projection?.querySelector(':scope > .exposure.current img.scene');
  return projection?.dataset.cut==='idle'&&!!image?.complete&&image.naturalWidth>700&&/\/Background_012_001\.[^/]+\.webp(?:[?#]|$)/.test(image.currentSrc||image.src);
}
function clear(){
  if(pending){
    clearTimeout(pending.timer);pending.leaf?.remove();pending=null;
  }
}
function go(url){location.assign(url)}
function closeNativeMenu(){document.querySelector('dialog.menu[open] button.plate-close')?.click()}
function leaveWithNativeWipe(main,url){
  // Replay the existing page-turn element and its native stylesheet only.
  // The user sees the same directional glass language as native route changes.
  const existing=main.querySelector('.page-turn');
  if(!existing){go(url);return}
  const leaf=existing.cloneNode(false);
  leaf.setAttribute('aria-hidden','true');
  leaf.dataset.theatreDeparting='';
  closeNativeMenu();
  main.append(leaf);
  const animation=getComputedStyle(leaf).animationName;
  if(animation==='none'||getComputedStyle(leaf).display==='none'){
    leaf.remove();go(url);return;
  }
  pending={leaf,timer:setTimeout(()=>go(url),220)};
}
function follow(e){
  if(e.defaultPrevented)return;
  const a=e.target?.closest?.('a');
  if(!eligible(a)){
    // Any later, different navigation wins. Do not hold the user hostage
    // to a pending visual flourish.
    if(pending&&a)clear();
    return;
  }
  if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||a.hasAttribute('download')||(a.target&&a.target!=='_self'))return;
  e.preventDefault();
  // A double tap cannot issue two route changes.
  if(pending)return;
  const main=theatre();
  const url=new URL(target);
  if(!motionEnabled(main)){go(url);return}
  if(isSettledLibrary(main)){
    // The destination's optional one-shot handoff retains exactly this CG
    // behind its existing native loader and dissolves after its actual render.
    if(matchedDestination)url.searchParams.set('entry','theatre-library');
    closeNativeMenu();go(url);return;
  }
  leaveWithNativeWipe(main,url);
}
if(target){
  document.addEventListener('click',follow,true);
  // Preserve standard copy/new-tab behavior by giving the native links the
  // actual target URL once hydration is complete. The capture handler also
  // covers an unusually early click on the unhydrated SSR anchor.
  new MutationObserver(queue).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','ssr','data-page']});
  window.addEventListener('pageshow',()=>{clear();queue()});
  window.addEventListener('pagehide',clear);
  reduced.addEventListener?.('change',()=>{if(pending){clear();go(target)}});
  queue();
}
