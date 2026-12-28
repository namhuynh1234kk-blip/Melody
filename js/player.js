// js/player.js
let audio = null;
let youtubePlayer = null;
let currentSongIndex = 0; 
let isPlaying = false;
    window.melodyAIPlaybackChanged?.(false); 
let playQueue = [];
let nextPopupLocked = false;
let currentQueueIndex = -1;
let nextPopupShown = false;

let lastTrackedSongId = null;
let lastTrackedSongAt = 0;
let currentListeningHistoryId = null;
let lastHistoryProgressSentAt = 0;

function listeningHistoryApiUrl(path) {
    return (typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : '') + path;
}

async function trackMelodyPlay(song) {
    const songId = Number(song?.id);
    if (!Number.isInteger(songId) || songId <= 0) return;

    const now = Date.now();
    if (lastTrackedSongId === songId && now - lastTrackedSongAt < 30000) return;

    lastTrackedSongId = songId;
    lastTrackedSongAt = now;
    currentListeningHistoryId = null;
    lastHistoryProgressSentAt = 0;

    try {
        const response = await fetch(
            listeningHistoryApiUrl('/api/songs/' + songId + '/play'),
            {
                method: 'POST',
                headers: {
                    'Authorization': localStorage.getItem('token') || '',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ source: 'player' })
            }
        );

        if (!response.ok) return;
        const data = await response.json();
        currentListeningHistoryId = data.historyId || null;
    } catch (error) {
        console.warn('⚠️ Không ghi nhận được lịch sử nghe:', error);
    }
}

function getListeningHistoryPlaybackSeconds() {
    const song = window.songs?.[currentSongIndex];
    const src = String(song?.src || '').toLowerCase();
    const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');

    // Chỉ đọc đúng nguồn đang phát; audio có thể vẫn tồn tại khi phát YouTube.
    if (isYoutube) {
        if (youtubePlayer?.getCurrentTime) {
            try {
                const seconds = Number(youtubePlayer.getCurrentTime());
                return Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
            } catch (_) {}
        }
        return 0;
    }

    if (audio && Number.isFinite(audio.currentTime)) {
        return Math.max(0, Math.floor(audio.currentTime));
    }

    return 0;
}

async function updateListeningHistoryProgress(completed = false, force = false) {
    if (!currentListeningHistoryId) return;

    const now = Date.now();
    if (!force && now - lastHistoryProgressSentAt < 10000) return;

    const seconds = getListeningHistoryPlaybackSeconds();
    if (seconds < 1 && !completed) return;

    lastHistoryProgressSentAt = now;
    try {
        await fetch(
            listeningHistoryApiUrl('/api/listening-history/' + currentListeningHistoryId),
            {
                method: 'PATCH',
                headers: {
                    'Authorization': localStorage.getItem('token') || '',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    listenedSeconds: seconds,
                    completed
                }),
                keepalive: true
            }
        );
    } catch (error) {
        console.warn('⚠️ Không cập nhật được tiến trình nghe:', error);
    }
}

// ====================== INIT ======================
function initPlayer() {
    audio = new Audio();
    audio.volume = 1;
    audio.addEventListener('timeupdate', () => {
        updateProgress();
        updateListeningHistoryProgress(false);
        if (window.__melodyLyricsVisible) {
            updateLyrics();
        }
    });
    audio.addEventListener('play', () => {
        const song = window.songs?.[currentSongIndex];
        const src = String(song?.src || '').toLowerCase();
        if (!src.includes('youtube.com') && !src.includes('youtu.be')) {
            setMelodyPlaybackState(true);
        }
    });
    audio.addEventListener('pause', () => {
        const song = window.songs?.[currentSongIndex];
        const src = String(song?.src || '').toLowerCase();
        // audio.pause() cũng được gọi khi chuyển sang YouTube; chỉ cập nhật UI
        // nếu MP3 mới là nguồn phát hiện tại.
        if (!src.includes('youtube.com') && !src.includes('youtu.be')) {
            setMelodyPlaybackState(false);
        }
    });
    audio.addEventListener('ended', async () => {
        setMelodyPlaybackState(false);
        await updateListeningHistoryProgress(true, true);
        handleSongEnded();
    });
audio.addEventListener('error', () => { alert("Không phát được file MP3 này"); });

    // YouTube không phát event timeupdate như MP3, nên cần timer riêng.
    if (!window.__melodyListeningHistoryTimer) {
        window.__melodyListeningHistoryTimer = setInterval(() => {
            if (isPlaying) updateListeningHistoryProgress(false);
        }, 10000);
    }
}

