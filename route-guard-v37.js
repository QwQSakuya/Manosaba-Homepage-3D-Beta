// Earliest static guard: manually typed/legacy hashes and programmatic native
// route choices leave the lightweight Theatre before its absent page chunks load.
(()=>{
 const original='https://manosaba-library.com/';
 const library=new URL('/Manosaba-Library-3D-Beta/',location.origin).href;
 const routes=/^#(?:story|cast|dialogue|records|evidence|gallery|audio|archive|credits|workshop|library)(?:\/|$)/;
 function canonical(hash){
  if(hash==='#story')return library;
  return routes.test(hash)?original+hash:null;
 }
 function guard(){const target=canonical(location.hash);if(!target)return false;location.replace(target);return true}
 window.__manosabaHomepageCanonicalDestination=canonical;
 window.__manosabaHomepageRouteGuard=guard;
 window.addEventListener('hashchange',e=>{if(guard())e.stopImmediatePropagation()},true);
 guard();
})();
