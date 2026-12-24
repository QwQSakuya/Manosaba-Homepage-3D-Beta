// Retain the native header/directory Story anchors, now routed through
// physical entrance camera travel. The independent existing beta is still the
// exact destination; a future connected mansion is not fabricated here.
const raw=document.querySelector('meta[name="manosaba-library-entry"]')?.content;
const target=new URL(raw||'/Manosaba-Library-3D-Beta/',location.origin);
const selector='main .house-links a, dialog.menu .directory a, .spatial-door-link';
const marked='data-theatre-library-route';let queued=false;
function match(a){return !!(a?.matches(selector)&&(a.classList.contains('spatial-door-link')||a.hasAttribute(marked)||a.getAttribute('href')==='#story'))}
function refresh(){queued=false;if(document.querySelector('astro-island[ssr]'))return;for(const a of document.querySelectorAll(selector))if(match(a)){if(!a.hasAttribute(marked))a.setAttribute(marked,'');if(a.href!==target.href)a.href=target.href}}
function queue(){if(!queued){queued=true;queueMicrotask(refresh)}}
document.addEventListener('click',e=>{
 if(e.defaultPrevented)return;const a=e.target?.closest?.('a');
 if(!match(a)){if(a)window.entranceSpatialCancel?.();return}
 if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||a.hasAttribute('download')||(a.target&&a.target!=='_self'))return;
 e.preventDefault();if(!window.entranceSpatialNavigate?.(target.href,{physical:a.classList.contains('spatial-door-link')}))location.assign(target.href)
},true);
new MutationObserver(queue).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','ssr','data-page']});window.addEventListener('pageshow',queue);queue();
