// Preserve the real native Theatre UI. Its other pages live on the complete
// original static origin, not in this deliberately lightweight homepage beta.
const resolve=window.__manosabaHomepageCanonicalDestination;
const original='https://manosaba-library.com/';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let queued=false,pending=null;
function target(a){
 if(!a||a.tagName!=='A')return null;
 const href=a.getAttribute('href')||'';
 if(href.startsWith('#')&&href!=='#story'){
  const dest=resolve?.(href);
  if(dest?.startsWith(original+'#'))return dest;
 }
 if(a.hasAttribute('data-canonical-route')){
  const u=new URL(href,location.href);
  if(u.origin==='https://manosaba-library.com'&&u.pathname==='/'&&u.hash&&resolve?.(u.hash)===u.href)return u.href;
 }
 return null;
}
function refresh(){
 queued=false;
 if(document.querySelector('astro-island[ssr]'))return;
 for(const a of document.querySelectorAll('main a[href]')){
  const dest=target(a);
  if(dest){
   if(!a.hasAttribute('data-canonical-route'))a.setAttribute('data-canonical-route','');
   if(a.href!==dest)a.href=dest;
  }
 }
}
function queue(){if(!queued){queued=true;queueMicrotask(refresh)}}
function clear(){if(pending){clearTimeout(pending.timer);pending.leaf?.remove();pending=null}}
function go(url){location.assign(url)}
function depart(e){
 if(e.defaultPrevented)return;
 const a=e.target?.closest?.('a'), url=target(a);
 if(!url){if(pending&&a)clear();return}
 if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||a.hasAttribute('download')||(a.target&&a.target!=='_self'))return;
 e.preventDefault();if(pending)return;
 const main=document.querySelector('main[data-page="theatre"]');
 const motion=main?.dataset.mode==='full'&&main.dataset.motion==='on'&&!reduced.matches&&!navigator.connection?.saveData;
 const native=main?.querySelector('.page-turn');
 if(!motion||!native){go(url);return}
 document.querySelector('dialog[open] button.plate-close')?.click();
 const leaf=native.cloneNode(false);leaf.dataset.canonicalDeparting='';leaf.setAttribute('aria-hidden','true');main.append(leaf);
 if(getComputedStyle(leaf).animationName==='none'||getComputedStyle(leaf).display==='none'){leaf.remove();go(url);return}
 pending={leaf, url,timer:setTimeout(()=>go(url),220)};
}
if(typeof resolve==='function'){
 document.addEventListener('click',depart,true);
 new MutationObserver(queue).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','ssr','data-page']});
 window.addEventListener('pageshow',()=>{clear();queue()});
 window.addEventListener('pagehide',clear);
 reduced.addEventListener?.('change',()=>{if(pending){const url=pending.url;clear();go(url)}});
 queue();
}