// ====================== PLAYER UI ======================
function initPlayerUI() {
    const playerHTML = `
    <button
      id="player-hide-btn"
      type="button"
      class="player-collapse-btn"
      onclick="toggleMelodyPlayer(false)"
      aria-label="Ẩn thanh phát nhạc"
      title="Ẩn thanh phát nhạc"
    >
      <i class="fas fa-chevron-down"></i>
    </button>

    <div class="player-shell">
      <div class="player-track-info flex items-center gap-3">
        <div class="player-cover-wrap">
          <img id="now-cover" src="https://picsum.photos/id/1015/300/300"
               class="player-cover w-14 h-14 rounded-xl object-cover record-spin paused">
          <span class="player-cover-glow"></span>
        </div>
        <div class="min-w-0">
          <div class="player-eyebrow"><span></span> ĐANG PHÁT</div>
          <div id="now-title" class="font-semibold text-sm truncate">Chưa phát bài nào</div>
          <div id="now-artist" class="text-xs text-zinc-400 truncate">MelodyVN</div>
        </div>
      </div>

      <div class="player-main">
        <div class="player-controls">
          <button onclick="prevSong()" aria-label="Bài trước"><i class="fas fa-backward-step"></i></button>
          <button id="play-btn" onclick="togglePlay()" aria-label="Phát hoặc tạm dừng">
            <i class="fas fa-play"></i>
          </button>
          <button onclick="nextSong()" aria-label="Bài tiếp theo"><i class="fas fa-forward-step"></i></button>
        </div>

        <div class="player-progress">
          <span id="current-time">0:00</span>
          <input type="range" id="progress" value="0" min="0" max="100" step="0.1" aria-label="Tiến trình">
          <span id="duration">0:00</span>
        </div>
      </div>

      <div class="player-options">
        <div class="player-option">
          <i class="fas fa-gauge-high"></i>
          <select id="speed-control" aria-label="Tốc độ phát">
            <option value="0.5">0.5x</option><option value="0.75">0.75x</option>
            <option value="1" selected>1x</option><option value="1.25">1.25x</option>
            <option value="1.5">1.5x</option><option value="2">2x</option>
          </select>
        </div>
        <div class="player-option player-volume">
          <i class="fas fa-volume-high"></i>
          <input id="volume-control" type="range" min="0" max="100" value="100" aria-label="Âm lượng">
        </div>
        <button id="like-btn" onclick="toggleCurrentSongLike()" aria-label="Yêu thích">
          <i class="fas fa-heart"></i>
        </button>
        
        <button id="visualizer-btn" onclick="toggleMelodyVisualizer()" aria-label="Visualizer" title="Visualizer">
          <i class="fas fa-wave-square"></i>
        </button>

        <button id="lyrics-btn" onclick="toggleMelodyLyrics()" aria-label="Lời bài hát" title="Lời bài hát">
          <i class="fas fa-music"></i>
        </button>

        <button id="video-mode-btn" onclick="openMelodyVideo()" aria-label="Xem video bài hát" title="Xem video bài hát">
          <i class="fas fa-video"></i>
        </button>

<button onclick="toggleQueuePanel()" aria-label="Hàng đợi">
          <i class="fas fa-list"></i>
        </button>
      </div>
    </div>

    <div id="melody-video-modal" role="dialog" aria-label="Video bài hát đang phát"
      style="display:none;position:fixed;right:24px;bottom:112px;width:min(560px,calc(100vw - 28px));z-index:10050;background:#111113;border:1px solid rgba(255,255,255,.14);border-radius:16px;box-shadow:0 18px 60px rgba(0,0,0,.55);overflow:hidden;">
      <div id="melody-video-dragbar" style="height:46px;display:flex;align-items:center;gap:10px;padding:0 12px;background:#1b1b1f;color:#fff;cursor:move;user-select:none;touch-action:none;">
        <i class="fas fa-grip-lines" style="color:#a1a1aa"></i>
        <div id="melody-video-heading" style="min-width:0;flex:1;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Video đang phát</div>
        <button id="melody-video-size-btn" type="button" onclick="toggleMelodyVideoSize()" aria-label="Thu nhỏ video" title="Thu nhỏ video" style="width:32px;height:32px;border-radius:8px;color:#fff;background:#303036;flex:none;"><i class="fas fa-down-left-and-up-right-to-center"></i></button>
        <button type="button" onclick="closeMelodyVideo()" aria-label="Đóng video" title="Đóng video" style="width:32px;height:32px;border-radius:8px;color:#fff;background:#303036;flex:none;"><i class="fas fa-xmark"></i></button>
      </div>
      <div id="melody-video-stage" style="position:relative;width:100%;aspect-ratio:16/9;background:#000;overflow:hidden;">
        <div id="youtube-player" style="width:1px;height:1px;opacity:0;position:absolute;pointer-events:none;"></div>
      </div>
    </div>
    <div id="queue-panel" class="hidden fixed bottom-[130px] right-5 w-[320px] bg-zinc-900 rounded-2xl border border-zinc-700 shadow-2xl p-4 z-[9999]">
      <div class="flex items-center justify-between mb-3">
        <div class="flex items-center gap-2 font-semibold"><i class="fas fa-list text-emerald-400"></i> Playlists</div>
        <button onclick="toggleQueuePanel()"><i class="fas fa-xmark"></i></button>
      </div>
      <div id="queue-list" class="space-y-2 max-h-[300px] overflow-y-auto">
        <div class="text-center text-zinc-500 py-6">Hàng đợi trống</div>
      </div>
    </div>
    <div id="next-popup" class="hidden fixed bottom-40 right-5 w-80 bg-zinc-900/95 backdrop-blur-xl border border-zinc-700 rounded-2xl p-4 z-[99999] shadow-2xl">
      <div class="text-sm text-zinc-400 mb-2">Tiếp theo</div>
      <div class="flex gap-3 items-center">
        <img id="next-popup-cover" class="w-14 h-14 rounded-full object-cover record-spin paused border-2 border-zinc-700">
        <div class="flex-1 min-w-0">
          <div id="next-popup-title" class="font-medium truncate"></div>
          <div id="next-popup-artist" class="text-sm text-zinc-500 truncate"></div>
        </div>
      </div>
      <div class="flex gap-2 mt-4">
        <button onclick="playNextNow()" class="flex-1 bg-emerald-500 hover:bg-emerald-400 rounded-xl py-2">Phát ngay</button>
        <button onclick="hideNextPopup()" class="px-4 bg-zinc-800 hover:bg-zinc-700 rounded-xl">Đóng</button>
      </div>
    </div>
    `;


    document.getElementById('player').innerHTML = playerHTML;
    // Khởi tạo YouTube iframe sẵn trước khi người dùng bấm bài đầu tiên.
    initializeMelodyYouTubePlayer();

    const videoWindow = document.getElementById('melody-video-modal');
    if (videoWindow && videoWindow.parentElement !== document.body) document.body.appendChild(videoWindow);
    initMelodyVideoWindow();

    // Popup 'Tiếp theo' phải nằm ngoài #player vì backdrop-filter của player
    // tạo containing block và làm sai vị trí fixed trên desktop/mobile.
    const nextPopup = document.getElementById('next-popup');
    if (nextPopup) document.body.appendChild(nextPopup);

    // Lyrics nằm trực tiếp trong player-shell để luôn nằm trên đúng vùng trống
    // bên trái cụm điều khiển. Không dùng panel fixed bên ngoài player nữa.
    const playerShell = document.querySelector('#player .player-shell');
    if (playerShell && !playerShell.querySelector('#melody-lyrics-panel')) {
        playerShell.insertAdjacentHTML('beforeend', `
          <div id="melody-lyrics-panel" class="melody-lyrics-slot hidden" aria-label="Lời bài hát">
            <div id="lyrics" class="melody-lyrics-content">
              <div class="melody-lyrics-empty">Bài này chưa có lời bài hát.</div>
            </div>
          </div>
        `);
    }

    if (!document.getElementById('player-show-btn')) {
        const showButton = document.createElement('button');
        showButton.id = 'player-show-btn';
        showButton.type = 'button';
        showButton.className = 'player-show-btn hidden';
        showButton.setAttribute('aria-label', 'Hiện thanh phát nhạc');
        showButton.title = 'Hiện thanh phát nhạc';
        showButton.innerHTML = '<i class="fas fa-chevron-up"></i><span>Trình phát</span>';
        showButton.addEventListener('click', () => toggleMelodyPlayer(true));
        document.body.appendChild(showButton);
    }

    setTimeout(() => {
        const progress = document.getElementById('progress');
        progress.addEventListener('input', () => {
            const val = parseFloat(progress.value) || 0;
            seekMelodyPlayback(val, true);
        });

        const volumeControl = document.getElementById('volume-control');

        // Đồng bộ âm lượng cho cả MP3 và YouTube từ một đầu vào duy nhất.
        const applyVolumeControl = () => {
            const percent = Math.max(0, Math.min(100, Number(volumeControl.value) || 0));
            volumeControl.value = String(percent);
            const v = percent / 100;
            if (audio) {
                audio.volume = v;
                audio.muted = percent <= 0;
            }
            if (youtubePlayer?.setVolume) {
                if (percent <= 0) youtubePlayer.mute?.();
                else {
                    youtubePlayer.unMute?.();
                    youtubePlayer.setVolume(percent);
                }
            }
        };

        volumeControl.addEventListener('input', applyVolumeControl);
        volumeControl.addEventListener('change', applyVolumeControl);

        // Safari iOS đôi khi không kéo range input ổn định trong player cố định.
        // Tự tính giá trị theo tọa độ ngón tay để kéo/chạm luôn phản hồi.
        const updateVolumeFromTouch = (event) => {
            if (event.cancelable) event.preventDefault();
            const touch = event.touches?.[0] || event.changedTouches?.[0];
            if (!touch) return;

            const rect = volumeControl.getBoundingClientRect();
            if (!rect.width) return;

            const ratio = Math.max(0, Math.min(1, (touch.clientX - rect.left) / rect.width));
            volumeControl.value = String(Math.round(ratio * 100));
            volumeControl.dispatchEvent(new Event('input', { bubbles: true }));
        };

        volumeControl.addEventListener('touchstart', updateVolumeFromTouch, { passive: false });
        volumeControl.addEventListener('touchmove', updateVolumeFromTouch, { passive: false });
        volumeControl.addEventListener('touchend', updateVolumeFromTouch, { passive: false });

        const speedControl = document.getElementById('speed-control');
        speedControl.addEventListener('change', () => {
            setPlaybackSpeed(speedControl.value, true);
        });

        updatePlayerVisibility();
    }, 100);
}
// ====================== FLOATING YOUTUBE VIDEO WINDOW ======================
let melodyVideoDragging = false;
let melodyVideoDragOffsetX = 0;
let melodyVideoDragOffsetY = 0;
let melodyVideoCompact = false;

function resizeMelodyVideoWindow() {
    const panel = document.getElementById('melody-video-modal');
    const host = document.getElementById('youtube-player');
    if (!panel || panel.style.display === 'none' || !host) return;
    const width = Math.max(260, Math.min(melodyVideoCompact ? 320 : 560, window.innerWidth - 28));
    const height = Math.round(width * 9 / 16);
    panel.style.width = width + 'px';
    host.style.width = width + 'px';
    host.style.height = height + 'px';
    host.style.opacity = '1';
    host.style.position = 'relative';
    host.style.pointerEvents = 'auto';
    host.style.left = 'auto';
    host.style.top = 'auto';
    try { youtubePlayer?.setSize?.(width, height); } catch (_) {}
}

function initMelodyVideoWindow() {
    const panel = document.getElementById('melody-video-modal');
    const dragbar = document.getElementById('melody-video-dragbar');
    if (!panel || panel.dataset.initialized === 'true') return;
    panel.dataset.initialized = 'true';

    dragbar?.addEventListener('pointerdown', (event) => {
        if (event.target.closest('button')) return;
        const rect = panel.getBoundingClientRect();
        melodyVideoDragging = true;
        melodyVideoDragOffsetX = event.clientX - rect.left;
        melodyVideoDragOffsetY = event.clientY - rect.top;
        dragbar.setPointerCapture?.(event.pointerId);
    });
    dragbar?.addEventListener('pointermove', (event) => {
        if (!melodyVideoDragging) return;
        const left = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, event.clientX - melodyVideoDragOffsetX));
        const top = Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, event.clientY - melodyVideoDragOffsetY));
        panel.style.left = left + 'px';
        panel.style.top = top + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    });
    const stopDragging = () => { melodyVideoDragging = false; };
    dragbar?.addEventListener('pointerup', stopDragging);
    dragbar?.addEventListener('pointercancel', stopDragging);

    window.addEventListener('resize', () => {
        if (panel.style.display === 'none') return;
        resizeMelodyVideoWindow();
        const rect = panel.getBoundingClientRect();
        if (rect.right > window.innerWidth) panel.style.left = Math.max(0, window.innerWidth - panel.offsetWidth) + 'px';
        if (rect.bottom > window.innerHeight) panel.style.top = Math.max(0, window.innerHeight - panel.offsetHeight) + 'px';
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && panel.style.display !== 'none') closeMelodyVideo();
    });
}

function updateMelodyVideoHeading(song) {
    const heading = document.getElementById('melody-video-heading');
    if (heading && song) heading.textContent = (song.title || 'Video đang phát') + ' — ' + (song.artist || 'MelodyVN');
}

function openMelodyVideo() {
    const song = window.songs?.[currentSongIndex];
    const src = String(song?.src || '');
    const videoId = /youtube\.com|youtu\.be/i.test(src) ? extractYouTubeId(src) : null;
    if (!videoId) return alert('Bài hát hiện tại không có video YouTube để hiển thị.');
    if (!youtubePlayer || typeof youtubePlayer.setSize !== 'function') {
        return alert('Trình phát YouTube chưa sẵn sàng. Hãy đợi nhạc phát ổn định rồi thử lại.');
    }

    const panel = document.getElementById('melody-video-modal');
    const host = document.getElementById('youtube-player');
    const stage = document.getElementById('melody-video-stage');
    if (!panel || !host || !stage) return;
    // Chuyển iframe từ vùng phát âm thanh ẩn sang cửa sổ video khi người dùng mở.
    stage.appendChild(host);
    initMelodyVideoWindow();
    updateMelodyVideoHeading(song);
    panel.style.display = 'block';
    panel.style.left = 'auto';
    panel.style.top = 'auto';
    panel.style.right = '24px';
    panel.style.bottom = '112px';
    melodyVideoCompact = false;
    const sizeButton = document.getElementById('melody-video-size-btn');
    if (sizeButton) {
        sizeButton.title = 'Thu nhỏ video';
        sizeButton.setAttribute('aria-label', 'Thu nhỏ video');
        sizeButton.innerHTML = '<i class="fas fa-down-left-and-up-right-to-center"></i>';
    }
    resizeMelodyVideoWindow();
    try {
        const activeId = youtubePlayer.getVideoData?.().video_id;
        if (activeId && activeId !== videoId) {
            const currentTime = Number(youtubePlayer.getCurrentTime?.()) || 0;
            youtubePlayer.loadVideoById({ videoId, startSeconds: currentTime });
        }
    } catch (error) {
        console.warn('Không thể mở video YouTube:', error);
    }
}

