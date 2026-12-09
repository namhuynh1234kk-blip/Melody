/* MelodyVN Seasonal Theme Controller */
(() => {
  const API='/api/settings/season';
  const SEASONS={basic:'Basic',spring:'🌸 Mùa xuân',summer:'☀️ Mùa hạ',autumn:'🍂 Mùa thu',winter:'❄️ Mùa đông'};
  function getUser(){try{return JSON.parse(localStorage.getItem('user')||'null')}catch(_){return null}}
  function applySeason(season){
    if(!Object.prototype.hasOwnProperty.call(SEASONS,season)) season='basic';
    const root=document.documentElement;
    if(season==='basic'){root.removeAttribute('data-season');delete root.dataset.seasonLabel;}
    else {root.setAttribute('data-season',season);root.dataset.seasonLabel=SEASONS[season];}
    const select=document.getElementById('season-theme-select'); if(select) select.value=season;
  }
  function setupAdminPanel(){
    const panel=document.getElementById('season-admin-panel');
    if(!panel)return;
    const isAdmin=getUser()?.role==='admin';
    panel.style.display=isAdmin?'block':'none';
    panel.setAttribute('aria-hidden',isAdmin?'false':'true');
  }
  async function loadSeason(){
    try{const response=await fetch(API,{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);const data=await response.json();applySeason(data.season);}
    catch(error){console.warn('Không tải được theme, trở về Basic:',error);applySeason('basic');}
  }
  async function saveSeason(){
    const select=document.getElementById('season-theme-select'),status=document.getElementById('season-admin-status'),button=document.getElementById('season-theme-apply'),token=localStorage.getItem('token')||'';
    if(!select||!token){if(status)status.textContent='Bạn cần đăng nhập admin.';return;}
    if(button){button.disabled=true;button.textContent='Đang áp dụng...';}
    if(status)status.textContent='Đang lưu giao diện cho toàn hệ thống...';
    try{
      const response=await fetch(API,{method:'PUT',headers:{'Content-Type':'application/json','Authorization':token},body:JSON.stringify({season:select.value})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.success)throw new Error(data.error||'Không thể lưu theme');
      applySeason(data.season);if(status)status.textContent='✓ Đã áp dụng '+SEASONS[data.season]+' cho tất cả người dùng.';
    }catch(error){if(status)status.textContent='✕ '+error.message;}
    finally{if(button){button.disabled=false;button.textContent='✓ Áp dụng toàn hệ thống';}}
  }
  window.applyMelodySeason=applySeason;window.saveMelodySeason=saveSeason;
  document.addEventListener('DOMContentLoaded',()=>{setupAdminPanel();loadSeason();});
})();
