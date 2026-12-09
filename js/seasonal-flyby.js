/* MelodyVN Seasonal Flyby: one lightweight decorative pass every 45s. */
(() => {
  'use strict';
  const API='/api/settings/seasonal-flyby';
  const INTERVAL=45000;
  const ASSETS={
    spring:'assets/flyby/spring-hot-air-balloon.webp',
    summer:'assets/flyby/summer-tour-plane.webp',
    autumn:'assets/flyby/autumn-steam-train.webp',
    winter:'assets/flyby/winter-santa-reindeer.webp'
  };
  let enabled=false, timer=null, active=false, lastSeason='basic';
  const user=()=>{try{return JSON.parse(localStorage.getItem('user')||'null')}catch(_){return null}};
  const currentSeason=()=>document.documentElement.dataset.season||'basic';
  function stop(){if(timer){clearInterval(timer);timer=null;}document.querySelectorAll('.melody-season-flyby').forEach(n=>n.remove());active=false;}
  function fly(){
    const season=currentSeason();
    if(!enabled||season==='basic'||!ASSETS[season]||document.hidden||active||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const img=document.createElement('img');
    img.className='melody-season-flyby';
    img.alt='';
    img.setAttribute('aria-hidden','true');
    img.decoding='async';
    img.draggable=false;
    img.src=ASSETS[season];
    img.addEventListener('error',()=>{img.remove();active=false;console.warn('[Seasonal Flyby] Chưa tìm thấy ảnh:',ASSETS[season]);},{once:true});
    img.addEventListener('animationend',()=>{img.remove();active=false;},{once:true});
    img.style.top=(12+Math.random()*25)+'vh';
    document.body.appendChild(img);
    active=true;
  }
  function schedule(){stop();if(enabled&&currentSeason()!=='basic'){timer=setInterval(fly,INTERVAL);}}
  async function loadSetting(){
    try{const res=await fetch(API,{cache:'no-store'});if(!res.ok)throw new Error('HTTP '+res.status);const data=await res.json();enabled=!!data.enabled;}
    catch(error){enabled=false;console.warn('[Seasonal Flyby] Không tải được cài đặt:',error);}
    const control=document.getElementById('season-flyby-enabled');
    if(control)control.checked=enabled;
    schedule();
  }
  async function saveSetting(value){
    const status=document.getElementById('season-admin-status'),control=document.getElementById('season-flyby-enabled');
    if(user()?.role!=='admin'){if(status)status.textContent='Chỉ admin mới được thay đổi cài đặt.';if(control)control.checked=enabled;return;}
    if(control)control.disabled=true;
    try{
      const res=await fetch(API,{method:'PUT',headers:{'Content-Type':'application/json','Authorization':localStorage.getItem('token')||''},body:JSON.stringify({enabled:value})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.success)throw new Error(data.error||'Không thể lưu cài đặt');
      enabled=!!data.enabled;if(status)status.textContent=enabled?'✓ Đã bật hiệu ứng bay cho toàn hệ thống.':'✓ Đã tắt hiệu ứng bay cho toàn hệ thống.';
      schedule();
    }catch(error){if(control)control.checked=enabled;if(status)status.textContent='✕ '+error.message;}
    finally{if(control)control.disabled=false;}
  }
  document.addEventListener('DOMContentLoaded',()=>{
    const control=document.getElementById('season-flyby-enabled');
    if(control)control.addEventListener('change',()=>saveSetting(control.checked));
    loadSetting();
  });
  window.addEventListener('melody:season-change',schedule);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){stop();}else{schedule();}});
})();