function toggleMelodyVideoSize() {
    const panel = document.getElementById('melody-video-modal');
    const button = document.getElementById('melody-video-size-btn');
    if (!panel || panel.style.display === 'none') return;
    melodyVideoCompact = !melodyVideoCompact;
    if (button) {
        button.title = melodyVideoCompact ? 'Phóng to video' : 'Thu nhỏ video';
        button.setAttribute('aria-label', button.title);
        button.innerHTML = melodyVideoCompact
            ? '<i class="fas fa-up-right-and-down-left-from-center"></i>'
            : '<i class="fas fa-down-left-and-up-right-to-center"></i>';
    }
    resizeMelodyVideoWindow();
    const rect = panel.getBoundingClientRect();
    if (rect.right > window.innerWidth) panel.style.left = Math.max(0, window.innerWidth - panel.offsetWidth) + 'px';
}

function closeMelodyVideo() {
    const panel = document.getElementById('melody-video-modal');
    const host = document.getElementById('youtube-player');
    if (!panel || !host) return;
    panel.style.display = 'none';
    // Đưa iframe ra khỏi modal đã ẩn nhưng vẫn giữ player đủ kích thước để
    // Safari iOS tiếp tục phát âm thanh, không cần bấm nút Play lần nữa.
    document.body.appendChild(host);
    Object.assign(host.style, {
        width: '200px',
        height: '200px',
        opacity: '0.01',
        position: 'fixed',
        pointerEvents: 'none',
        left: '-10000px',
        top: '0'
    });
    try { youtubePlayer?.setSize?.(200, 200); } catch (_) {}
}

window.openMelodyVideo = openMelodyVideo;
window.closeMelodyVideo = closeMelodyVideo;
window.toggleMelodyVideoSize = toggleMelodyVideoSize;

// ====================== COLLAPSIBLE PLAYER ======================
function toggleMelodyPlayer(show = true) {
    const player = document.getElementById('player');
    const showButton = document.getElementById('player-show-btn');
    if (!player) return;

    player.classList.toggle('player-collapsed', !show);
    showButton?.classList.toggle('hidden', show);
    document.body.classList.toggle('melody-player-collapsed', !show);

    if (show) {
        requestAnimationFrame(() => {
            showButton?.classList.add('hidden');
        });
    }
}

// Cho phép gọi từ bất kỳ nơi nào trong app.
window.toggleMelodyPlayer = toggleMelodyPlayer;

// ====================== LYRICS ENGINE ======================
// Lấy lyrics từ backend. Backend sẽ ưu tiên lyrics đã lưu và tự bổ sung
// lyrics đồng bộ từ LRCLIB khi bài hát chưa có dữ liệu.
const lyricsCache = new Map();
let lyricsRequestKey = '';

function escapeLyricsHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function parseLyricsText(rawLyrics) {
    const raw = String(rawLyrics || '').replace(/\r/g, '').trim();
    if (!raw) return [];

    const lines = raw.split('\n').map(line => line.trim()).filter(Boolean);
    const timed = [];

    for (const line of lines) {
        // Hỗ trợ cả LRC chuẩn [MM:SS.xx] và timestamp dạng [HH:MM:SS].
        // Một số lyrics đã lưu trước đây dùng dạng 3 phần [00:00:05],
        // nếu chỉ nhận [MM:SS] thì toàn bộ bài sẽ bị coi là lyrics không timestamp.
        const timestampPattern = /\[(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
        const matches = [...line.matchAll(timestampPattern)];
        const text = line.replace(timestampPattern, '').trim();

        if (matches.length) {
            for (const match of matches) {
                const hours = match[1] != null ? Number(match[1]) || 0 : 0;
                const minutes = Number(match[2]) || 0;
                const seconds = Number(match[3]) || 0;
                const fraction = match[4] ? Number(('0.' + match[4])) : 0;
                timed.push({
                    time: hours * 3600 + minutes * 60 + seconds + fraction,
                    text: text || '♪'
                });
            }
        } else if (text) {
            timed.push({ time: null, text });
        }
    }

    if (!timed.some(line => Number.isFinite(line.time))) {
        return timed.map(line => ({ ...line, time: null }));
    }

    // GIỮ NGUYÊN tất cả các câu có cùng timestamp.
    // Renderer sẽ gom chúng thành MỘT block lyric và chỉ hiển thị
    // một mốc thời gian cho cả nhóm.
    //
    // Ví dụ:
    // [00:31.00]Câu A
    // [00:31.00]Câu B
    // [00:31.00]Câu C
    //
    // => UI:
    // 31 giây
    // ♪ Câu A ♪ ♪ Câu B ♪ ♪ Câu C ♪
    //
    // Tuyệt đối KHÔNG loại duplicate timestamp ở bước parse.
    return timed
        .filter(line => line.text)
        .sort((a, b) => {
            const ta = Number.isFinite(a.time) ? a.time : Infinity;
            const tb = Number.isFinite(b.time) ? b.time : Infinity;
            return ta - tb;
        });
}

function getCurrentLyricsTime() {
    const song = window.songs?.[currentSongIndex];
    const src = String(song?.src || '').toLowerCase();
    const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');

    if (isYoutube && youtubePlayer?.getCurrentTime) {
        try { return Number(youtubePlayer.getCurrentTime()) || 0; } catch (_) {}
    }

    if (!isYoutube && audio && Number.isFinite(audio.currentTime)) {
        return Number(audio.currentTime) || 0;
    }

    return 0;
}

async function ensureSongLyrics(song) {
    if (!song?.id) return '';

    const key = String(song.id);
    if (lyricsCache.has(key)) return lyricsCache.get(key);

    const localLyrics = String(song.lyrics || '').trim();
    if (localLyrics) {
        lyricsCache.set(key, localLyrics);
        return localLyrics;
    }

    try {
        const response = await fetch(
            listeningHistoryApiUrl('/api/songs/' + encodeURIComponent(song.id) + '/lyrics')
        );

        if (!response.ok) return '';

        const data = await response.json();
        const lyrics = String(data?.lyrics || '').trim();

        if (lyrics) {
            song.lyrics = lyrics;
            lyricsCache.set(key, lyrics);
        }

        return lyrics;
    } catch (error) {
        console.warn('⚠️ Không tải được lyrics:', error);
        return '';
    }
}

function renderCurrentLyrics() {
    const container = document.getElementById('lyrics');
    const song = window.songs?.[currentSongIndex];

    if (!container || !song) return;

    const rawLyrics = String(song.lyrics || '').trim();

    if (!rawLyrics) {
        container.innerHTML = '<div class="melody-lyrics-empty">Bài này chưa có lời bài hát.</div>';
        return;
    }

    const lines = parseLyricsText(rawLyrics);
    if (!lines.length) {
        container.innerHTML = '<div class="melody-lyrics-empty">Không đọc được lời bài hát.</div>';
        return;
    }

    const now = getCurrentLyricsTime();
    const hasTiming = lines.some(line => Number.isFinite(line.time));

    if (!hasTiming) {
        const text = lines.map(line => line.text).join(' ');
        container.innerHTML =
            '<div class="melody-lyrics-current-line"><span>' +
            escapeLyricsHtml(text) +
            '</span></div>';
        return;
    }

    let activeIndex = 0;
    for (let i = 0; i < lines.length; i++) {
        if (Number.isFinite(lines[i].time) && lines[i].time <= now) {
            activeIndex = i;
        } else if (Number.isFinite(lines[i].time) && lines[i].time > now) {
            break;
        }
    }

    const active = lines[activeIndex];

    // Một timestamp YouTube có thể chứa nhiều câu (ví dụ 00:31 có 3-4 câu).
    // Gom tất cả câu có cùng timestamp để không làm mất các câu phía trước.
    const activeTime = Number.isFinite(active?.time) ? active.time : null;
    const activeGroup = activeTime === null
        ? [active]
        : lines.filter(line =>
            Number.isFinite(line.time) &&
            Math.abs(line.time - activeTime) < 0.001
        );

    const activeText = activeGroup
        .filter(line => line?.text)
        .map(line => '<div class="melody-lyrics-same-time-line">' + escapeLyricsHtml(line.text) + '</div>')
        .join('');

    container.innerHTML =
        '<div class="melody-lyrics-current-line">' +
        '<span>' + (activeText || '♪') + '</span>' +
        '</div>';
}

async function updateLyrics() {
    const song = window.songs?.[currentSongIndex];
    const container = document.getElementById('lyrics');

    if (!song || !container) return;

    const requestKey = String(song.id);
    if (lyricsRequestKey !== requestKey && !String(song.lyrics || '').trim()) {
        lyricsRequestKey = requestKey;
        container.innerHTML = '<div class="melody-lyrics-empty">Đang tìm lời bài hát…</div>';

        await ensureSongLyrics(song);

        if (window.songs?.[currentSongIndex]?.id === song.id) {
            renderCurrentLyrics();
        }
        return;
    }

    renderCurrentLyrics();
}

window.updateLyrics = updateLyrics;
window.refreshCurrentSongLyrics = async function(force = false) {
    const song = window.songs?.[currentSongIndex];
    if (!song?.id) return '';

    if (force) lyricsCache.delete(String(song.id));
    song.lyrics = force ? '' : song.lyrics;

    const lyrics = await ensureSongLyrics(song);
    renderCurrentLyrics();
    return lyrics;
};

// ====================== LYRICS PANEL ======================
function toggleMelodyLyrics(force = null) {
    const panel = document.getElementById('melody-lyrics-panel');
    if (!panel) return;

    const open = !panel.classList.contains('hidden');
    const show = force === null ? !open : !!force;

    panel.classList.toggle('hidden', !show);
    panel.style.display = show ? 'flex' : 'none';
    window.__melodyLyricsVisible = show;
    document.getElementById('lyrics-btn')?.classList.toggle('is-active', show);

    // Đồng bộ lyrics bằng timer riêng để hoạt động với cả MP3 và YouTube.
    // Không phụ thuộc riêng vào event "timeupdate".
    clearInterval(window.__melodyLyricsSyncTimer);
    window.__melodyLyricsSyncTimer = null;

    if (show) {
        updateLyrics();

        const lyricsSyncInterval = window.matchMedia?.('(max-width: 768px)').matches ? 250 : 120;
        window.__melodyLyricsSyncTimer = setInterval(() => {
            if (!window.__melodyLyricsVisible) return;
            updateLyrics();
        }, lyricsSyncInterval);
    }
}

window.toggleMelodyLyrics = toggleMelodyLyrics;

// Chuẩn bị YouTube player khi giao diện được dựng xong. Nếu đợi tới lần bấm đầu
// mới tạo iframe, Safari iOS có thể mất user-gesture và chặn lần phát đầu tiên.
let melodyYouTubeReady = false;
let melodyYouTubePendingPlay = null;
let melodyYouTubeInitStarted = false;

function initializeMelodyYouTubePlayer() {
    if (melodyYouTubeInitStarted) return;
    melodyYouTubeInitStarted = true;

    const waitForApi = setInterval(() => {
        // iOS/Safari có thể tải YouTube IFrame API chậm; tiếp tục chờ thay vì
        // dừng sau 10 giây rồi để player mắc kẹt ở trạng thái chưa sẵn sàng.
        const youtubeHost = document.getElementById('youtube-player');
        if (!youtubeHost) return;
        if (!window.YT || typeof YT.Player !== 'function') return;

        clearInterval(waitForApi);
        try {
            // Khởi tạo player ngay tại body, không tạo trong modal display:none
            // rồi di chuyển iframe sau onReady. Việc đổi parent của iframe đã
            // khởi tạo có thể làm lệnh phát/event không ổn định trên Safari iOS.
            if (youtubeHost.parentElement !== document.body) {
                document.body.appendChild(youtubeHost);
            }
            Object.assign(youtubeHost.style, {
                width: '200px',
                height: '200px',
                position: 'fixed',
                left: '-10000px',
                top: '0',
                opacity: '0.01',
                pointerEvents: 'none'
            });

            youtubePlayer = new YT.Player('youtube-player', {
                height: '1',
                width: '1',
                host: 'https://www.youtube.com',
                playerVars: { playsinline: 1, enablejsapi: 1, controls: 0 },
                events: {
                    onReady: (event) => {
                        melodyYouTubeReady = true;
                        window.__melodyYoutubePlayer = event.target;

                        // Giữ iframe ở đúng parent từ lúc khởi tạo; chỉ cập nhật
                        // kích thước, không di chuyển iframe sau khi YT.Player sẵn sàng.
                        try { event.target.setSize(200, 200); } catch (_) {}

                        const pending = melodyYouTubePendingPlay;
                        melodyYouTubePendingPlay = null;
                        if (pending) playYouTube(pending.url, pending.startTime, pending.isResume);
                    },
                    onError: (event) => {
                        isPlaying = false;
                        window.melodyAIPlaybackChanged?.(false);
                        const btn = document.getElementById('play-btn');
                        if (btn) btn.innerHTML = '<i class="fas fa-play"></i>';
                        document.getElementById('now-cover')?.classList.add('paused');
                        console.warn('YouTube player error:', event.data);
                    },
                    onStateChange: async (event) => {
                        if (event.data === YT.PlayerState.PLAYING) {
                            isPlaying = true;
                            window.melodyAIPlaybackChanged?.(true);
                            trackMelodyPlay(window.songs[currentSongIndex]);
                            const btn = document.getElementById('play-btn');
                            if (btn) btn.innerHTML = '<i class="fas fa-pause"></i>';
                            document.getElementById('now-cover')?.classList.remove('paused');
                        } else if (event.data === YT.PlayerState.PAUSED) {
                            const song = window.songs?.[currentSongIndex];
                            const src = String(song?.src || '').toLowerCase();
                            if (src.includes('youtube.com') || src.includes('youtu.be')) {
                                setMelodyPlaybackState(false);
                            }
                            updateListeningHistoryProgress(false, true);
                        } else if (event.data === YT.PlayerState.BUFFERING || event.data === YT.PlayerState.CUED) {
                            const song = window.songs?.[currentSongIndex];
                            const src = String(song?.src || '').toLowerCase();
                            if (src.includes('youtube.com') || src.includes('youtu.be')) {
                                setMelodyPlaybackState(false);
                            }
                        } else if (event.data === YT.PlayerState.ENDED) {
                            await updateListeningHistoryProgress(true, true);
                            handleSongEnded();
                        }
                    }
                }
            });
        } catch (error) {
            melodyYouTubeInitStarted = false;
            console.warn('Không thể khởi tạo YouTube player sớm:', error);
        }
    }, 250);
}

// ====================== PLAY SONG ======================
function playSong(index, startTime = 0, isResume = false) {
    const song = window.songs[index];
    if (!song) return;

    currentSongIndex = index;
    renderQueue();

    document.getElementById('next-popup')?.classList.add('hidden');
    nextPopupShown = false;
    nextPopupLocked = false;

    const nowCover = document.getElementById('now-cover');
    if (nowCover) nowCover.src = song.cover;
    document.getElementById('now-title').textContent = song.title;
    document.getElementById('now-artist').textContent = song.artist;
    updateMelodyVideoHeading(song);
    const lyricsTitle = document.getElementById('melody-lyrics-title');
    const lyricsArtist = document.getElementById('melody-lyrics-artist');
    if (lyricsTitle) lyricsTitle.textContent = song.title || 'Lời bài hát';
    if (lyricsArtist) lyricsArtist.textContent = song.artist || 'MelodyVN';
    updateLyrics();

    const isYoutube = song.src.includes("youtube.com") || song.src.includes("youtu.be");

    if (isYoutube) {
        playYouTube(song.src, startTime, isResume);
    } else {
        playMP3(song.src, startTime, isResume);
    }
}

async function playMP3(src, startTime = 0, isResume = false) {
    if (document.getElementById('melody-video-modal')?.style.display !== 'none') closeMelodyVideo();
    clearInterval(window.youtubeProgressInterval);

    try {
        if (youtubePlayer && typeof youtubePlayer.stopVideo === 'function') {
            youtubePlayer.stopVideo();
        }
    } catch (e) { console.log(e); }

    try {
        if (!audio) return;

        const isNewSource = !isResume || audio.src !== new URL(src, document.baseURI).href;
        if (isNewSource) {
            if (!audio.paused) audio.pause();
            audio.src = src;
            audio.load();
        }

        const speed = parseFloat(document.getElementById('speed-control')?.value) || 1;
        audio.playbackRate = speed;

        // Không gán currentTime=0 khi metadata chưa tải: Safari iOS có thể
        // ném InvalidStateError và làm lần bấm phát đầu tiên bị mất.
        if (Number(startTime) > 0) {
            const seekWhenReady = () => {
                try {
                    if (audio && Number.isFinite(audio.duration)) {
                        audio.currentTime = Math.min(Number(startTime), audio.duration || Number(startTime));
                    }
                } catch (seekError) {
                    console.warn('Không thể tua tới vị trí yêu cầu:', seekError);
                }
            };
            if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) seekWhenReady();
            else audio.addEventListener('loadedmetadata', seekWhenReady, { once: true });
        }

        await audio.play();
        isPlaying = true;
        trackMelodyPlay(window.songs[currentSongIndex]);
        window.melodyAIPlaybackChanged?.(true);

        const btn = document.getElementById('play-btn');
        if (btn) btn.innerHTML = `<i class="fas fa-pause"></i>`;

        document.getElementById('now-cover')?.classList.remove('paused');
        document.getElementById('next-popup-cover')?.classList.remove('paused');

    } catch (err) {
        console.log("PLAY MP3 ERROR:", err);
    }
}

function playYouTube(url, startTime = 0, isResume = false) {
    window.__melodyYoutubePlayer = youtubePlayer;
    if (audio) audio.pause();

    const videoId = extractYouTubeId(url);
    if (!videoId) {
        alert("Link YouTube không hợp lệ");
        return;
    }

    clearInterval(window.youtubeProgressInterval);

    const speed = parseFloat(document.getElementById('speed-control')?.value) || 1;

    // Player phải sẵn sàng trước khi đổi bài. Nếu API chưa tải xong, giữ bài
    // được chọn; trạng thái giao diện chỉ đổi khi YouTube xác nhận PLAYING.
    if (!youtubePlayer || !melodyYouTubeReady) {
        melodyYouTubePendingPlay = { url, startTime, isResume };
        initializeMelodyYouTubePlayer();
        return;
    }

    let currentVideoId = null;
    try {
        currentVideoId = youtubePlayer.getVideoData?.().video_id || null;
    } catch (_) {}

    const sameVideo = currentVideoId && currentVideoId === videoId;

    isPlaying = false;
    window.melodyAIPlaybackChanged?.(false);
    const playBtn = document.getElementById('play-btn');
    if (playBtn) playBtn.innerHTML = '<i class="fas fa-play"></i>';
    document.getElementById('now-cover')?.classList.add('paused');
    document.getElementById('next-popup-cover')?.classList.add('paused');

    try {
        if (isResume && sameVideo) {
            // Gọi playVideo trực tiếp trong thao tác người dùng để Safari iOS
            // không làm mất user activation; chỉ seek khi thực sự cần.
            youtubePlayer.playVideo();
            if (Math.abs((Number(youtubePlayer.getCurrentTime?.()) || 0) - startTime) > 0.35) {
                youtubePlayer.seekTo(Math.max(0, Number(startTime) || 0), true);
            }
            youtubePlayer.setPlaybackRate(speed);
        } else {
            // loadVideoById tự bắt đầu phát. Gọi playVideo thêm lần nữa sau 150ms
            // có thể ngắt nhịp buffer đầu tiên trên Safari.
            youtubePlayer.loadVideoById({
                videoId,
                startSeconds: Math.max(0, Number(startTime) || 0)
            });
            setTimeout(() => {
                try {
                    if (youtubePlayer && youtubePlayer.getPlayerState?.() !== YT.PlayerState.UNSTARTED) {
                        youtubePlayer.setPlaybackRate(speed);
                    }
                } catch (_) {}
            }, 300);
        }
    } catch (error) {
        console.warn('Không thể bắt đầu phát YouTube:', error);
    }

    window.youtubeProgressInterval = setInterval(updateProgress, 500);
}

function extractYouTubeId(url) {
    try {
        const parsedUrl = new URL(url);
        if (parsedUrl.hostname.includes('youtu.be')) return parsedUrl.pathname.slice(1);
        if (parsedUrl.pathname.includes('/shorts/')) return parsedUrl.pathname.split('/shorts/')[1];
        if (parsedUrl.searchParams.get('v')) return parsedUrl.searchParams.get('v');
        return null;
    } catch (e) { return null; }
}

function getRoomPlaybackTime() {
  const song = window.songs?.[currentSongIndex];
  const src = String(song?.src || '').toLowerCase();
  const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');
  if (isYoutube && youtubePlayer?.getCurrentTime) {
    try { return Number(youtubePlayer.getCurrentTime()) || 0; } catch (_) {}
  }
  if (!isYoutube && audio && Number.isFinite(audio.currentTime)) {
    return Number(audio.currentTime) || 0;
  }
  return 0;
}

function setMelodyPlaybackState(playing) {
  isPlaying = Boolean(playing);
  window.isPlaying = isPlaying;
  window.isMusicPlaying = isPlaying;
  window.melodyAIPlaybackChanged?.(isPlaying);

  const playBtn = document.getElementById('play-btn');
  if (playBtn) {
    playBtn.innerHTML = isPlaying
      ? '<i class="fas fa-pause"></i>'
      : '<i class="fas fa-play"></i>';
    playBtn.setAttribute('aria-label', isPlaying ? 'Tạm dừng' : 'Phát');
  }

  document.getElementById('now-cover')?.classList.toggle('paused', !isPlaying);
  document.getElementById('next-popup-cover')?.classList.toggle('paused', !isPlaying);
  return isPlaying;
}
window.setMelodyPlaybackState = setMelodyPlaybackState;

function pausePlayback() {
  if (window.currentRoom && !window.isRoomDJ) return false;
  const wasPlaying = isPlaying;
  // Gửi mốc nghe cuối cùng trước khi dừng player.
  updateListeningHistoryProgress(false, true);
  try { audio?.pause(); } catch (_) {}
  try { youtubePlayer?.pauseVideo?.(); } catch (_) {}
  setMelodyPlaybackState(false);
  if (window.currentRoom && window.isRoomDJ) {
    const currentTrackTime = getRoomPlaybackTime();
    socket.emit('player:pause', {
      roomCode: window.currentRoom.code,
      currentTime: currentTrackTime,
      playbackRate: parseFloat(document.getElementById('speed-control')?.value) || 1
    });
  }
  return wasPlaying;
}

function togglePlay() {
  // Luôn lấy thời gian từ player đang thực sự phát.
  const currentTrackTime = typeof getRoomPlaybackTime === 'function'
    ? getRoomPlaybackTime()
    : (youtubePlayer?.getCurrentTime
        ? Number(youtubePlayer.getCurrentTime()) || 0
        : (audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0));

  if (window.currentRoom && !window.isRoomDJ) {
     alert("Bạn không phải DJ, không có quyền điều khiển nhạc!");
     return; 
  }

  const playBtn = document.getElementById('play-btn');
  const speed = parseFloat(document.getElementById('speed-control')?.value) || 1;

  if (isPlaying) {
    if (audio) audio.pause();
    if (youtubePlayer?.pauseVideo) youtubePlayer.pauseVideo();
    
    setMelodyPlaybackState(false);

    if (window.currentRoom && window.isRoomDJ) {
      socket.emit('player:pause', {
        roomCode: window.currentRoom.code,
        currentTime: currentTrackTime
      });
    }
  } else {
    if (audio) {
        audio.playbackRate = speed;
        audio.play().catch(e => console.log(e));
    }
    if (youtubePlayer?.playVideo) {
        youtubePlayer.playVideo();
        try { youtubePlayer.setPlaybackRate(speed); } catch(e){}
    }
    
    setMelodyPlaybackState(true);

    if (window.currentRoom && window.isRoomDJ) {
      socket.emit('player:play', {
        roomCode: window.currentRoom.code,
        song: window.songs[currentSongIndex], 
        currentTime: currentTrackTime,
        playbackRate: speed,
        isResume: true, 
        sentAt: Date.now()
      });
    }
  }
}

function seekMelodyPlayback(value, broadcast = true) {
    const time = Math.max(0, Number(value) || 0);

    if (window.currentRoom && !window.isRoomDJ) {
        return false;
    }

    if (audio && audio.duration && !isNaN(audio.duration)) {
        audio.currentTime = Math.min(time, audio.duration);
    }

    if (youtubePlayer?.seekTo) {
        try { youtubePlayer.seekTo(time, true); } catch (_) {}
    }

    const progress = document.getElementById('progress');
    const currentTime = document.getElementById('current-time');
    if (progress) progress.value = time;
    if (currentTime) currentTime.textContent = formatTime(time);

    if (window.currentRoom && window.isRoomDJ && broadcast && typeof socket !== 'undefined') {
        socket.emit('player:play', {
            roomCode: window.currentRoom.code,
            song: window.songs[currentSongIndex],
            currentTime: time,
            playbackRate: parseFloat(document.getElementById('speed-control')?.value) || 1,
            isResume: true,
            sentAt: Date.now()
        });
    }

    return true;
}

window.seekMelodyPlayback = seekMelodyPlayback;

function setPlaybackSpeed(value, broadcast = true) {
    const speed = Math.max(0.5, Math.min(2, parseFloat(value) || 1));
    const speedControl = document.getElementById('speed-control');
    if (speedControl) speedControl.value = String(speed);

    if (audio) {
        audio.playbackRate = speed;
    }

    if (youtubePlayer?.setPlaybackRate) {
        try { youtubePlayer.setPlaybackRate(speed); } catch (_) {}
    }

    if (window.currentRoom && window.isRoomDJ && broadcast && typeof socket !== 'undefined') {
        const currentTime = typeof getRoomPlaybackTime === 'function'
            ? getRoomPlaybackTime()
            : (youtubePlayer?.getCurrentTime ? Number(youtubePlayer.getCurrentTime()) || 0 : 0);

        socket.emit('player:play', {
            roomCode: window.currentRoom.code,
            song: window.songs[currentSongIndex],
            currentTime,
            playbackRate: speed,
            isResume: true,
            sentAt: Date.now()
        });
    }

    return speed;
}

window.setPlaybackSpeed = setPlaybackSpeed;

function getMelodyPlaybackPosition() {
    const song = window.songs?.[currentSongIndex];
    const src = String(song?.src || '').toLowerCase();
    const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');

    if (isYoutube && youtubePlayer?.getCurrentTime) {
        try {
            const current = Number(youtubePlayer.getCurrentTime()) || 0;
            const duration = Number(youtubePlayer.getDuration()) || 0;
            return { current, duration, type: 'youtube' };
        } catch (_) {}
    }

    if (audio && !isNaN(audio.currentTime)) {
        return {
            current: Number(audio.currentTime) || 0,
            duration: Number(audio.duration) || 0,
            type: 'audio'
        };
    }

    return { current: 0, duration: 0, type: 'none' };
}

window.getMelodyPlaybackPosition = getMelodyPlaybackPosition;

function updateProgress() {
    const progress = document.getElementById('progress');
    const currentTimeEl = document.getElementById('current-time');
    const durationEl = document.getElementById('duration');

    const song = window.songs?.[currentSongIndex];
    const src = String(song?.src || '').toLowerCase();
    const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');

    // Chỉ đọc MỘT nguồn thời gian — nguồn thực sự đang phát.
    // Trước đây audio.currentTime được đọc trước YouTube nên lyrics bị đứng ở câu cũ.
    if (isYoutube && youtubePlayer?.getCurrentTime) {
        try {
            const current = Number(youtubePlayer.getCurrentTime()) || 0;
            const total = Number(youtubePlayer.getDuration()) || 0;

            if (progress && total > 0) {
                progress.max = total;
                progress.value = current;
            }
            if (currentTimeEl) currentTimeEl.textContent = formatTime(current);
            if (durationEl && total > 0) durationEl.textContent = formatTime(total);
        } catch (_) {}
    } else if (audio && Number.isFinite(audio.currentTime)) {
        const current = Number(audio.currentTime) || 0;
        const total = Number(audio.duration) || 0;

        if (progress && total > 0) {
            progress.max = total;
            progress.value = current;
        }
        if (currentTimeEl) currentTimeEl.textContent = formatTime(current);
        if (durationEl && total > 0) durationEl.textContent = formatTime(total);
    }

    updateLyrics();

    let remain = 0;
    if (isYoutube && youtubePlayer?.getDuration) {
        try {
            remain = youtubePlayer.getDuration() - youtubePlayer.getCurrentTime();
        } catch (_) {}
    } else if (audio && audio.duration) {
        remain = audio.duration - audio.currentTime;
    }

    if (remain <= 15 && remain > 0 && !nextPopupShown && !nextPopupLocked) {
        showNextPopup();
    }
}


function parseMelodyLyrics(rawLyrics) {
    if (!rawLyrics) return [];

    if (Array.isArray(rawLyrics)) {
        return rawLyrics.map(line => ({
            time: line?.time == null ? null : Math.max(0, Number(line.time) || 0),
            text: String(line?.text || '').trim()
        })).filter(line => line.text);
    }

    const raw = String(rawLyrics)
        .replace(/\\r/g, '')
        .replace(/\\n/g, '\n')
        .trim();

    if (!raw) return [];

    const timed = [];
    // Hỗ trợ LRC [MM:SS.xx], [M:SS.xx] và timestamp [HH:MM:SS].
    // Lyrics có thể bị dồn thành một dòng: [00:27.33]Câu 1 [00:35.83]Câu 2 ...
    const timestampRegex = /\[(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    const matches = [...raw.matchAll(timestampRegex)];

    if (matches.length) {
        for (let i = 0; i < matches.length; i++) {
            const match = matches[i];
            const next = matches[i + 1];

            const hours = match[1] != null ? Number(match[1]) || 0 : 0;
            const minutes = Number(match[2]) || 0;
            const seconds = Number(match[3]) || 0;
            const fraction = match[4]
                ? Number(('0.' + match[4]))
                : 0;

            const time = hours * 3600 + minutes * 60 + seconds + fraction;

            const textStart = match.index + match[0].length;
            const textEnd = next ? next.index : raw.length;

            const text = raw
                .slice(textStart, textEnd)
                .replace(/\n+/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();

            if (text) {
                timed.push({ time, text });
            }
        }

        return timed.sort((a, b) => a.time - b.time);
    }

    // Không có timestamp: mỗi dòng là một câu.
    return raw
        .split(/\n+/)
        .map(text => ({ time: null, text: text.trim() }))
        .filter(line => line.text);
}

function escapeMelodyLyricsText(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function getMelodyLyricsCurrentTime() {
    const song = window.songs?.[currentSongIndex];
    const src = String(song?.src || '').toLowerCase();
    const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');

    if (isYoutube) {
        if (youtubePlayer && typeof youtubePlayer.getCurrentTime === 'function') {
            try {
                const t = Number(youtubePlayer.getCurrentTime());
                if (Number.isFinite(t)) return Math.max(0, t);
            } catch (_) {}
        }
        return 0;
    }

    if (audio && Number.isFinite(audio.currentTime)) {
        return Math.max(0, Number(audio.currentTime));
    }

    return 0;
}

function getMelodyActiveLyricIndex(lines, current) {
    if (!lines.length) return -1;

    let activeIndex = -1;

    for (let i = 0; i < lines.length; i++) {
        if (lines[i].time == null) continue;

        if (current >= lines[i].time) {
            activeIndex = i;
        } else {
            break;
        }
    }

    // Chưa tới câu đầu tiên -> hiển thị câu đầu tiên.
    if (activeIndex < 0) {
        activeIndex = 0;
    }

    return activeIndex;
}

function renderMelodyLyricsLines(lines, activeIndex) {
    const lyricsBox = document.getElementById('lyrics');
    if (!lyricsBox) return;

    const line = lines[activeIndex];

    if (!line) {
        lyricsBox.innerHTML =
            '<div class="melody-lyrics-empty">Bài này chưa có lời bài hát.</div>';
        return;
    }

    const previousIndex = window.__melodyActiveLyricIndex ?? -1;

    // Chỉ hiện DUY NHẤT câu đang hát.
    // Không render toàn bộ lyrics lên màn hình nữa.
    if (
        previousIndex !== activeIndex ||
        window.__melodyLyricsRenderedSongIndex !== currentSongIndex
    ) {
        lyricsBox.innerHTML = `
            <div class="melody-lyrics-current-line" data-lyrics-index="${activeIndex}">
                <span>${escapeMelodyLyricsText(line.text)}</span>
            </div>
        `;

        window.__melodyActiveLyricIndex = activeIndex;
        window.__melodyLyricsRenderedSongIndex = currentSongIndex;
    }
}

async function updateLyrics() {
    const song = window.songs?.[currentSongIndex];
    const lyricsBox = document.getElementById('lyrics');
    if (!song || !lyricsBox) return;

    // Parse lyrics một lần cho mỗi bài.
    if (song.__melodyParsedLyricsSongId !== song.id) {
        let rawLyrics = song.lyrics || '';

        if (!String(rawLyrics).trim() && song.id && !song.__lyricsLookupDone) {
            song.__lyricsLookupDone = true;
            try {
                const response = await fetch(
                    '/api/songs/' + encodeURIComponent(song.id) + '/lyrics'
                );
                const data = await response.json();

                if (data?.success && data.lyrics) {
                    rawLyrics = data.lyrics;
                    song.lyrics = data.lyrics;
                }
            } catch (error) {
                console.warn('⚠️ Không tải được lyrics:', error);
            }
        }

        song.__melodyParsedLyrics = parseMelodyLyrics(rawLyrics);
        song.__melodyParsedLyricsSongId = song.id;
        window.__melodyActiveLyricIndex = -1;
        window.__melodyLyricsRenderedSongIndex = -1;
    }

    const lines = song.__melodyParsedLyrics || [];

    if (!lines.length) {
        lyricsBox.innerHTML =
            '<div class="melody-lyrics-empty">Bài này chưa có lời bài hát.</div>';
        window.__melodyActiveLyricIndex = -1;
        window.__melodyLyricsRenderedSongIndex = currentSongIndex;
        return;
    }

    const current = getMelodyLyricsCurrentTime();
    const activeIndex = getMelodyActiveLyricIndex(lines, current);

    renderMelodyLyricsLines(lines, activeIndex);
}

function formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function handleSongEnded() {
    window.isMusicPlaying = false; // Melody AI sync
    window.melodyAIPlaybackChanged?.(false);
    if (window.currentRoom) {
        if (window.isRoomDJ) {
            nextSong();
        }
    } else {
        nextSong();
    }
}

function nextSong() {
    let nextIdx = currentSongIndex + 1;

    if (nextIdx >= window.songs.length) {
        nextIdx = 0;
    }

    // =========================================================
    // LISTENING ROOM
    // Chỉ DJ mới được chuyển bài
    // =========================================================

    if (window.currentRoom && window.isRoomDJ) {

        playSong(nextIdx);

        socket.emit('player:play', {
            roomCode: window.currentRoom.code,
            song: window.songs[nextIdx],
            currentTime: 0,
            playbackRate:
                parseFloat(
                    document.getElementById('speed-control')?.value
                ) || 1,
            sentAt: Date.now()
        });

        return;
    }


    // =========================================================
    // AI DJ / QUEUE
    // =========================================================

    if (playQueue.length > 0) {

        const currentSong =
            window.songs[currentSongIndex];

        if (currentSong) {

            const qIdx =
                playQueue.findIndex(
                    song =>
                        Number(song.id) ===
                        Number(currentSong.id)
                );

            // Bài vừa phát xong → xóa khỏi queue
            if (qIdx !== -1) {

                playQueue.splice(qIdx, 1);

                // Cập nhật vị trí queue
                if (playQueue.length === 0) {

                    currentQueueIndex = -1;

                } else if (
                    currentQueueIndex > qIdx
                ) {

                    currentQueueIndex--;

                } else if (
                    currentQueueIndex >=
                    playQueue.length
                ) {

                    currentQueueIndex =
                        playQueue.length - 1;
                }
            }
        }


        // =====================================================
        // RENDER QUEUE CHÍNH
        // =====================================================

        renderQueue();


        // =====================================================
        // RENDER AI PLAYLIST
        // =====================================================

        if (
            typeof window.renderMelodyAIQueue ===
            'function'
        ) {
            window.renderMelodyAIQueue();
        }


        // =====================================================
        // CÒN BÀI TRONG QUEUE
        // → PHÁT BÀI TIẾP THEO
        // =====================================================

        if (playQueue.length > 0) {

            const nextQueueSong =
                playQueue[0];

            const nextIndex =
                window.songs.findIndex(
                    song =>
                        Number(song.id) ===
                        Number(nextQueueSong.id)
                );

            if (nextIndex !== -1) {

                playSong(nextIndex);

                return;
            }
        }
    }


    // =========================================================
    // QUEUE HẾT
    // → QUAY LẠI CƠ CHẾ PHÁT NHẠC BÌNH THƯỜNG
    // =========================================================

    playSong(nextIdx);
}

function prevSong() {
    let prevIdx = (currentSongIndex - 1 + window.songs.length) % window.songs.length;

    if (window.currentRoom && window.isRoomDJ) {
        playSong(prevIdx);
        socket.emit('player:play', {
            roomCode: window.currentRoom.code,
            song: window.songs[prevIdx],
            currentTime: 0,
            playbackRate: parseFloat(document.getElementById('speed-control')?.value) || 1,
            sentAt: Date.now()
        });
        return;
    }

    if (playQueue.length > 0 && currentQueueIndex > 0) {
        currentQueueIndex--;
        const qPrevIdx = window.songs.findIndex(s => s.id === playQueue[currentQueueIndex].id);
        if (qPrevIdx !== -1) {
            playSong(qPrevIdx);
            return;
        }
    }

    currentQueueIndex = -1;
    playSong(prevIdx);
}

async function toggleCurrentSongLike() {
    const song = window.songs[currentSongIndex];
    if (!song) return false;

    try {
        await window.toggleLike(song.id);

        // toggleLike() lấy trạng thái liked từ server, không đảo thêm lần nữa.
        const currentLiked = !!song.liked;

        const btn = document.getElementById('like-btn');
        if (btn) {
            btn.innerHTML = `<i class="fas fa-heart ${currentLiked ? 'text-red-500' : ''}"></i>`;
        }

        // Đồng bộ nút thích trong Visualizer.
        const mvBtn = document.getElementById('mv-like');
        if (mvBtn) {
            mvBtn.classList.toggle('is-liked', currentLiked);
            mvBtn.setAttribute('aria-pressed', String(currentLiked));
            mvBtn.title = currentLiked
                ? 'Đã thích — xóa khỏi thư viện'
                : 'Thích — thêm vào thư viện';
            mvBtn.innerHTML = `<i class="${currentLiked ? 'fas' : 'far'} fa-heart${currentLiked ? ' text-red-500' : ''}"></i>`;
        }

        return currentLiked;
    } catch (err) {
        console.log(err);
        return false;
    }
}
// ================= QUEUE LOGIC =================
function toggleQueuePanel() {
    const panel = document.getElementById('queue-panel');
    if (panel) panel.classList.toggle('hidden');
}

function addToQueue(songId) {
    const song = window.songs.find(s => s.id === songId);
    if (!song) return;

    if (playQueue.find(s => s.id === song.id)) {
        return alert('Đã có trong hàng đợi');
    }

    playQueue.push(song);
    if (currentQueueIndex === -1) currentQueueIndex = 0;
    renderQueue();
}

function removeQueue(index) {
    if (index < 0 || index >= playQueue.length) return;

    const removed = playQueue[index];

    const wasCurrent =
        Number(removed?.id) ===
        Number(window.songs?.[currentSongIndex]?.id);

    // Xóa bài khỏi queue
    playQueue.splice(index, 1);

    // Cập nhật vị trí queue hiện tại
    if (playQueue.length === 0) {
        currentQueueIndex = -1;
    } else if (currentQueueIndex > index) {
        currentQueueIndex--;
    } else if (currentQueueIndex >= playQueue.length) {
        currentQueueIndex = playQueue.length - 1;
    }

    // Render queue chính
    renderQueue();

    // Render lại danh sách AI
    if (typeof window.renderMelodyAIQueue === 'function') {
        window.renderMelodyAIQueue();
    }

    // Nếu xóa đúng bài đang phát
    // thì chuyển sang bài tiếp theo
    if (wasCurrent && !window.currentRoom) {
        nextSong();
    }
}

function moveQueueUp(index) {
    if (index <= 0) return;
    [playQueue[index - 1], playQueue[index]] = [playQueue[index], playQueue[index - 1]];
    renderQueue();
}

function moveQueueDown(index) {
    if (index >= playQueue.length - 1) return;
    [playQueue[index + 1], playQueue[index]] = [playQueue[index], playQueue[index + 1]];
    renderQueue();
}

function clearQueue() {
    playQueue = [];
    currentQueueIndex = -1;

    renderQueue();

    if (typeof window.renderMelodyAIQueue === 'function') {
        window.renderMelodyAIQueue();
    }
}
// =========================================================
// AI DJ QUEUE
// =========================================================

// ============================================================
// AI DJ QUEUE
// ============================================================

// AI dùng chung playQueue thật của player.
// AI playlist mới -> thay queue + phát bài đầu.
// AI append -> thêm cuối queue, KHÔNG đổi bài đang phát.

function setAIQueue(songs, autoPlay = true) {

    if (!Array.isArray(songs) || songs.length === 0) {
        return false;
    }

    // Không cho AI điều khiển Listening Room.
    if (window.currentRoom) {
        alert('AI DJ hiện không điều khiển nhạc trong Listening Room.');
        return false;
    }

    // Lọc ID không hợp lệ và bài trùng trong kết quả AI.
    const seen = new Set();
    const uniqueSongs = songs.filter(song => {
        const id = Number(song?.id);
        if (!Number.isFinite(id) || id <= 0 || seen.has(id)) return false;
        seen.add(id);
        return true;
    });

    if (uniqueSongs.length === 0) return false;

    if (!Array.isArray(window.songs)) window.songs = [];

    // Đảm bảo các bài AI có trong thư viện bài hát.
    uniqueSongs.forEach(song => {
        const exists = window.songs.some(
            s => Number(s.id) === Number(song.id)
        );
        if (!exists) window.songs.push(song);
    });

    // Ghi nhận bài hiện tại TRƯỚC KHI thay queue.
    // Khi đang phát, không gọi playSong() và không nạp lại audio/YouTube.
    const currentSong = window.songs[currentSongIndex] || null;
    const preserveCurrentPlayback = Boolean(
        isPlaying && currentSong && currentSong.id != null
    );
    const currentSongId = preserveCurrentPlayback
        ? Number(currentSong.id)
        : null;

    // Thay danh sách AI nhưng không đưa bài đang phát vào queue lần nữa.
    playQueue = uniqueSongs.filter(song =>
        currentSongId == null || Number(song.id) !== currentSongId
    );
    currentQueueIndex = playQueue.length > 0 ? 0 : -1;

    nextPopupShown = false;
    nextPopupLocked = false;
    document.getElementById('next-popup')?.classList.add('hidden');

    renderQueue();

    if (typeof window.renderMelodyAIQueue === 'function') {
        window.renderMelodyAIQueue();
    }

    // Đang phát nhạc: giữ nguyên nguồn phát, vị trí, thời gian và trạng thái.
    // Playlist AI chỉ chờ; bài kế tiếp sẽ được phát khi bài hiện tại kết thúc.
    if (preserveCurrentPlayback) {
        console.log('🎵 AI playlist updated; preserving current playback:', {
            currentSongId,
            queuedSongs: playQueue.length
        });
        return true;
    }

    // Nếu không có bài đang phát, tuân theo lựa chọn autoPlay của caller.
    if (!autoPlay || playQueue.length === 0) return true;

    const firstIndex = window.songs.findIndex(
        song => Number(song.id) === Number(playQueue[0].id)
    );

    if (firstIndex === -1) return false;

    playSong(firstIndex, 0, false);
    return true;
}

// ============================================================
// AI APPEND
// ============================================================

// Thêm bài vào CUỐI queue hiện tại.
//
// QUAN TRỌNG:
// - Không xóa queue cũ.
// - Không gọi playSong().
// - Không pause audio.
// - Không đổi currentSongIndex.
// - Không làm gián đoạn bài đang phát.

function appendAIQueue(songs) {

    if (
        !Array.isArray(songs) ||
        songs.length === 0
    ) {

        return false;

    }


    // Không dùng AI DJ trong Listening Room
    if (window.currentRoom) {

        return false;

    }


    // --------------------------------------------------------
    // LẤY ID CÁC BÀI ĐÃ CÓ TRONG QUEUE
    // --------------------------------------------------------

    const existingIds =
        new Set(
            playQueue.map(
                song =>
                    Number(song.id)
            )
        );


    // --------------------------------------------------------
    // CHỈ LẤY BÀI CHƯA CÓ
    // --------------------------------------------------------

    const additions =
        songs.filter(song => {

            const id =
                Number(song?.id);


            if (
                !Number.isFinite(id)
            ) {

                return false;

            }


            if (
                existingIds.has(id)
            ) {

                return false;

            }


            existingIds.add(id);

            return true;

        });


    if (
        additions.length === 0
    ) {

        return false;

    }


    // --------------------------------------------------------
    // THÊM VÀO window.songs + playQueue
    // --------------------------------------------------------

    additions.forEach(song => {

        const exists =
            window.songs.some(
                s =>
                    Number(s.id) ===
                    Number(song.id)
            );


        if (!exists) {

            window.songs.push(song);

        }


        // CHỈ PUSH
        // KHÔNG playSong()
        // KHÔNG load audio
        // KHÔNG đổi bài hiện tại

        playQueue.push(song);

    });


    // --------------------------------------------------------
    // GIỮ NGUYÊN BÀI ĐANG PHÁT
    // --------------------------------------------------------

    // Nếu trước đó queue rỗng
    // thì mới đặt currentQueueIndex.

    if (
        currentQueueIndex === -1 &&
        playQueue.length > 0
    ) {

        currentQueueIndex = 0;

    }


    // --------------------------------------------------------
    // RENDER
    // --------------------------------------------------------

    renderQueue();


    if (
        typeof window.renderMelodyAIQueue ===
        'function'
    ) {

        window.renderMelodyAIQueue();

    }


    console.log(
        '➕ AI APPEND:',
        additions.map(
            song => ({
                id: song.id,
                title: song.title,
                artist: song.artist
            })
        )
    );


    console.log(
        '🎵 QUEUE AFTER APPEND:',
        playQueue.map(
            song => ({
                id: song.id,
                title: song.title,
                artist: song.artist
            })
        )
    );


    return true;

}


// ============================================================
// EXPOSE AI QUEUE FUNCTIONS
// ============================================================

window.setAIQueue =
    setAIQueue;


window.appendAIQueue =
    appendAIQueue;


window.getCurrentPlayQueue = function () {
    return [...playQueue];
};

window.pausePlayback = pausePlayback;

// Shared volume API used by the Visualizer. This avoids depending on
// private player variables and keeps MP3/YouTube volume in sync.
window.getMelodyVolume = () => {
    const control = document.getElementById('volume-control');
    if (control) return Math.max(0, Math.min(1, Number(control.value) / 100));
    if (audio) return Math.max(0, Math.min(1, Number(audio.volume) || 0));
    if (youtubePlayer?.getVolume) {
        try { return Math.max(0, Math.min(1, Number(youtubePlayer.getVolume()) / 100)); } catch (_) {}
    }
    return 1;
};

window.setMelodyVolume = (value) => {
    const normalized = Math.max(0, Math.min(1, Number(value) || 0));
    const percent = Math.round(normalized * 100);

    if (audio) {
        audio.volume = normalized;
        audio.muted = normalized <= 0;
    }

    if (youtubePlayer?.setVolume) {
        try {
            if (normalized <= 0) youtubePlayer.mute?.();
            else {
                youtubePlayer.unMute?.();
                youtubePlayer.setVolume(percent);
            }
        } catch (_) {}
    }

    const control = document.getElementById('volume-control');
    if (control) control.value = String(percent);

    return normalized;
};

window.getMelodyPlayerState = () => ({
    isPlaying,
    currentSongIndex,
    song: window.songs?.[currentSongIndex] || null,
    queueLength: playQueue.length,
    volume: Number(document.getElementById('volume-control')?.value ?? 100),
    speed: Number(document.getElementById('speed-control')?.value ?? 1)
});
function renderQueue() {
    const queue = document.getElementById('queue-list');
    if (!queue) return;
    if (playQueue.length === 0) {
        queue.innerHTML = `<div class="text-zinc-500 text-center py-5">Hàng đợi trống</div>`;
        return;
    }
    queue.innerHTML = `<button onclick="clearQueue()" class="w-full mb-3 bg-red-500 rounded-lg py-2 text-sm">Xóa tất cả</button>` +
        playQueue.map((song, index) => `
        <div class="flex gap-3 items-center bg-zinc-800 rounded-xl p-2">
            <img src="${song.cover}" class="w-12 h-12 rounded-lg object-cover">
            <div class="flex-1 min-w-0">
                <div class="truncate text-sm">${song.title}</div>
                <div class="truncate text-xs text-zinc-500">${song.artist}</div>
            </div>
            <button onclick="const idx = window.songs.findIndex(s=>s.id===${song.id}); if(idx!==-1) playSong(idx);" class="text-emerald-400">▶</button>
            <button onclick="moveQueueUp(${index})" class="text-blue-400">↑</button>
            <button onclick="moveQueueDown(${index})" class="text-yellow-400">↓</button>
            <button onclick="removeQueue(${index})" class="text-red-500">×</button>
        </div>`).join('');
}

function showNextPopup() {
    if (nextPopupShown) return;

    let nextSongData = null;
    if (playQueue.length > 0) {
        nextSongData = playQueue[0];
    } else {
        let nextIndex = currentSongIndex + 1;
        if (nextIndex >= window.songs.length) nextIndex = 0;
        nextSongData = window.songs[nextIndex];
    }

    if (!nextSongData) return;

    document.getElementById('next-popup-cover').src = nextSongData.cover;
    document.getElementById('next-popup-title').textContent = nextSongData.title;
    document.getElementById('next-popup-artist').textContent = nextSongData.artist;
    document.getElementById('next-popup')?.classList.remove('hidden');

    nextPopupShown = true;
}

function hideNextPopup() {
    document.getElementById('next-popup').classList.add('hidden');
    nextPopupShown = false;
    nextPopupLocked = true;
}

function playNextNow() {
    hideNextPopup();
    nextSong();
}

function playSongFromQueue(index) {
    const song = playQueue[index];
    if (!song) return;

    currentQueueIndex = index;
    const realIndex = window.songs.findIndex(s => s.id === song.id);
    if (realIndex !== -1) playSong(realIndex);
}

// ====================== LISTEN TO SOCKET SYNC ======================
socket.on('player:pause', ({ currentTime }) => {
    if (window.currentRoom && window.isRoomDJ) return; 

    isPlaying = false;
    window.melodyAIPlaybackChanged?.(false);
    
    const btn = document.getElementById('play-btn');
    if (btn) btn.innerHTML = `<i class="fas fa-play"></i>`;
    
    const nowCover = document.getElementById('now-cover');
    if (nowCover) nowCover.classList.add('paused');

    const parsedTime = parseFloat(currentTime);
    const safeTime = (isNaN(parsedTime) || parsedTime < 0) ? 0 : parsedTime;

    if (youtubePlayer && typeof youtubePlayer.pauseVideo === 'function') {
        try {
            youtubePlayer.pauseVideo();
            setTimeout(() => {
                if (typeof youtubePlayer.seekTo === 'function') {
                    youtubePlayer.seekTo(safeTime, false); // false để khóa buffer dừng hẳn
                }
            }, 50);
        } catch (e) { console.log(e); }
    } else if (audio) {
        try {
            audio.pause();
            audio.currentTime = safeTime;
        } catch (e) { console.log(e); }
    }
});

socket.on('player:play', (data) => {
    if (!data || !data.song || !window.songs) return;
    if (window.currentRoom && window.isRoomDJ) return; 

    const idx = window.songs.findIndex(s => s.id === data.song.id);
    if (idx === -1) return;

    // 1. Đồng bộ giao diện Text & Image cho Member trước
    const nowCover = document.getElementById('now-cover');
    const nowTitle = document.getElementById('now-title');
    const nowArtist = document.getElementById('now-artist');

    if (nowCover) nowCover.src = data.song.cover || "https://picsum.photos/id/1015/300/300";
    if (nowTitle) nowTitle.textContent = data.song.title || "Chưa phát bài nào";
    if (nowArtist) nowArtist.textContent = data.song.artist || "MelodyVN";

    // 2. Đồng bộ trạng thái nút bấm
    isPlaying = true;
        window.melodyAIPlaybackChanged?.(true);
    const btn = document.getElementById('play-btn');
    if (btn) btn.innerHTML = `<i class="fas fa-pause"></i>`;
    if (nowCover) nowCover.classList.remove('paused');

    // 3. Tính toán thời gian thực tế kèm độ trễ mạng
    const rawTime = parseFloat(data.currentTime);
    const djTime = isNaN(rawTime) ? 0 : rawTime;
    const latency = data.sentAt ? (Date.now() - data.sentAt) / 1000 : 0;
    const safeLatency = (latency > 0 && latency < 4) ? latency : 0;
    const calculatedTime = djTime + safeLatency;

    // 4. Đồng bộ tốc độ phát
    const targetSpeed = parseFloat(data.playbackRate) || 1;
    const speedControl = document.getElementById('speed-control');
    if (speedControl) speedControl.value = targetSpeed.toString();

    const srcLower = (data.song.src || "").toLowerCase();
    const isYouTube = srcLower.includes("youtube.com") || srcLower.includes("youtu.be");

    // KIỂM TRA XEM CÓ THẬT SỰ LÀ ĐỔI BÀI MỚI KHÔNG
    const isSameSong = (idx === currentSongIndex);
    currentSongIndex = idx; // Cập nhật vị trí bài hát chạy ngầm

    if (isYouTube) {
        // --- XỬ LÝ ĐỒNG BỘ YOUTUBE ---
        if (!youtubePlayer || typeof youtubePlayer.loadVideoById !== 'function') {
            // Nếu chưa có trình phát YouTube, bắt buộc phải khởi tạo lần đầu thông qua playSong
            playSong(idx, calculatedTime, false);
        } else {
            const currentVideoId = youtubePlayer.getVideoData ? youtubePlayer.getVideoData().video_id : "";
            const newVideoId = extractYouTubeId(data.song.src);

            if (currentVideoId === newVideoId) {
                // Bài cũ đang chạy dở -> Chỉ play và seek, CẤM gọi loadVideoById
                youtubePlayer.playVideo();
                setTimeout(() => {
                    try {
                        youtubePlayer.setPlaybackRate(targetSpeed);
                        if (Math.abs(youtubePlayer.getCurrentTime() - calculatedTime) > 2 || data.isResume) {
                            youtubePlayer.seekTo(calculatedTime, true);
                        }
                    } catch (e) {}
                }, 100);
            } else {
                // Đổi bài mới hoàn toàn -> Load video mới
                playSong(idx, calculatedTime, false);
            }
        }
    } else {
        // --- XỬ LÝ ĐỒNG BỘ MP3 (HTML5 AUDIO) ---
        // Chuẩn hóa URL để so sánh chính xác (tránh lệch dấu gạch chéo hoặc giao thức http/https)
        const tempLink = document.createElement('a');
        tempLink.href = data.song.src;
        const targetSrc = tempLink.href;
        
        const currentSrc = audio ? audio.src : "";

        if (currentSrc === targetSrc && audio.src !== "") {
            // ĐÚNG BÀI CŨ ĐANG PHÁT -> Chỉ bật chạy và gán timeline trực tiếp, KHÔNG nạp lại src
            audio.playbackRate = targetSpeed;
            audio.play().then(() => {
                if (Math.abs(audio.currentTime - calculatedTime) > 2 || data.isResume) {
                    audio.currentTime = calculatedTime;
                }
            }).catch(e => {
                // Phòng hờ bị trình duyệt chặn autoplay
                audio.currentTime = calculatedTime;
            });
        } else {
            // BÀI MỚI HOÀN TOÀN -> Lúc này mới được phép dùng playSong để thay đổi nguồn cội src
            playSong(idx, calculatedTime, false);
        }
    }
});

function updatePlayerVisibility() {
    const controlButtons = document.querySelector('.flex-1.flex.flex-col.items-center.justify-center .text-2xl');
    const progressBar = document.querySelector('.w-full.max-w-md.flex.items-center.gap-3');

    if (window.currentRoom && !window.isRoomDJ) {
        if (controlButtons) controlButtons.style.visibility = "hidden";
        if (progressBar) progressBar.style.pointerEvents = "none"; 
    } else {
        if (controlButtons) controlButtons.style.visibility = "visible";
        if (progressBar) progressBar.style.pointerEvents = "auto";
    }
}

// PLAYER UI is initialized by js/app.js after authentication.
// EXPORTS
Object.assign(window, {

    initPlayer,

    initPlayerUI,

    playSong,

    togglePlay,

    setMelodyPlaybackState,

    nextSong,

    prevSong,

    toggleQueuePanel,

    addToQueue,

    removeQueue,

    moveQueueUp,

    moveQueueDown,

    clearQueue,

    renderQueue,

    hideNextPopup,

    playNextNow,

    playSongFromQueue,

    updatePlayerVisibility,

    // AI DJ
    setAIQueue,

    appendAIQueue,

    getCurrentPlayQueue

});