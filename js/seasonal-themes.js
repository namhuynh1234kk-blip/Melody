/* MelodyVN Seasonal Theme Controller — uses the exact uploaded artwork atlas. */
(() => {
  const API = '/api/settings/season';
  const ATLAS_URL = '/assets/seasons/season-atlas.webp.b64';
  const SEASONS = {
    basic: { label: 'Giao diện gốc', position: '0% 0%' },
    spring: { label: '🌸 Mùa xuân', position: '0% 0%' },
    summer: { label: '☀️ Mùa hạ', position: '100% 0%' },
    autumn: { label: '🍂 Mùa thu', position: '0% 100%' },
    winter: { label: '❄️ Mùa đông', position: '100% 100%' }
  };

  function getUser() {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); }
    catch (_) { return null; }
  }

  async function loadArtwork() {
    const response = await fetch(ATLAS_URL, { cache: 'force-cache' });
    if (!response.ok) throw new Error('Không tải được ảnh nền mùa (' + response.status + ')');
    const encoded = (await response.text()).trim().replace(/\\s+/g, '');
    if (!encoded || !/^[A-Za-z0-9+/]+=*$/.test(encoded)) {
      throw new Error('Dữ liệu ảnh nền mùa không hợp lệ');
    }
    document.documentElement.style.setProperty(
      '--season-atlas-image',
      'url("data:image/webp;base64,' + encoded + '")'
    );
  }

  function applySeason(season) {
    if (!Object.prototype.hasOwnProperty.call(SEASONS, season)) season = 'basic';
    const root = document.documentElement;
    if (season === 'basic') {
      root.removeAttribute('data-season');
      root.style.removeProperty('--season-background-position');
      delete root.dataset.seasonLabel;
    } else {
      root.setAttribute('data-season', season);
      root.style.setProperty('--season-background-position', SEASONS[season].position);
      root.dataset.seasonLabel = SEASONS[season].label;
    }
    const select = document.getElementById('season-theme-select');
    if (select) select.value = season;
  }

  function setupAdminPanel() {
    const panel = document.getElementById('season-admin-panel');
    if (panel && getUser()?.role === 'admin') panel.style.display = 'block';
  }

  async function loadSeason() {
    try {
      await loadArtwork();
      const response = await fetch(API, { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      applySeason(data.season);
    } catch (error) {
      console.error('Season theme loading failed:', error);
      applySeason('basic');
      const status = document.getElementById('season-admin-status');
      if (status) status.textContent = 'Không tải được ảnh nền/giao diện mùa: ' + error.message;
    }
  }

  async function saveSeason() {
    const select = document.getElementById('season-theme-select');
    const status = document.getElementById('season-admin-status');
    const button = document.getElementById('season-theme-apply');
    const token = localStorage.getItem('token') || '';
    if (!select || !token) {
      if (status) status.textContent = 'Bạn cần đăng nhập admin.';
      return;
    }
    if (button) { button.disabled = true; button.textContent = 'Đang áp dụng...'; }
    if (status) status.textContent = 'Đang lưu giao diện cho toàn hệ thống...';
    try {
      const response = await fetch(API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': token },
        body: JSON.stringify({ season: select.value })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || 'Không thể lưu theme');
      applySeason(data.season);
      if (status) status.textContent = '✓ Đã áp dụng ' + SEASONS[data.season].label + ' cho tất cả người dùng.';
    } catch (error) {
      if (status) status.textContent = '✕ ' + error.message;
    } finally {
      if (button) { button.disabled = false; button.textContent = '✓ Áp dụng toàn hệ thống'; }
    }
  }

  window.applyMelodySeason = applySeason;
  window.saveMelodySeason = saveSeason;
  document.addEventListener('DOMContentLoaded', () => {
    setupAdminPanel();
    loadSeason();
  });
})();
