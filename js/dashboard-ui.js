/* Melody dashboard presentation layer.
 * Keeps the existing playback, playlist, auth and room logic intact.
 */
(function () {
  'use strict';

  const escapeText = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  function renderRightRecommendations() {
    const target = document.getElementById('melody-right-recommendations');
    const songs = Array.isArray(window.songs) ? window.songs : [];
    if (!target) return;

    if (!songs.length) {
      target.innerHTML = '<div class="melody-right-empty">Chưa có bài hát để đề xuất.</div>';
      return;
    }

    const picks = [...songs]
      .sort((a, b) => Number(b.play_count || 0) - Number(a.play_count || 0))
      .slice(0, 9);

    target.innerHTML = picks.map((song) => {
      const id = Number(song.id);
      return `
        <button type="button" class="melody-right-song" onclick="playRecommendedSong(${id})" title="Phát ${escapeText(song.title)}">
          <img src="${escapeText(song.cover || '')}" alt="" loading="lazy" onerror="this.src='https://picsum.photos/seed/melody/100/100'">
          <span>
            <span class="melody-right-song-title">${escapeText(song.title || 'Không tên')}</span>
            <span class="melody-right-song-artist">${escapeText(song.artist || 'Nghệ sĩ')}</span>
          </span>
          <span class="melody-right-song-duration"><i class="fas fa-play"></i></span>
        </button>`;
    }).join('');
  }

  function renderFeaturedArtists() {
    const target = document.getElementById('melody-featured-artists');
    const songs = Array.isArray(window.songs) ? window.songs : [];
    if (!target) return;

    const artists = [];
    const seen = new Set();
    songs.forEach((song) => {
      const name = String(song.artist || '').trim();
      const key = name.toLocaleLowerCase();
      if (!name || seen.has(key)) return;
      seen.add(key);
      artists.push({ name, cover: song.cover || '' });
    });

    if (!artists.length) {
      target.innerHTML = '<div class="melody-right-empty">Chưa có dữ liệu nghệ sĩ.</div>';
      return;
    }

    target.innerHTML = artists.slice(0, 12).map((artist) => `
      <button type="button" class="melody-artist-item" title="${escapeText(artist.name)}" onclick="showDiscover()">
        <img src="${escapeText(artist.cover)}" alt="${escapeText(artist.name)}" loading="lazy" onerror="this.src='https://picsum.photos/seed/artist/120/120'">
        <span>${escapeText(artist.name)}</span>
      </button>`).join('');
  }

  function renderHeroFromSongs() {
    const songs = Array.isArray(window.songs) ? window.songs : [];
    const cards = document.querySelectorAll('.melody-hero-card');
    if (!songs.length || !cards.length) return;

    const selections = [songs[0], songs[Math.floor(songs.length / 2)], songs[songs.length - 1]];
    cards.forEach((card, index) => {
      const song = selections[index];
      if (!song) return;
      if (song.cover) card.style.backgroundImage =
        'linear-gradient(90deg,rgba(9,10,37,.82),rgba(9,10,37,.16)),url("' + String(song.cover).replace(/["\\]/g, '') + '")';
      const heading = card.querySelector('h3');
      const description = card.querySelector('p');
      const button = card.querySelector('button');
      if (heading) heading.textContent = song.title || heading.textContent;
      if (description) description.textContent = song.artist || description.textContent;
      if (button) button.onclick = () => {
        const songId = Number(song.id);
        if (Number.isFinite(songId) && typeof window.playRecommendedSong === 'function') {
          window.playRecommendedSong(songId);
        }
      };
    });
  }

  function renderDashboard() {
    renderRightRecommendations();
    renderFeaturedArtists();
    renderHeroFromSongs();
  }

  const originalFetchSongs = window.fetchSongs;
  if (typeof originalFetchSongs === 'function') {
    window.fetchSongs = async function (...args) {
      const result = await originalFetchSongs.apply(this, args);
      renderDashboard();
      return result;
    };
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderDashboard();
    const player = document.getElementById('player');
    const rail = document.getElementById('melody-right-sidebar');
    if (player && rail && !rail.contains(player)) {
      const playerSection = rail.querySelector('.melody-now-playing-section');
      if (playerSection) playerSection.appendChild(player);
    }
  });

  window.renderMelodyDashboard = renderDashboard;
})();
