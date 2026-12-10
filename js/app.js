// js/app.js
const API_BASE_URL = "https://melody-ehdi.onrender.com";

let currentPage = 1;
let loadingSongs = false;

// Phân trang danh sách bài hát chính và thư viện.
const SONGS_PER_PAGE = 20;
let currentSongListPage = 1;
let currentSongListData = null;

window.isMusicPlaying = false;

// Lịch sử hội thoại Melody AI
window.aiConversation = [];

document.addEventListener('DOMContentLoaded', () => {
    window.songs = [];

    const token = localStorage.getItem('token');

    if (!token) {
        document.getElementById('login-modal')?.classList.remove('hidden');
        return;
    }

    document.getElementById('login-modal')?.classList.add('hidden');

    initPlayer();
    initPlayerUI();

    loadHome();
    updateGreeting();
    fetchSongs();
    checkAdmin();
});


// ====================== UTILS & UI UPDATES ======================


async function loadPersonalizedRecommendations() {
    const section = document.getElementById('personalized-recommendations');
    const list = document.getElementById('personalized-recommend-list');
    if (!section || !list) return;

    try {
        const res = await fetch(
            `${API_BASE_URL}/api/recommendations?limit=8`,
            {
                headers: {
                    'Authorization': localStorage.getItem('token') || ''
                }
            }
        );

        const data = await res.json();
        if (!res.ok || !data.success || !Array.isArray(data.songs) || !data.songs.length) {
            section.classList.add('hidden');
            return;
        }

        section.classList.remove('hidden');
        list.innerHTML = data.songs.map(song => `
            <button
                type="button"
                class="melody-recommend-card group"
                onclick="playRecommendedSong(${Number(song.id)})"
                title="Phát ${escapeHtml(song.title || 'bài hát')}"
            >
                <div class="melody-recommend-cover-wrap">
                    <img
                        src="${escapeHtml(song.cover || '')}"
                        alt="${escapeHtml(song.title || '')}"
                        class="melody-recommend-cover"
                        loading="lazy"
                    >
                    <span class="melody-recommend-play">
                        <i class="fas fa-play"></i>
                    </span>
                </div>

                <div class="melody-recommend-title">
                    ${escapeHtml(song.title || 'Không tên')}
                </div>

                <div class="melody-recommend-artist">
                    ${escapeHtml(song.artist || 'Nghệ sĩ')}
                </div>
            </button>
        `).join('');
    } catch (error) {
        console.warn('⚠️ Không tải được Dành cho bạn:', error);
        section.classList.add('hidden');
    }
}

function scrollPersonalizedRecommendations(direction) {
    const list = document.getElementById('personalized-recommend-list');
    if (!list) return;

    const firstCard = list.querySelector('.melody-recommend-card');
    const cardWidth = firstCard?.getBoundingClientRect().width || 200;
    const gap = parseFloat(getComputedStyle(list).columnGap || getComputedStyle(list).gap || '24') || 24;

    list.scrollBy({
        left: direction * (cardWidth + gap) * 3,
        behavior: 'smooth'
    });
}

function playRecommendedSong(songId) {
    const index = Array.isArray(window.songs)
        ? window.songs.findIndex(song => Number(song?.id) === Number(songId))
        : -1;

    if (index >= 0 && typeof playSong === 'function') {
        playSong(index);
        return;
    }

    fetchSongs().then(() => {
        const refreshedIndex = Array.isArray(window.songs)
            ? window.songs.findIndex(song => Number(song?.id) === Number(songId))
            : -1;
        if (refreshedIndex >= 0 && typeof playSong === 'function') {
            playSong(refreshedIndex);
        }
    });
}

function checkAdmin() {
    let user = null;

    try {
        const storedUser = localStorage.getItem('user');
        user = storedUser ? JSON.parse(storedUser) : null;
    } catch (e) {
        user = null;
    }

    const mobileCenterBox =
        document.getElementById('mobile-center-btn-box');

    if (!mobileCenterBox) return;

    if (user && user.role === 'admin') {

        mobileCenterBox.innerHTML = `
            <button
                id="mobile-upload-btn"
                onclick="uploadMusic()"
                class="absolute -top-7 w-12 h-12 rounded-full bg-emerald-500 text-white flex items-center justify-center text-xl shadow-xl border-4 border-black active:scale-90 transition"
            >
                <i class="fas fa-plus"></i>
            </button>
        `;

    } else {

        mobileCenterBox.innerHTML = `
            <button
                id="mobile-room-btn"
                onclick="openRoomModal()"
                class="absolute -top-7 w-12 h-12 rounded-full bg-emerald-500 text-black flex items-center justify-center text-lg shadow-xl border-4 border-black active:scale-90 transition"
            >
                <i class="fas fa-headphones"></i>
            </button>
        `;
    }
}


function updateGreeting() {
    const greetingElement =
        document.getElementById('greeting-text');

    if (!greetingElement) return;

    const hour = new Date().getHours();

    let greeting =
        (hour >= 5 && hour < 12)
            ? "Chào buổi sáng 👋"
            : (hour >= 12 && hour < 18)
                ? "Chào buổi chiều ☀️"
                : (hour >= 18 && hour < 22)
                    ? "Chào buổi tối 🌙"
                    : "Làm tí nhạc đêm khuya nào ✨";

    greetingElement.innerText = greeting;
}


function getYoutubeId(url) {
    const regExp =
        /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&]+)/;

    const match = url.match(regExp);

    return match ? match[1] : '';
}


// ====================== CORE RENDER ======================

function loadHome() {

    let user = null;

    try {
        user = JSON.parse(localStorage.getItem('user'));
    } catch (e) {
        user = null;
    }

    const html = `
        <div class="p-8 pb-32">

            <!-- HEADER -->
            <div class="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-8">

                <div>

                    <h1
                        id="greeting-text"
                        class="text-4xl font-bold mb-2"
                    >
                        Chào buổi sáng 👋
                    </h1>

                    <p class="text-zinc-400 mb-2">

                        👤 USER:

                        <span class="text-white font-medium">
                            ${user?.username || ''}
                        </span>

                        <span class="ml-2 px-2 py-1 rounded bg-emerald-600 text-xs text-white">
                            ${user?.role || ''}
                        </span>

                    </p>

                    <p
                        id="song-count"
                        class="text-zinc-400"
                    >
                        Playlist của bạn (${window.songs.length} bài)
                    </p>

                </div>


                <!-- SEARCH / FILTER -->

                <div class="flex gap-3 w-full md:w-auto">

                    <div class="relative flex-1 md:w-96">

                        <i class="fas fa-search absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400"></i>

                        <input
                            type="text"
                            id="search-input"
                            placeholder="Tìm bài hát..."
                            class="w-full bg-zinc-900 border border-zinc-700 rounded-2xl py-3 pl-12 pr-4 outline-none focus:border-emerald-500"
                            oninput="searchSongs(this.value)"
                        >

                    </div>


                    <select
                        id="category-filter"
                        onchange="filterByCategory(this.value)"
                        class="bg-zinc-900 border border-zinc-700 rounded-2xl px-4 py-3 outline-none"
                    >

                        <option value="">
                            🎵 Tất cả
                        </option>

                        <option value="V-Pop">
                            V-Pop
                        </option>

                        <option value="US-UK">
                            US-UK
                        </option>

                        <option value="Rap">
                            Rap
                        </option>

                        <option value="Lo-fi">
                            Lo-fi
                        </option>

                        <option value="EDM">
                            EDM
                        </option>

                        <option value="Remix">
                            Remix
                        </option>

                        <option value="Ballad">
                            Ballad
                        </option>
                           </option>

                        <option value="Rap">
                           Rap
                        </option>
                    </select>


                    ${
                        user?.role === 'admin'
                            ? `
                                <button
                                    onclick="uploadMusic()"
                                    class="bg-emerald-600 hover:bg-emerald-500 px-6 py-3 rounded-2xl font-medium flex items-center gap-2"
                                >
                                    <i class="fas fa-plus"></i>
                                    Thêm
                                </button>
                            `
                            : ''
                    }

                </div>

            </div>


           <!-- ================= MELODY AI ================= -->

<div
    id="melody-ai-widget"
    class="fixed right-[70px] bottom-[24px] z-[9999] w-[410px] h-[620px] pointer-events-none"
>

    <!-- ================= AI PANEL ================= -->

    <div
        id="melody-ai-panel"
        class="hidden fixed z-[10000] w-[410px] max-w-[calc(100vw-1.25rem)] h-[500px] pointer-events-auto bg-[#0b0b0d]/[.97] backdrop-blur-2xl border border-white/[.08] rounded-[26px] shadow-[0_25px_90px_rgba(0,0,0,.65)] overflow-hidden flex flex-col"
    >

        <!-- ================= HEADER ================= -->

        <div
            class="px-5 py-4 border-b border-white/[.07] bg-gradient-to-b from-white/[.035] to-transparent flex items-center justify-between shrink-0"
        >

            <div class="flex items-center gap-3">

                <!-- AI ICON -->

                <div
                    class="relative w-11 h-11 rounded-[15px] bg-emerald-500 text-black flex items-center justify-center shadow-[0_8px_25px_rgba(16,185,129,.18)]"
                >

                    <i
                        class="fas fa-wand-magic-sparkles text-[16px]"
                    ></i>

                    <span
                        class="absolute right-[-1px] bottom-[-1px] w-[11px] h-[11px] rounded-full bg-emerald-300 border-[2px] border-[#0b0b0d]"
                    ></span>

                </div>


                <!-- TITLE -->

                <div>

                    <div class="flex items-center gap-2">

                        <button
                            id="melody-voice-indicator"
                            type="button"
                            class="melody-mobile-voice-indicator"
                            title="Voice Melody"
                            aria-label="Trạng thái Voice Melody"
                        >
                            <i class="fas fa-microphone"></i>
                            <span>Voice</span>
                        </button>

                        <span
                            class="text-white font-bold text-[15px]"
                        >
                            Melody AI
                        </span>

                        <span
                            class="px-2 py-[2px] rounded-full bg-emerald-500/[.10] border border-emerald-500/[.12] text-emerald-400 text-[9px] font-semibold tracking-wide"
                        >
                            ONLINE
                        </span>

                    </div>

                    <p
                        class="text-zinc-500 text-[11px] mt-[2px]"
                    >
                        Trợ lý âm nhạc của bạn
                    </p>

                </div>

            </div>


            <!-- CLOSE -->

            <button
                type="button"
                onclick="closeMelodyAI()"
                class="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-500 hover:text-white hover:bg-white/[.06] transition"
                title="Đóng"
            >

                <i class="fas fa-xmark text-[16px]"></i>

            </button>

        </div>


        <!-- ================= CHAT AREA ================= -->

        <div
            id="ai-result"
            class="flex-1 overflow-y-auto px-4 py-3 space-y-3"
        >

            <!-- AI MESSAGE -->

            <div
                class="flex items-start gap-2.5"
            >

                <!-- AI AVATAR -->

                <div
                    class="w-8 h-8 rounded-[11px] bg-emerald-500/[.10] text-emerald-400 flex items-center justify-center shrink-0 mt-1"
                >

                    <i
                        class="fas fa-wand-magic-sparkles text-[11px]"
                    ></i>

                </div>


                <div
                    class="max-w-[84%]"
                >

                    <!-- MESSAGE -->

                    <div
                        class="bg-[#17171b] border border-white/[.055] rounded-[18px] rounded-tl-[5px] px-3.5 py-3 text-[13px] leading-[1.55] text-zinc-200 shadow-sm"
                    >

                        <p>
                            Chào 👋
                            Tôi là
                            <span class="font-semibold text-white">
                                Melody AI
                            </span>
                        </p>

                        <p class="text-zinc-400 mt-1">

                            Nói tôi biết bạn muốn nghe gì,
                            tôi sẽ tìm nhạc phù hợp trong thư viện.

                        </p>

                    </div>


                    <!-- SUGGESTIONS -->

                    <div
                        class="flex flex-wrap gap-2 mt-3"
                    >

                        <button
                            type="button"
                            onclick="
                                document.getElementById('ai-mood-input').value='Nhạc chill nghe ban đêm';
                                createAIPlaylist();
                            "
                            class="ai-suggestion-chip"
                        >
                            🌙 Chill ban đêm
                        </button>


                        <button
                            type="button"
                            onclick="
                                document.getElementById('ai-mood-input').value='Cho tôi nhạc của Vũ';
                                createAIPlaylist();
                            "
                            class="ai-suggestion-chip"
                        >
                            🎤 Nhạc của Vũ
                        </button>


                        <button
                            type="button"
                            onclick="
                                document.getElementById('ai-mood-input').value='Cho tôi Rap Việt để tập gym';
                                createAIPlaylist();
                            "
                            class="ai-suggestion-chip"
                        >
                            🔥 Rap tập gym
                        </button>

                    </div>

                </div>

            </div>

        </div>


        <!-- ================= INPUT ================= -->

        <div
            class="px-4 pb-3 pt-3 border-t border-white/[.07] bg-[#0b0b0d]/[.96] shrink-0"
        >

            <!-- INPUT BOX -->

            <div
                class="flex items-end gap-2 bg-[#18181c] border border-white/[.07] rounded-[19px] p-2 transition focus-within:border-emerald-500/[.35] focus-within:ring-2 focus-within:ring-emerald-500/[.08]"
            >

                <textarea
                    id="ai-mood-input"
                    rows="2"
                    placeholder="Nói với Melody AI..."
                    class="flex-1 min-w-0 bg-transparent resize-none outline-none px-2 py-1.5 text-[13px] text-white placeholder:text-zinc-600 leading-relaxed"
                    onkeydown="
                        if(event.key === 'Enter' && !event.shiftKey){
                            event.preventDefault();
                            createAIPlaylist();
                        }
                    "
                ></textarea>


                <!-- SEND -->

                <button
                    id="ai-mood-btn"
                    type="button"
                    onclick="createAIPlaylist()"
                    class="w-12 h-12 rounded-[15px] bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-black flex items-center justify-center shrink-0 transition shadow-[0_7px_22px_rgba(16,185,129,.16)]"
                    title="Gửi"
                >

                    <i
                        class="fas fa-paper-plane text-[13px]"
                    ></i>

                </button>

            </div>


            <!-- FOOTER -->

            <div
                class="flex items-center justify-between px-1 pt-2 text-[10px] text-zinc-600"
            >

                <span>
                    Enter để gửi
                    <span class="text-zinc-700">•</span>
                    Shift+Enter xuống dòng
                </span>


                <button
                    type="button"
                    onclick="resetMelodyAIConversation()"
                    class="hover:text-zinc-300 transition"
                >
                    <i class="fas fa-rotate-right mr-1"></i>
                    Làm mới
                </button>

            </div>

        </div>

    </div>


    <!-- ================= FLOATING BUTTON ================= -->

    <button
        id="melody-ai-drag-btn"
        type="button"
        class="melody-ai-avatar-button select-none"
        style="touch-action:none !important; -webkit-user-select:none; user-select:none; cursor:grab; pointer-events:auto;"
        title="Bấm để trò chuyện với Melody AI · kéo để di chuyển"
        aria-label="Mở Melody AI"
    >
        <span class="melody-ai-avatar-label" aria-hidden="true">
            <span>Hỏi Melody</span>
        </span>
        <span class="melody-ai-avatar-glow" aria-hidden="true"></span>
        <span id="melody-ai-avatar" class="melody-ai-avatar" aria-hidden="true"></span>
        <span id="melody-ai-status-dot" class="melody-ai-status-dot" aria-hidden="true"></span>
    </button>

</div>


<!-- ================= AI STYLE ================= -->

<style>

    /*
     * SUGGESTION CHIP
     */

    .melody-ai-avatar-button {
        position: absolute;
        right: -2px;
        bottom: 0;
        width: 104px;
        height: 132px;
        border: 0;
        padding: 0;
        background: transparent;
        display: flex;
        align-items: center;
        justify-content: center;
        filter: drop-shadow(0 14px 30px rgba(16,185,129,.20));
        transition: transform .2s ease, filter .2s ease;
    }

    .melody-ai-avatar-button:hover {
        transform: translateY(-3px) scale(1.03);
        filter: drop-shadow(0 18px 36px rgba(16,185,129,.30));
    }

    /* Smooth Melody AI panel entrance/exit */
    #melody-ai-panel {
        opacity: 0;
        transform: translateY(12px) scale(.97);
        transform-origin: bottom right;
        transition: opacity .22s ease, transform .26s cubic-bezier(.2,.8,.2,1);
        visibility: hidden;
    }

    #melody-ai-panel:not(.hidden) {
        opacity: 1;
        transform: translateY(0) scale(1);
        visibility: visible;
    }


    /* ================= PERSONALIZED RECOMMENDATIONS ================= */
    .melody-recommend-section {
        position: relative;
        width: 100%;
    }

    .melody-recommend-header {
        margin-bottom: 22px;
    }

    .melody-recommend-header h2 {
        margin: 0;
        color: #fff;
        font-size: 28px;
        line-height: 1.15;
        font-weight: 800;
        letter-spacing: -0.025em;
    }

    .melody-recommend-carousel {
        position: relative;
        width: 100%;
        overflow: visible;
    }

    .melody-recommend-list {
        display: flex;
        gap: 40px;
        width: 100%;
        overflow-x: auto;
        overflow-y: hidden;
        padding: 0 42px 8px;
        scroll-behavior: smooth;
        scroll-snap-type: x proximity;
        scrollbar-width: none;
        overscroll-behavior-x: contain;
    }

    .melody-recommend-list::-webkit-scrollbar {
        display: none;
    }

    .melody-recommend-card {
        position: relative;
        flex: 0 0 200px;
        width: 200px;
        min-width: 200px;
        padding: 0;
        border: 0;
        background: transparent;
        color: inherit;
        text-align: left;
        cursor: pointer;
        scroll-snap-align: start;
        outline: none;
    }

    .melody-recommend-cover-wrap {
        position: relative;
        width: 200px;
        height: 200px;
        overflow: hidden;
        border-radius: 7px;
        background: #18181b;
    }

    .melody-recommend-cover {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
        transition: transform .28s ease, filter .28s ease;
    }

    .melody-recommend-card:hover .melody-recommend-cover,
    .melody-recommend-card:focus-visible .melody-recommend-cover {
        transform: scale(1.045);
        filter: brightness(.72);
    }

    .melody-recommend-play {
        position: absolute;
        right: 12px;
        bottom: 12px;
        width: 42px;
        height: 42px;
        border-radius: 999px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #fff;
        color: #111;
        opacity: 0;
        transform: translateY(7px) scale(.92);
        box-shadow: 0 8px 25px rgba(0,0,0,.4);
        transition: opacity .22s ease, transform .22s ease;
    }

    .melody-recommend-card:hover .melody-recommend-play,
    .melody-recommend-card:focus-visible .melody-recommend-play {
        opacity: 1;
        transform: translateY(0) scale(1);
    }

    .melody-recommend-title {
        margin-top: 11px;
        color: #f4f4f5;
        font-size: 16px;
        line-height: 1.25;
        font-weight: 750;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .melody-recommend-artist {
        margin-top: 5px;
        color: #8f8f93;
        font-size: 14px;
        line-height: 1.2;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .melody-recommend-arrow {
        position: absolute;
        top: 100px;
        z-index: 20;
        width: 42px;
        height: 42px;
        border: 0;
        border-radius: 999px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(58,58,61,.92);
        color: #e4e4e7;
        box-shadow: 0 7px 22px rgba(0,0,0,.28);
        cursor: pointer;
        transition: transform .18s ease, background .18s ease, color .18s ease;
    }

    .melody-recommend-arrow:hover {
        background: rgba(75,75,79,.98);
        color: #fff;
        transform: scale(1.06);
    }

    .melody-recommend-arrow:active {
        transform: scale(.95);
    }

    .melody-recommend-arrow:focus-visible {
        outline: 2px solid rgba(16,185,129,.8);
        outline-offset: 3px;
    }

    .melody-recommend-arrow-left {
        left: 10px;
    }

    .melody-recommend-arrow-right {
        right: 10px;
    }

    @media (max-width: 768px) {
        .melody-recommend-header {
            margin-bottom: 16px;
        }

        .melody-recommend-header h2 {
            font-size: 23px;
        }

        .melody-recommend-list {
            gap: 18px;
            padding: 0 30px 8px;
            scroll-snap-type: x proximity;
        }

        .melody-recommend-card {
            flex-basis: 165px;
            width: 165px;
            min-width: 165px;
        }

        .melody-recommend-cover-wrap {
            width: 165px;
            height: 165px;
        }

        .melody-recommend-title {
            font-size: 14px;
        }

        .melody-recommend-artist {
            font-size: 12px;
        }

        .melody-recommend-arrow {
            width: 36px;
            height: 36px;
            top: 82px;
        }

        .melody-recommend-arrow-left {
            left: 2px;
        }

        .melody-recommend-arrow-right {
            right: 2px;
        }

        .melody-recommend-play {
            width: 36px;
            height: 36px;
            right: 9px;
            bottom: 9px;
        }
    }

    .melody-ai-avatar-label {
        transform: translateX(-50%);
        transition: opacity .2s ease;
    }

    .melody-ai-avatar-button:hover .melody-ai-avatar-label {
        transform: translateX(-50%);
    }

    @media (prefers-reduced-motion: reduce) {
        #melody-ai-panel,
        .melody-ai-avatar-label {
            transition: none !important;
        }
    }

    .melody-mobile-voice-indicator {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-height: 28px;
        padding: 5px 8px;
        border-radius: 999px;
        background: rgba(24,24,27,.85);
        border: 1px solid rgba(255,255,255,.10);
        color: #a1a1aa;
        font-size: 10px;
        font-weight: 800;
        transition: .2s ease;
    }

    .melody-mobile-voice-indicator.is-listening {
        color: #6ee7b7;
        border-color: rgba(16,185,129,.45);
        background: rgba(6,78,59,.55);
        box-shadow: 0 0 16px rgba(16,185,129,.16);
        animation: melodyVoicePulse .9s ease-in-out infinite alternate;
    }

    .melody-mobile-voice-indicator.is-error {
        color: #fca5a5;
        border-color: rgba(239,68,68,.35);
    }

    @keyframes melodyVoicePulse {
        from { transform: scale(.98); }
        to { transform: scale(1.04); }
    }

    .melody-voice-control {
        position: absolute;
        right: 6px;
        top: 6px;
        z-index: 30;
        display: flex;
        align-items: center;
        gap: 7px;
        pointer-events: auto;
    }

    .melody-voice-button {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 32px;
        padding: 7px 10px;
        border-radius: 999px;
        background: rgba(24,24,27,.9);
        border: 1px solid rgba(255,255,255,.12);
        color: #d4d4d8;
        font-size: 12px;
        font-weight: 800;
        box-shadow: 0 8px 22px rgba(0,0,0,.25);
        cursor: pointer;
        transition: transform .2s ease, border-color .2s ease, color .2s ease, background .2s ease;
    }

    .melody-voice-button:hover {
        transform: translateY(-2px);
        color: white;
        border-color: rgba(16,185,129,.5);
    }

    .melody-voice-button.is-on {
        color: #6ee7b7;
        background: rgba(6,78,59,.85);
        border-color: rgba(16,185,129,.55);
    }

    .melody-voice-status {
        max-width: 150px;
        padding: 6px 9px;
        border-radius: 999px;
        background: rgba(9,9,11,.82);
        border: 1px solid rgba(255,255,255,.08);
        color: #a1a1aa;
        font-size: 10px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        pointer-events: none;
    }

    .melody-voice-status[data-state="listening"] {
        color: #6ee7b7;
        border-color: rgba(16,185,129,.4);
    }

    .melody-voice-status[data-state="thinking"] {
        color: #facc15;
    }

    .melody-voice-status[data-state="error"] {
        color: #fca5a5;
    }

    .melody-voice-listening .melody-ai-avatar-glow {
        opacity: 1 !important;
        animation: melodyVoiceGlow .7s ease-in-out infinite alternate;
    }

    @keyframes melodyVoiceGlow {
        from { transform: scale(.95); opacity: .65; }
        to { transform: scale(1.12); opacity: 1; }
    }

    @media (max-width: 640px) {
        .melody-voice-control {
            right: 2px;
            top: 2px;
            flex-direction: column-reverse;
            align-items: flex-end;
        }

        .melody-voice-status {
            max-width: 135px;
        }
    }

    .melody-ai-avatar-button:active {
        transform: scale(.97);
    }

    .melody-ai-avatar {
        position: absolute;
        inset: 0;
        z-index: 2;
        pointer-events: none;
    }

    .melody-ai-avatar canvas {
        width: 100% !important;
        height: 100% !important;
        display: block;
    }

    .melody-ai-avatar-root {
        overflow: visible;
        display: flex;
        align-items: flex-end;
        justify-content: center;
    }

    .melody-avatar-svg {
        width: 104px;
        height: 132px;
        overflow: visible;
        display: block;
        transform-origin: 50% 88%;
        animation: melodyAvatarFloat 3.2s ease-in-out infinite;
    }

    .melody-avatar-svg .avatar-character {
        transform-origin: 110px 210px;
    }

    .melody-avatar-svg .face-eyes {
        transform-origin: 110px 112px;
    }

    .melody-avatar-svg .ear {
        transform-origin: 110px 120px;
    }

    .melody-avatar-svg .avatar-floor {
        animation: melodyAvatarGlow 2s ease-in-out infinite;
    }

    .melody-avatar-svg .eye {
        transition: opacity .2s ease;
    }

    .melody-avatar-svg .arm-l {
        transform-origin: 60px 195px;
    }

    .melody-avatar-svg .arm-r {
        transform-origin: 160px 195px;
    }

    .melody-avatar-svg .shoe-l,
    .melody-avatar-svg .shoe-r {
        transform-origin: 110px 285px;
    }

    .melody-avatar-root[data-state="thinking"] .melody-avatar-svg {
        animation-duration: 1.2s;
    }

    .melody-avatar-root[data-state="thinking"] .face-eyes {
        animation: melodyThinkingEyes .65s ease-in-out infinite alternate;
    }

    .melody-avatar-root[data-state="music"] .melody-avatar-svg {
        animation: melodyDance .42s ease-in-out infinite alternate;
    }

    .melody-avatar-root[data-state="music"] .arm-l {
        animation: melodyArmL .42s ease-in-out infinite alternate;
    }

    .melody-avatar-root[data-state="music"] .arm-r {
        animation: melodyArmR .42s ease-in-out infinite alternate;
    }

    .melody-avatar-root[data-state="sad"] .face-eyes {
        transform: translateY(4px) scaleY(.72);
    }

    @keyframes melodyAvatarFloat {
        0%, 100% { transform: translateY(0) rotate(-1deg); }
        50% { transform: translateY(-5px) rotate(1deg); }
    }

    @keyframes melodyAvatarGlow {
        0%, 100% { opacity: .10; transform: scaleX(.92); }
        50% { opacity: .24; transform: scaleX(1.05); }
    }

    @keyframes melodyThinkingEyes {
        from { transform: translateX(-7px); }
        to { transform: translateX(7px); }
    }

    @keyframes melodyDance {
        from { transform: translateY(2px) rotate(-3deg) scale(1); }
        to { transform: translateY(-5px) rotate(3deg) scale(1.015); }
    }

    @keyframes melodyArmL {
        from { transform: rotate(-4deg); }
        to { transform: rotate(16deg); }
    }

    @keyframes melodyArmR {
        from { transform: rotate(4deg); }
        to { transform: rotate(-16deg); }
    }



    .melody-ai-avatar-label {
        position: absolute;
        left: 50%;
        top: -30px;
        transform: translateX(-50%);
        z-index: 8;
        width: max-content;
        max-width: 190px;
        padding: 5px 11px;
        border: 1px solid rgba(16,185,129,.28);
        border-radius: 999px;
        background: rgba(8,13,14,.88);
        color: #d7fff3;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: .01em;
        white-space: nowrap;
        overflow: hidden;
        pointer-events: none;
        box-shadow: 0 5px 18px rgba(16,185,129,.14);
    }

    .melody-ai-avatar-label span {
        display: block;
        transform: none !important;
        animation: none !important;
    }

    .melody-ai-avatar-glow {
        position: absolute;
        width: 68px;
        height: 68px;
        border-radius: 999px;
        background: radial-gradient(circle, rgba(16,185,129,.25), rgba(16,185,129,0) 68%);
        filter: blur(2px);
        z-index: 1;
        pointer-events: none;
    }

    .melody-ai-status-dot {
        position: absolute;
        right: 4px;
        bottom: 4px;
        width: 11px;
        height: 11px;
        border-radius: 999px;
        background: #34d399;
        border: 2px solid #09090b;
        box-shadow: 0 0 14px rgba(52,211,153,.85);
        z-index: 5;
        pointer-events: none;
    }

    .melody-ai-status-dot.thinking {
        background: #fbbf24;
        box-shadow: 0 0 14px rgba(251,191,36,.85);
    }

    .melody-ai-status-dot.music {
        background: #22d3ee;
        box-shadow: 0 0 16px rgba(34,211,238,.9);
    }

    .melody-ai-status-dot.sad {
        background: #94a3b8;
        box-shadow: 0 0 10px rgba(148,163,184,.65);
    }

    @media (max-width: 640px) {
        .melody-ai-avatar-button {
            width: 92px;
            height: 116px;
            right: 0;
            bottom: 0;
        }

        .melody-avatar-svg {
            width: 92px;
            height: 116px;
        }
    }

    .ai-suggestion-chip {

        padding:
            7px
            11px;

        border-radius:
            999px;

        background:
            rgba(39,39,42,.72);

        border:
            1px solid
            rgba(255,255,255,.07);

        color:
            #a1a1aa;

        font-size:
            11px;

        line-height:
            1;

        transition:
            all
            .2s
            ease;

    }


    .ai-suggestion-chip:hover {

        background:
            rgba(16,185,129,.10);

        border-color:
            rgba(16,185,129,.28);

        color:
            #d1fae5;

        transform:
            translateY(-1px);

    }


    /*
     * AI RESULT SCROLLBAR
     */

    #ai-result::-webkit-scrollbar {

        width:
            5px;

    }


    #ai-result::-webkit-scrollbar-track {

        background:
            transparent;

    }


    #ai-result::-webkit-scrollbar-thumb {

        background:
            rgba(113,113,122,.35);

        border-radius:
            999px;

    }


    #ai-result::-webkit-scrollbar-thumb:hover {

        background:
            rgba(161,161,170,.45);

    }


    /*
     * TEXTAREA SCROLLBAR
     */

    #ai-mood-input::-webkit-scrollbar {

        width:
            4px;

    }


    #ai-mood-input::-webkit-scrollbar-thumb {

        background:
            rgba(113,113,122,.35);

        border-radius:
            999px;

    }


    /*
     * MOBILE
     */

    @media (max-width: 640px) {

        #melody-ai-panel {

            width:
                calc(100vw - 20px);

            max-width:
                calc(100vw - 20px);

            height:
                min(500px, calc(100vh - 150px));

        }

    }

</style>



            <!-- ================= PERSONALIZED RECOMMENDATIONS ================= -->
            <section id="personalized-recommendations" class="melody-recommend-section mb-12 hidden">
                <div class="melody-recommend-header">
                    <h2>Dành cho bạn</h2>
                </div>

                <div class="melody-recommend-carousel">
                    <button
                        type="button"
                        class="melody-recommend-arrow melody-recommend-arrow-left"
                        onclick="scrollPersonalizedRecommendations(-1)"
                        aria-label="Xem đề xuất trước"
                    >
                        <i class="fas fa-chevron-left"></i>
                    </button>

                    <div
                        id="personalized-recommend-list"
                        class="melody-recommend-list"
                        tabindex="0"
                        aria-label="Danh sách bài hát dành cho bạn"
                    ></div>

                    <button
                        type="button"
                        class="melody-recommend-arrow melody-recommend-arrow-right"
                        onclick="scrollPersonalizedRecommendations(1)"
                        aria-label="Xem thêm đề xuất"
                    >
                        <i class="fas fa-chevron-right"></i>
                    </button>
                </div>
            </section>

            <!-- SONG LIST -->

            <div
                id="song-list"
                class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6"
            ></div>

        </div>
    `;

    const mainContent =
        document.getElementById('main-content');

    if (!mainContent) return;

    // Widget được render bên trong main-content rồi chuyển ra body.
    // Khi loadHome() chạy lại, widget cũ có thể vẫn nằm trong body
    // và tạo thành 2 label/avatar chồng lên nhau. Xóa các bản cũ trước.
    document
        .querySelectorAll('#melody-ai-widget')
        .forEach(widget => widget.remove());

    // Chat panel được portal trực tiếp ra body; dọn panel cũ khi render lại trang.
    document.getElementById('melody-ai-panel')?.remove();

    mainContent.innerHTML = html;

    /*
     * Đưa đúng widget mới ra khỏi main-content.
     * Tránh việc các container cha làm mất fixed position
     * hoặc che widget.
     */
    const aiWidget =
        mainContent.querySelector('#melody-ai-widget');

    if (aiWidget) {
        document.body.appendChild(aiWidget);

        // Tách panel chat khỏi wrapper kéo-thả. Wrapper mascot có kích thước nhỏ,
        // panel dùng fixed theo viewport nên không bị lệch/cắt bởi widget cha.
        const aiPanel = aiWidget.querySelector('#melody-ai-panel');
        if (aiPanel) document.body.appendChild(aiPanel);

        // Khởi tạo kéo-thả + avatar 3D Melody AI
        initMelodyAIDrag();
        window.melodyAI3D?.init('melody-ai-avatar');
        window.melodyVoice?.mount?.();
    }

    updateGreeting();

    renderSongList();
    loadPersonalizedRecommendations();
}


// ====================== MELODY AI ======================

function escapeHtml(value) {

    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}


function formatAIMood(mood) {

    const raw =
        typeof mood === 'object'
            ? (
                mood?.mood ||
                mood?.label ||
                mood?.name ||
                ''
            )
            : mood;

    const value =
        String(raw || '')
            .toLowerCase()
            .trim();

    const labels = {

        sad: 'Buồn 😢',

        happy: 'Vui vẻ 😊',

        relaxed: 'Thư giãn 😌',

        romantic: 'Lãng mạn ❤️',

        energetic: 'Năng lượng 🔥',

        chill: 'Chill 🎧',

        focus: 'Tập trung 🎯',

        angry: 'Bực bội 😤',

        nostalgic: 'Hoài niệm 🌙',

        lonely: 'Cô đơn 🌧️',

        neutral: 'Thư giãn 🎵'

    };

    return labels[value]
        || (
            raw
                ? escapeHtml(raw)
                : 'Không xác định 🎵'
        );
}


/* ====================== MELODY AI DRAG ====================== */
function initMelodyAIDrag() {

    const widget =
        document.getElementById('melody-ai-widget');

    const button =
        document.getElementById('melody-ai-drag-btn');

    if (!widget || !button) return;

    // Không gắn event nhiều lần khi loadHome() chạy lại
    if (button.dataset.dragReady === '1') return;
    button.dataset.dragReady = '1';

    // Một click ngắn vừa mở/đóng chat vừa cho mascot một phản ứng nhẹ.
    // Không chạy khi người dùng thực sự kéo.
    button.addEventListener('click', () => {
        if (button.dataset.wasDragged === '1') {
            button.dataset.wasDragged = '0';
            return;
        }
        window.melodyAI3D?.interact?.();
    });

    let dragging = false;
    let moved = false;
    let suppressClick = false;

    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    button.addEventListener('pointerdown', (event) => {

        if (
            event.pointerType === 'mouse' &&
            event.button !== 0
        ) {
            return;
        }

        const rect =
            widget.getBoundingClientRect();

        // Chuyển vị trí hiện tại từ right/bottom
        // sang left/top để kéo chính xác.
        widget.style.left =
            `${rect.left}px`;

        widget.style.top =
            `${rect.top}px`;

        widget.style.right = 'auto';
        widget.style.bottom = 'auto';

        startX = event.clientX;
        startY = event.clientY;

        startLeft = rect.left;
        startTop = rect.top;

        dragging = true;
        moved = false;
        suppressClick = false;

        button.style.cursor = 'grabbing';

        try {
            button.setPointerCapture(
                event.pointerId
            );
        } catch (_) {}
    });


    button.addEventListener('pointermove', (event) => {

        if (!dragging) return;

        const dx =
            event.clientX - startX;

        const dy =
            event.clientY - startY;

        // Chỉ xem là kéo khi di chuyển > 5px
        if (
            Math.abs(dx) > 5 ||
            Math.abs(dy) > 5
        ) {
            moved = true;
            suppressClick = true;
        }

        if (!moved) return;

        event.preventDefault();

        const isMobile =
            window.innerWidth <= 768;

        const minLeft = isMobile
            ? -Math.max(120, widget.offsetWidth - 90)
            : 0;

        const maxLeft = isMobile
            ? window.innerWidth - 90
            : Math.max(0, window.innerWidth - widget.offsetWidth);

        const minTop = isMobile
            ? -Math.max(80, widget.offsetHeight - 140)
            : 0;

        const maxTop = isMobile
            ? window.innerHeight - 90
            : Math.max(0, window.innerHeight - widget.offsetHeight);

        const nextLeft =
            Math.min(
                maxLeft,
                Math.max(
                    minLeft,
                    startLeft + dx
                )
            );

        const nextTop =
            Math.min(
                maxTop,
                Math.max(
                    minTop,
                    startTop + dy
                )
            );

        widget.style.left =
            `${nextLeft}px`;

        widget.style.top =
            `${nextTop}px`;

        if (!document.getElementById('melody-ai-panel')?.classList.contains('hidden')) {
            positionMelodyAIPanel();
        }
    });


    button.addEventListener('pointerup', (event) => {

        if (!dragging) return;

        const wasMoved = moved;
        dragging = false;
        button.style.cursor = 'grab';

        try { button.releasePointerCapture(event.pointerId); } catch (_) {}

        if (!wasMoved && !suppressClick) openMelodyAI();

        if (wasMoved) {
            button.dataset.wasDragged = '1';
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 120);
        }
    });


    button.addEventListener('pointercancel', (event) => {

        dragging = false;

        button.style.cursor = 'grab';

        try {
            button.releasePointerCapture(
                event.pointerId
            );
        } catch (_) {}

        suppressClick = true;

        setTimeout(() => {
            suppressClick = false;
        }, 50);
    });


    /*
     * MOBILE TOUCH FALLBACK
     * Một số mobile WebView/browser không gửi pointermove ổn định
     * khi phần tử nằm trong fixed/pointer-events-none wrapper.
     * Dùng touch events trực tiếp để kéo mượt trên điện thoại.
     */
    let touchDragging = false;
    let touchMoved = false;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartLeft = 0;
    let touchStartTop = 0;

    button.addEventListener('touchstart', (event) => {

        if (!event.touches || event.touches.length !== 1) return;

        const touch = event.touches[0];
        const rect = widget.getBoundingClientRect();

        widget.style.left = `${rect.left}px`;
        widget.style.top = `${rect.top}px`;
        widget.style.right = 'auto';
        widget.style.bottom = 'auto';

        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
        touchStartLeft = rect.left;
        touchStartTop = rect.top;

        touchDragging = true;
        touchMoved = false;
        dragging = true;
        moved = false;
        suppressClick = false;
    }, { passive: true });

    button.addEventListener('touchmove', (event) => {

        if (!touchDragging || !event.touches || event.touches.length !== 1) {
            return;
        }

        const touch = event.touches[0];
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;

        if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
            touchMoved = true;
            moved = true;
            button.dataset.wasDragged = '1';
            suppressClick = true;
        }

        if (!touchMoved) return;

        event.preventDefault();

        // Trên mobile cho phép kéo rộng hơn nhiều.
        // Vì widget chứa cả chat panel nên nếu dùng 0..viewport-widgetWidth
        // thì khi màn hình nhỏ gần như không có khoảng để kéo.
        const isMobile = window.innerWidth <= 768;

        const minLeft = isMobile
            ? -Math.max(120, widget.offsetWidth - 90)
            : 0;

        const maxLeft = isMobile
            ? window.innerWidth - 90
            : Math.max(0, window.innerWidth - widget.offsetWidth);

        const minTop = isMobile
            ? -Math.max(80, widget.offsetHeight - 140)
            : 0;

        const maxTop = isMobile
            ? window.innerHeight - 90
            : Math.max(0, window.innerHeight - widget.offsetHeight);

        widget.style.left = `${Math.min(
            maxLeft,
            Math.max(minLeft, touchStartLeft + dx)
        )}px`;

        widget.style.top = `${Math.min(
            maxTop,
            Math.max(minTop, touchStartTop + dy)
        )}px`;

        if (!document.getElementById('melody-ai-panel')?.classList.contains('hidden')) {
            positionMelodyAIPanel();
        }
    }, { passive: false });

    button.addEventListener('touchend', () => {

        if (!touchDragging) return;

        const wasMoved = touchMoved;
        touchDragging = false;
        dragging = false;
        button.style.cursor = 'grab';

        if (!wasMoved) {
            openMelodyAI();
        } else {
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 120);
        }
    }, { passive: true });

    button.addEventListener('touchcancel', () => {

        touchDragging = false;
        dragging = false;
        moved = false;
        suppressClick = true;

        button.style.cursor = 'grab';

        setTimeout(() => {
            suppressClick = false;
        }, 120);
    }, { passive: true });


    // Click được xử lý ở pointerup/touchend để không bị mất bởi pointer capture.


    // Giữ bóng AI luôn nằm trong màn hình khi resize
    window.addEventListener('resize', () => {

        const rect =
            widget.getBoundingClientRect();

        const maxLeft =
            Math.max(
                0,
                window.innerWidth -
                widget.offsetWidth
            );

        const maxTop =
            Math.max(
                0,
                window.innerHeight -
                widget.offsetHeight
            );

        widget.style.left =
            `${Math.min(
                Math.max(0, rect.left),
                maxLeft
            )}px`;

        widget.style.top =
            `${Math.min(
                Math.max(0, rect.top),
                maxTop
            )}px`;

        widget.style.right = 'auto';
        widget.style.bottom = 'auto';

        if (!document.getElementById('melody-ai-panel')?.classList.contains('hidden')) {
            positionMelodyAIPanel();
        }
    });
}


/*
 * ======================
 * OPEN / CLOSE MELODY AI
 * ======================
 */

function positionMelodyAIPanel() {

    const widget = document.getElementById('melody-ai-widget');
    const button = document.getElementById('melody-ai-drag-btn');
    const panel = document.getElementById('melody-ai-panel');
    if (!panel) return;

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const mobile = vw <= 768;
    const edge = mobile ? 12 : 20;

    panel.style.position = 'fixed';
    panel.style.zIndex = '100100';
    panel.style.boxSizing = 'border-box';
    panel.style.margin = '0';
    panel.style.transformOrigin = mobile ? 'center bottom' : 'bottom right';

    if (mobile) {
        // Cửa sổ chat nằm trọn trong viewport, chừa player và mobile navigation.
        const reservedBottom = 64 + 132 + 12;
        const width = Math.max(0, vw - edge * 2);
        const height = Math.max(260, Math.min(460, vh - reservedBottom - 20));
        panel.style.left = edge + 'px';
        panel.style.right = 'auto';
        panel.style.top = Math.max(10, vh - reservedBottom - height) + 'px';
        panel.style.bottom = 'auto';
        panel.style.width = width + 'px';
        panel.style.maxWidth = width + 'px';
        panel.style.height = height + 'px';
        panel.style.maxHeight = height + 'px';
        return;
    }

    const rect = button?.getBoundingClientRect();
    const width = Math.min(410, vw - edge * 2);
    const height = Math.min(500, vh - edge * 2);
    let left = rect ? rect.right - width : vw - width - edge;
    let top = rect ? rect.top - height - 14 : vh - height - 120;

    left = Math.max(edge, Math.min(left, vw - width - edge));
    if (top < edge) top = Math.min(vh - height - edge, (rect?.bottom || vh - 100) + 14);
    top = Math.max(edge, Math.min(top, vh - height - edge));

    panel.style.left = left + 'px';
    panel.style.right = 'auto';
    panel.style.top = top + 'px';
    panel.style.bottom = 'auto';
    panel.style.width = width + 'px';
    panel.style.maxWidth = width + 'px';
    panel.style.height = height + 'px';
    panel.style.maxHeight = height + 'px';
}
function openMelodyAI() {

    const panel = document.getElementById('melody-ai-panel');
    const input = document.getElementById('ai-mood-input');

    if (!panel) return;

    if (!panel.classList.contains('hidden')) {
        closeMelodyAI();
        return;
    }

    panel.classList.remove('hidden');
    panel.style.display = 'flex';
    panel.style.opacity = '0';
    panel.style.transform = 'translateY(12px) scale(.97)';

    positionMelodyAIPanel();

    requestAnimationFrame(() => {
        panel.style.opacity = '1';
        panel.style.transform = 'translateY(0) scale(1)';
    });

    setTimeout(() => {
        positionMelodyAIPanel();
        input?.focus();
    }, 80);

}

function closeMelodyAI() {

    const panel = document.getElementById('melody-ai-panel');
    if (!panel) return;

    panel.style.opacity = '0';
    panel.style.transform = 'translateY(12px) scale(.97)';

    setTimeout(() => {
        if (panel.style.opacity === '0') {
            panel.classList.add('hidden');
            panel.style.display = '';
        }
    }, 230);
}

function createAIInputPlaceholder() {

    const input =
        document.getElementById('ai-mood-input');

    if (!input) return;

    input.placeholder =
        "Bạn muốn nghe gì? Nói tự nhiên cho Melody AI biết...";
}


// ====================== MELODY AI PERSONALITY ======================

function detectMelodyMood(text) {
    const value = String(text || '').toLowerCase();
    const sad = ['buồn','thất tình','cô đơn','mệt mỏi','chán','đau lòng','khóc','sầu'];
    const energetic = ['gym','tập gym','tập thể dục','chạy bộ','party','quẩy','sôi động','năng lượng','rap','edm'];
    const relaxed = ['chill','thư giãn','lofi','lofi','học bài','tập trung','nhẹ nhàng','ngủ','đêm khuya'];
    const happy = ['vui','hạnh phúc','yêu đời','hay quá','tuyệt','đỉnh','phấn khởi','chúc mừng'];
    if (sad.some(k => value.includes(k))) return 'sad';
    if (energetic.some(k => value.includes(k))) return 'energetic';
    if (relaxed.some(k => value.includes(k))) return 'relaxed';
    if (happy.some(k => value.includes(k))) return 'happy';
    return 'neutral';
}

function melodyAIResponseState(data, message) {
    const combined = [
        message, data?.mood, data?.query?.energy,
        ...(Array.isArray(data?.query?.keywords) ? data.query.keywords : [])
    ].filter(Boolean).join(' ');
    const mood = detectMelodyMood(combined);
    if (mood === 'sad') return 'sad';
    if (mood === 'energetic') return 'energetic';
    if (mood === 'relaxed') return 'relaxed';
    if (mood === 'happy') return 'happy';
    if (data?.type === 'question') return 'surprised';
    return 'happy';
}

// ====================== LOCAL PLAYER COMMANDS ======================

function normalizeMelodyLocalCommand(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[.,!?;:]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function handleMelodyLocalPlayerCommand(message) {
    const c = normalizeMelodyLocalCommand(message);

    // Các câu điều khiển player phải được xử lý LOCAL.
    // Không được gửi sang AI Playlist, nếu không AI sẽ hiểu
    // "tạm dừng bài đang phát" thành yêu cầu tạo playlist.
    if (/(^|\s)(tiep tuc|phat tiep|resume|tiep tuc nhac|phat lai)(\s|$)/.test(c)) {
        const playerState = window.getMelodyPlayerState?.() || {};

        if (!playerState.isPlaying) {
            window.togglePlay?.();
        }

        return {
            handled: true,
            message: 'Đang phát tiếp bài hiện tại.'
        };
    }

    if (/(^|\s)(tam dung|dung nhac|dung bai|dung lai|pause|stop|ngung nhac)(\s|$)/.test(c)) {
        if (typeof window.pausePlayback === 'function') {
            const changed = window.pausePlayback();

            return {
                handled: true,
                message: changed
                    ? 'Đã tạm dừng bài đang phát.'
                    : 'Nhạc hiện đang tạm dừng rồi.'
            };
        }

        if (window.getMelodyPlayerState?.().isPlaying) {
            window.togglePlay?.();

            return {
                handled: true,
                message: 'Đã tạm dừng bài đang phát.'
            };
        }

        return {
            handled: true,
            message: 'Nhạc hiện đang tạm dừng rồi.'
        };
    }

    return {
        handled: false
    };
}


// ====================== AI PLAYLIST ======================

async function createAIPlaylist() {

    const input =
        document.getElementById('ai-mood-input');

    const button =
        document.getElementById('ai-mood-btn');

    const chatArea =
        document.getElementById('ai-result');

    if (!input || !button || !chatArea) return;

    const message =
        input.value.trim();

    if (!message) {

        input.focus();

        return;
    }

    // Mỗi lượt chat có bong bóng người dùng và một vùng phản hồi AI riêng.
    // Không ghi đè toàn bộ #ai-result, nếu không lịch sử hội thoại sẽ biến mất.
    const userBubble = document.createElement('div');
    userBubble.className = 'flex justify-end w-full';
    userBubble.innerHTML = `
        <div class="max-w-[86%] rounded-2xl rounded-br-[5px] bg-emerald-500 text-[#06150b] px-4 py-2.5 text-[13px] leading-relaxed shadow-sm whitespace-pre-wrap break-words">
            ${escapeHtml(message)}
        </div>
    `;

    const result = document.createElement('div');
    result.className = 'w-full min-w-0 space-y-2';
    chatArea.appendChild(userBubble);
    chatArea.appendChild(result);
    chatArea.scrollTop = chatArea.scrollHeight;

    // Ưu tiên lệnh điều khiển player trước AI Playlist.
    // "tạm dừng bài đang phát" tuyệt đối không được tạo playlist mới.
    const localCommand =
        handleMelodyLocalPlayerCommand(message);

    if (localCommand.handled) {
        result.classList.remove('hidden');

        result.innerHTML = `
            <div class="bg-zinc-900 border border-zinc-800 rounded-2xl px-4 py-3 text-sm text-zinc-200">
                ✓ ${escapeHtml(localCommand.message)}
            </div>
        `;

        window.melodyAI3D?.setState('done');

        setTimeout(() => {
            window.melodyAI3D?.setState(
                window.isMusicPlaying ? 'music' : 'idle'
            );
        }, 1400);

        input.value = '';
        return;
    }


    /*
     * =========================================================
     * LƯU LỊCH SỬ HỘI THOẠI
     * =========================================================
     *
     * Ví dụ:
     *
     * User:
     *   "Tôi muốn nhạc nhẹ nhàng"
     *
     * AI:
     *   "Bạn thích nghệ sĩ nào?"
     *
     * User:
     *   "Vũ"
     *
     * Backend sẽ nhận được toàn bộ lịch sử.
     */

    if (!Array.isArray(window.aiConversation)) {
        window.aiConversation = [];
    }


    window.aiConversation.push({
        role: 'user',
        content: message
    });


    input.value = '';

    button.disabled = true;

    button.innerHTML =
        '<i class="fas fa-spinner fa-spin"></i>';

    // Trong lúc backend xử lý, Melody luôn ở trạng thái Thinking.
    // Biểu cảm theo nội dung chỉ xuất hiện sau khi có kết quả.
    window.melodyAI3D?.setState('thinking');


    result.classList.remove('hidden');

    result.innerHTML = `
        <div class="flex items-center gap-3 text-zinc-400 text-sm py-3">

            <i class="fas fa-wand-magic-sparkles text-emerald-400"></i>

            <span>
                Melody AI đang suy nghĩ...
            </span>

        </div>
    `;


    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/ai/playlist`,
                {
                    method: 'POST',

                    headers: {
                        'Content-Type': 'application/json',

                        'Authorization':
                            localStorage.getItem('token') || ''
                    },

                    body: JSON.stringify({

                        message,

                        conversation:
                            window.aiConversation,

                        currentQueue:
                            typeof window.getCurrentPlayQueue === 'function'
                                ? window.getCurrentPlayQueue()
                                : []

                    })
                }
            );


        const text =
            await res.text();


        let data;


        try {

            data = JSON.parse(text);

        } catch (e) {

            throw new Error(
                `Server trả về dữ liệu không hợp lệ: ${text.substring(0, 150)}`
            );

        }


        if (!res.ok || !data.success) {

            throw new Error(
                data.error ||
                data.detail ||
                'Không thể xử lý yêu cầu AI'
            );

        }


        /*
         * =========================================================
         * AI MUỐN HỎI THÊM
         * =========================================================
         */

        if (data.type === 'question') {

            const question =
                data.question ||
                'Bạn muốn playlist này theo phong cách nào?';


            /*
             * Ghi câu hỏi AI vào conversation.
             */

            window.aiConversation.push({

                role: 'assistant',

                content: question

            });


            result.innerHTML = `

                <div class="mb-4">

                    <div class="flex items-center gap-3 mb-3">

                        <div
                            class="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center"
                        >
                            <i class="fas fa-wand-magic-sparkles text-emerald-400"></i>
                        </div>


                        <div>

                            <p class="text-white font-semibold">
                                Melody AI
                            </p>

                            <p class="text-xs text-zinc-500">
                                Cần thêm một chút thông tin
                            </p>

                        </div>

                    </div>


                    <div
                        class="bg-zinc-900 border border-zinc-800 rounded-2xl px-4 py-3 text-sm text-zinc-200"
                    >
                        ${escapeHtml(question)}
                    </div>

                </div>

            `;


            input.placeholder =
                'Trả lời Melody AI...';

            window.melodyAI3D?.setState('done');
            setTimeout(() => {
                if (window.isMusicPlaying) window.melodyAI3D?.setState('music');
                else window.melodyAI3D?.setState(melodyAIResponseState(data, message));
            }, 1400);


            input.focus();


            return;
        }


        /*
         * =========================================================
         * AI ĐÃ ĐỦ THÔNG TIN → PLAYLIST
         * =========================================================
         */

        const songs =
            Array.isArray(data.songs)
                ? data.songs
                : [];


        /*
         * =========================================================
         * FRONTEND ARTIST LOCK
         * =========================================================
         *
         * Nếu backend nói request là:
         *
         * artists: ["Vũ"]
         *
         * thì frontend CHỈ được phép hiển thị:
         *
         * artist === "Vũ"
         *
         * Không cho:
         *
         * Vũ Cát Tường
         * Vũ.
         * nghệ sĩ khác
         * bài popular khác
         *
         * lọt vào playlist.
         */

        const requestedArtists =
            Array.isArray(data.query?.artists)

                ? data.query.artists
                    .map(
                        artist =>
                            String(
                                artist || ''
                            )
                            .trim()
                            .toLowerCase()
                    )
                    .filter(Boolean)

                : [];


        const filteredSongs =
            requestedArtists.length > 0

                ? songs.filter(song => {

                    const dbArtist =
                        String(
                            song?.artist || ''
                        )
                        .trim()
                        .toLowerCase();


                    return requestedArtists.includes(
                        dbArtist
                    );

                })

                : songs;


        /*
         * Nếu user yêu cầu nghệ sĩ cụ thể mà không có bài:
         * KHÔNG được lấy bài phổ biến của nghệ sĩ khác.
         */

        if (filteredSongs.length === 0) {

            result.innerHTML = `

                <div
                    class="text-zinc-400 text-sm py-3"
                >

                    😢 ${escapeHtml(
                        data.message ||
                        'Không tìm thấy bài phù hợp trong thư viện MelodyVN.'
                    )}

                </div>

            `;

            window.melodyAI3D?.setState('sad');

            /*
             * Không push playlist rỗng vào conversation.
             */

            return;
        }


        /*
         * =========================================================
         * ĐƯA SONG VÀO WINDOW.SONGS
         * =========================================================
         */
if (data.action === 'append') {

    /*
     * APPEND:
     * Thêm bài mới vào queue AI hiện tại.
     * Không xóa danh sách cũ.
     */
    if (typeof window.appendAIQueue === 'function') {

        window.appendAIQueue(filteredSongs);

    } else {

        /*
         * Nếu player.js chưa có appendAIQueue
         * thì báo lỗi rõ ràng thay vì tự ghi đè queue.
         */
        throw new Error(
            'Player chưa hỗ trợ appendAIQueue.'
        );
    }

} else {

    /*
     * REPLACE:
     * Đây là hành vi mặc định.
     * Playlist AI mới sẽ thay playlist AI cũ.
     */
    if (typeof window.setAIQueue === 'function') {

        const started = window.setAIQueue(
            filteredSongs,
            true
        );

        if (!started) {

            throw new Error(
                'Không thể khởi động AI DJ queue.'
            );
        }

    } else {

        /*
         * FALLBACK:
         * Nếu player.js chưa expose setAIQueue
         * thì vẫn đảm bảo bài hát có trong window.songs.
         */

        if (!Array.isArray(window.songs)) {
            window.songs = [];
        }

        const existingIds = new Set(
            window.songs.map(
                song => Number(song.id)
            )
        );

        filteredSongs.forEach(song => {

            if (!existingIds.has(Number(song.id))) {

                window.songs.push(song);

            }

        });

    }

}


        window.melodyAI3D?.setState(melodyAIResponseState(data, message));
        setTimeout(() => {
            window.melodyAI3D?.setState(window.isMusicPlaying ? 'music' : 'idle');
        }, 1400);

        /*
         * =========================================================
         * HIỂN THỊ MOOD
         * =========================================================
         */

        const moodText =
            formatAIMood(
                data.mood
            );


        const query =
            data.query || {};


        const descriptionParts = [];


        /*
         * ARTISTS
         */

        if (
            Array.isArray(query.artists) &&
            query.artists.length
        ) {

            descriptionParts.push(

                `🎤 ${
                    query.artists
                        .map(escapeHtml)
                        .join(', ')
                }`

            );

        } else if (query.artist) {

            descriptionParts.push(

                `🎤 ${
                    escapeHtml(
                        query.artist
                    )
                }`

            );

        }


        /*
         * KEYWORDS
         */

        if (
            Array.isArray(query.keywords) &&
            query.keywords.length
        ) {

            descriptionParts.push(

                `🔎 ${
                    query.keywords
                        .map(escapeHtml)
                        .join(', ')
                }`

            );

        }


        /*
         * ENERGY
         */

        if (query.energy) {

            const energyLabels = {

                low:
                    'Nhẹ nhàng',

                medium:
                    'Vừa phải',

                high:
                    'Năng lượng'

            };


            descriptionParts.push(

                energyLabels[query.energy] ||

                escapeHtml(
                    query.energy
                )

            );

        }


        /*
         * =========================================================
         * RENDER HEADER PLAYLIST
         * =========================================================
         */

        result.innerHTML = `

            <!-- Phản hồi hội thoại của Melody AI -->
            <div class="flex items-start gap-2.5 mb-4">
                <div class="w-8 h-8 shrink-0 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                    <i class="fas fa-wand-magic-sparkles text-xs"></i>
                </div>
                <div class="max-w-[88%] rounded-2xl rounded-tl-[5px] bg-[#202024] border border-white/[.06] px-3.5 py-3 text-[13px] leading-relaxed text-zinc-200">
                    Mình đã hiểu yêu cầu của bạn và tạo một playlist gồm <strong class="text-white">${filteredSongs.length} bài</strong>. Bạn có thể nghe ngay bên dưới hoặc nhắn tiếp để điều chỉnh gu nhạc nhé.
                </div>
            </div>

            <div class="mb-4">

                <div
                    class="flex items-center justify-between gap-3"
                >

                    <div>

                        <p
                            class="text-white font-semibold"
                        >
                            🎧 Playlist dành cho bạn
                        </p>


                        <p
                            class="text-xs text-zinc-400 mt-1"
                        >

                            ${moodText}

                            ${
                                descriptionParts.length

                                    ? ` · ${
                                        descriptionParts.join(
                                            ' · '
                                        )
                                    }`

                                    : ''
                            }

                            · ${filteredSongs.length} bài

                        </p>

                    </div>


                    <button
                        onclick="closeMelodyAI()"
                        class="text-zinc-500 hover:text-white"
                        title="Đóng"
                    >

                        <i class="fas fa-xmark"></i>

                    </button>

                </div>

            </div>


            <div
                id="ai-song-list"
                class="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-80 overflow-y-auto pr-1"
            ></div>


            <button
                onclick="resetMelodyAIConversation()"
                class="mt-3 w-full py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-xs transition"
            >

                <i class="fas fa-rotate-right mr-1"></i>

                Tạo yêu cầu mới

            </button>

        `;


        /*
         * Render bài hát
         */

       renderCustomList(
    'ai-song-list',
    filteredSongs
);

        // Phản hồi thành công có nhịp: ✓ -> biểu cảm theo nội dung.
        window.melodyAI3D?.setState('done');
        setTimeout(() => {
            if (window.isMusicPlaying) window.melodyAI3D?.setState('music');
            else window.melodyAI3D?.setState(melodyAIResponseState(data, message));
        }, 1400);

if (
    typeof window.renderMelodyAIQueue === 'function'
) {
    window.renderMelodyAIQueue();
}


        /*
         * Ghi trạng thái vào conversation.
         */

        window.aiConversation.push({

            role: 'assistant',

            content:
                `Đã tạo playlist gồm ${filteredSongs.length} bài.`

        });


    } catch (err) {

        console.error(
            'AI PLAYLIST ERROR:',
            err
        );


        window.melodyAI3D?.setState('sad');
        setTimeout(() => {
            if (window.melodyAI3D?.getState?.() === 'sad') {
                window.melodyAI3D?.setState(window.isMusicPlaying ? 'music' : 'idle');
            }
        }, 1800);

        result.innerHTML = `

            <div
                class="bg-red-500/10 border border-red-500/20 rounded-2xl p-3 text-sm text-red-300"
            >

                ❌ ${
                    escapeHtml(
                        err.message ||
                        'Có lỗi xảy ra với Melody AI.'
                    )
                }

            </div>

        `;

    } finally {

        button.disabled = false;

        button.innerHTML =
            '<i class="fas fa-paper-plane"></i>';

    }
}


window.addEventListener('resize', () => {
    const panel = document.getElementById('melody-ai-panel');
    if (panel && !panel.classList.contains('hidden')) {
        positionMelodyAIPanel();
    }
});

window.addEventListener('scroll', () => {
    const panel = document.getElementById('melody-ai-panel');
    if (panel && !panel.classList.contains('hidden')) {
        positionMelodyAIPanel();
    }
}, { passive: true });

window.createAIPlaylist = createAIPlaylist;

window.addEventListener('load', () => {
    setTimeout(() => window.melodyVoice?.mount?.(), 150);
});

// ====================== RESET AI ======================

function resetMelodyAIConversation() {

    window.aiConversation = [];
    window.melodyAI3D?.setState('idle');


    const input =
        document.getElementById(
            'ai-mood-input'
        );


    const result =
        document.getElementById(
            'ai-result'
        );


    if (input) {

        input.value = '';

        input.placeholder =
            'Bạn muốn nghe gì? Nói tự nhiên cho Melody AI biết...';

    }


    if (result) {

        result.classList.add(
            'hidden'
        );

        result.innerHTML = '';

    }


    input?.focus();
}


// ====================== SONG RENDER ======================

function renderSongList(
    songArray = window.songs,
    preservePage = false
) {

    const container =
        document.getElementById(
            'song-list'
        );


    if (!container) return;

    document.getElementById('song-list-pagination')?.remove();

    if (
        !songArray ||
        songArray.length === 0
    ) {

        container.innerHTML = `

            <div
                class="col-span-full py-20 text-center text-zinc-400"
            >
                Không tìm thấy bài hát nào.
            </div>

        `;

        return;
    }


    // Danh sách mới (tìm kiếm/lọc/thư viện) bắt đầu từ trang 1.
    // Chỉ giữ trang hiện tại khi người dùng bấm nút phân trang.
    if (!preservePage || currentSongListData !== songArray) {
        currentSongListPage = 1;
    }
    currentSongListData = songArray;
    currentSongListPage = Math.max(
        1,
        Math.min(currentSongListPage, Math.ceil(songArray.length / SONGS_PER_PAGE) || 1)
    );

    const totalPages = Math.ceil(songArray.length / SONGS_PER_PAGE);
    const startIndex = (currentSongListPage - 1) * SONGS_PER_PAGE;
    const visibleSongs = songArray.slice(startIndex, startIndex + SONGS_PER_PAGE);

    container.innerHTML = '';


    let user = null;


    try {

        user =
            JSON.parse(
                localStorage.getItem(
                    'user'
                )
            );

    } catch (e) {

        user = null;

    }


    visibleSongs.forEach(song => {

        const realIndex =
            window.songs.findIndex(
                s =>
                    Number(s.id) ===
                    Number(song.id)
            );


        const card =
            document.createElement(
                'div'
            );


        card.className =
            "song-card bg-zinc-900 rounded-2xl overflow-hidden cursor-pointer group relative";


        card.innerHTML = `

            <div
                class="relative group"
            >

                <img
                    src="${escapeHtml(song.cover)}"
                    class="w-full aspect-square object-cover transition group-hover:brightness-50"
                    onerror="this.src='https://picsum.photos/300/300'"
                >


                <div
                    class="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
                >

                    <i
                        class="fas fa-play text-white text-3xl"
                    ></i>

                </div>


                <iframe
                    id="preview-${song.id}"
                    class="absolute inset-0 w-full h-full opacity-0 pointer-events-none transition"
                    src=""
                    allow="autoplay"
                ></iframe>

            </div>


            <div class="p-4">

                <p
                    class="font-medium truncate text-white"
                >
                    ${escapeHtml(song.title)}
                </p>


                <p
                    class="text-sm text-zinc-400 truncate"
                >
                    ${escapeHtml(song.artist)}
                </p>

            </div>


            <div
                class="absolute top-3 right-3 flex flex-col gap-2 z-20"
            >

                <button
                    onclick="event.stopImmediatePropagation(); toggleLike(${song.id});"
                    class="bg-zinc-800/80 w-10 h-10 rounded-full flex items-center justify-center transition"
                >

                    <i
                        class="fas fa-heart ${
                            song.liked
                                ? 'text-red-500'
                                : 'text-white'
                        }"
                    ></i>

                </button>


                <button
                    onclick="event.stopImmediatePropagation(); addToQueue(${song.id});"
                    class="bg-emerald-500 w-10 h-10 rounded-full hidden group-hover:flex items-center justify-center transition"
                >

                    <i
                        class="fas fa-plus"
                    ></i>

                </button>


                ${
                    user?.role === 'admin'

                        ? `

                            <button
                                onclick="event.stopImmediatePropagation(); editSong(${realIndex});"
                                class="bg-yellow-500/90 w-10 h-10 rounded-full hidden group-hover:flex items-center justify-center transition"
                            >

                                <i
                                    class="fas fa-pen text-xs"
                                ></i>

                            </button>


                            <button
                                onclick="event.stopImmediatePropagation(); deleteSong(${song.id});"
                                class="bg-red-600/90 w-10 h-10 rounded-full hidden group-hover:flex items-center justify-center transition"
                            >

                                <i
                                    class="fas fa-trash-can text-xs"
                                ></i>

                            </button>

                        `

                        : ''
                }

            </div>

        `;


        card.onclick = () => {

            if (
                typeof playSong === 'function' &&
                realIndex >= 0
            ) {

                playSong(realIndex);

            }

        };


        /*
         * YouTube preview khi hover
         */

        card.onmouseenter = () => {

            if (
                !song.src ||
                (
                    !song.src.includes(
                        "youtube.com"
                    ) &&
                    !song.src.includes(
                        "youtu.be"
                    )
                )
            ) {

                return;

            }


            const videoId =
                getYoutubeId(
                    song.src
                );


            const iframe =
                document.getElementById(
                    `preview-${song.id}`
                );


            if (
                iframe &&
                videoId
            ) {

                iframe.src =
                    `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&controls=0&playsinline=1&rel=0&modestbranding=1`;


                iframe.classList.remove(
                    'opacity-0'
                );

            }

        };


        card.onmouseleave = () => {

            const iframe =
                document.getElementById(
                    `preview-${song.id}`
                );


            if (iframe) {

                iframe.src = '';

                iframe.classList.add(
                    'opacity-0'
                );

            }

        };


        container.appendChild(
            card
        );

    });

    // Thanh phân trang nằm ngoài grid để không ảnh hưởng bố cục thẻ bài hát.
    if (totalPages > 1) {
        const pagination = document.createElement('div');
        pagination.id = 'song-list-pagination';
        pagination.className = 'col-span-full flex flex-col sm:flex-row items-center justify-between gap-3 mt-8 mb-6';
        pagination.innerHTML = `
            <p class="text-sm text-zinc-400">
                Hiển thị <strong class="text-white">${startIndex + 1}–${Math.min(startIndex + visibleSongs.length, songArray.length)}</strong>
                / ${songArray.length} bài hát
            </p>
            <div class="flex items-center gap-2">
                <button type="button"
                    onclick="changeSongListPage(-1)"
                    ${currentSongListPage === 1 ? 'disabled' : ''}
                    class="px-4 py-2 rounded-xl bg-zinc-800 text-white hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed transition">
                    <i class="fas fa-chevron-left mr-1"></i> Trước
                </button>
                <span class="px-3 py-2 rounded-xl bg-emerald-500/15 text-emerald-300 text-sm font-semibold">
                    ${currentSongListPage} / ${totalPages}
                </span>
                <button type="button"
                    onclick="changeSongListPage(1)"
                    ${currentSongListPage === totalPages ? 'disabled' : ''}
                    class="px-4 py-2 rounded-xl bg-zinc-800 text-white hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed transition">
                    Sau <i class="fas fa-chevron-right ml-1"></i>
                </button>
            </div>
        `;
        container.insertAdjacentElement('afterend', pagination);
    }
}

function changeSongListPage(direction) {
    if (!Array.isArray(currentSongListData)) return;

    const totalPages = Math.ceil(currentSongListData.length / SONGS_PER_PAGE);
    const nextPage = currentSongListPage + Number(direction || 0);

    if (nextPage < 1 || nextPage > totalPages) return;

    currentSongListPage = nextPage;
    renderSongList(currentSongListData, true);

    document.getElementById('song-list')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
    });
}

window.changeSongListPage = changeSongListPage;


// ====================== DATA ACTIONS ======================

async function fetchSongs() {

    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/songs`
            );


        if (!res.ok) {

            throw new Error(
                `HTTP ${res.status}`
            );

        }


        const data =
            await res.json();


        const token =
            localStorage.getItem(
                'token'
            );


        let likedIds = [];


        if (token) {

            const libRes =
                await fetch(
                    `${API_BASE_URL}/api/library`,
                    {
                        headers: {
                            Authorization:
                                token
                        }
                    }
                );


            if (libRes.ok) {

                const library =
                    await libRes.json();


                likedIds =
                    library.map(
                        s => s.id
                    );

            }

        }


        window.songs =
            data.map(
                s => ({
                    ...s,

                    liked:
                        likedIds.includes(
                            s.id
                        )
                })
            );


        const countEl =
            document.getElementById(
                'song-count'
            );


        if (countEl) {

            countEl.innerText =
                `Playlist của bạn (${window.songs.length} bài)`;

        }


        renderSongList();

    } catch (err) {

        console.error(
            "Lỗi khi tải nhạc:",
            err
        );

    }
}


// ====================== SONG CRUD ======================

async function submitSong() {

    const title =
        document.getElementById(
            'song-title'
        ).value.trim();


    const artist =
        document.getElementById(
            'song-artist'
        ).value.trim();


    const src =
        document.getElementById(
            'song-src'
        ).value.trim();


    const category =
        document.getElementById(
            'song-category'
        ).value;

    const lyrics =
        document.getElementById(
            'song-lyrics'
        )?.value || '';


    const cover =
        document.getElementById(
            'song-cover'
        ).value.trim()
        ||
        `https://picsum.photos/seed/${Math.floor(Math.random() * 1000)}/300/300`;


    if (!title || !src) {

        return alert(
            "Thiếu Tên bài hoặc Link nhạc!"
        );

    }


    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/songs`,
                {

                    method: 'POST',

                    headers: {

                        'Content-Type':
                            'application/json',

                        Authorization:
                            localStorage.getItem(
                                'token'
                            )

                    },

                    body:
                        JSON.stringify({

                            title,

                            artist:
                                artist ||
                                "Nghệ sĩ ẩn danh",

                            src,

                            cover,

                            category,

                            lyrics,

                            type:
                                (
                                    src.includes(
                                        "youtube.com"
                                    ) ||
                                    src.includes(
                                        "youtu.be"
                                    )
                                )

                                    ? 'youtube'
                                    : 'mp3'

                        })

                }
            );


        if (res.ok) {

            await fetchSongs();

            closeAddSongModal();

            alert(
                "✅ Thành công!"
            );

        }

    } catch (err) {

        alert(
            "❌ Lỗi kết nối"
        );

    }
}


async function deleteSong(id) {

    if (
        !confirm(
            "Xóa bài hát này?"
        )
    ) return;


    try {

        await fetch(
            `${API_BASE_URL}/api/songs/${id}`,
            {

                method: 'DELETE',

                headers: {

                    Authorization:
                        localStorage.getItem(
                            'token'
                        )

                }

            }
        );


        fetchSongs();

    } catch (err) {

        console.log(
            err
        );

    }
}


async function updateSong() {

    const index =
        window.editingIndex;


    if (
        index === undefined ||
        !window.songs[index]
    ) {

        return;

    }


    const songId =
        window.songs[index].id;


    const body = {

        title:
            document.getElementById(
                'edit-song-title'
            ).value.trim(),

        artist:
            document.getElementById(
                'edit-song-artist'
            ).value.trim(),

        src:
            document.getElementById(
                'edit-song-src'
            ).value.trim(),

        cover:
            document.getElementById(
                'edit-song-cover'
            ).value.trim(),

        category:
            document.getElementById(
                'edit-song-category'
            ).value,

        lyrics:
            document.getElementById(
                'edit-song-lyrics'
            )?.value || ''

    };


    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/songs/${songId}`,
                {

                    method: 'PUT',

                    headers: {

                        'Content-Type':
                            'application/json',

                        Authorization:
                            localStorage.getItem(
                                'token'
                            )

                    },

                    body:
                        JSON.stringify(
                            body
                        )

                }
            );


        if (res.ok) {

            alert(
                "✅ Cập nhật thành công!"
            );


            closeEditSongModal();


            await fetchSongs();

        }

    } catch (err) {

        alert(
            "❌ Lỗi kết nối"
        );

    }
}


async function toggleLike(id) {
    try {
        const token = localStorage.getItem('token');

        if (!token) {
            alert('⚠️ Vui lòng đăng nhập để sử dụng thư viện yêu thích');
            return;
        }

        const song = window.songs?.find(
            s => Number(s.id) === Number(id)
        );

        const currentLiked = !!song?.liked;

        const res = await fetch(
            `${API_BASE_URL}/api/favorite/${id}`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': token
                }
            }
        );

        const data = await res.json();

        if (!res.ok) {
            if (res.status === 401) {
                // Token đã hết hạn/không còn hợp lệ: clear session để
                // không tiếp tục gửi token cũ và gây lỗi lặp lại.
                localStorage.removeItem('token');
                localStorage.removeItem('user');
                document.getElementById('login-modal')?.classList.remove('hidden');
                throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
            }

            throw new Error(
                data.error || 'Không thể cập nhật thư viện'
            );
        }

        // Cập nhật trạng thái ngay trên frontend
        if (song) {
            song.liked = !!data.liked;
        }

        alert(
            data.liked
                ? '❤️ Đã thêm vào thư viện'
                : '💔 Đã xóa khỏi thư viện'
        );

        // Đồng bộ lại dữ liệu sau khi thao tác
        await fetchSongs();

    } catch (err) {
        console.error('❌ FAVORITE ERROR:', err);
        alert(`❌ ${err.message}`);
    }
}

// ====================== NAVIGATION ======================


// ====================== LISTENING HISTORY ======================

function formatListeningHistoryTime(value) {
    if (!value) return 'Vừa nghe';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Vừa nghe';

    const now = new Date();
    const diffSeconds = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));

    if (diffSeconds < 60) return 'Vừa nghe';
    if (diffSeconds < 3600) return Math.floor(diffSeconds / 60) + ' phút trước';
    if (diffSeconds < 86400) return Math.floor(diffSeconds / 3600) + ' giờ trước';
    if (diffSeconds < 604800) return Math.floor(diffSeconds / 86400) + ' ngày trước';

    return date.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
}

function formatListeningSeconds(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const minutes = Math.floor(total / 60);
    const secs = total % 60;
    return minutes + ':' + String(secs).padStart(2, '0');
}

function playListeningHistorySong(song) {
    if (!song) return;

    if (!Array.isArray(window.songs)) {
        window.songs = [];
    }

    let index = window.songs.findIndex(
        item => Number(item?.id) === Number(song.id)
    );

    if (index < 0) {
        window.songs.push({
            id: song.id,
            title: song.title || 'Không tên',
            artist: song.artist || 'Nghệ sĩ',
            src: song.src || '',
            cover: song.cover || 'https://picsum.photos/300/300',
            type: song.type || '',
            category: song.category || '',
            liked: false
        });
        index = window.songs.length - 1;
    }

    if (typeof playSong === 'function') {
        playSong(index);
    }
}

async function deleteListeningHistoryItem(historyId) {
    if (!historyId) return;

    try {
        const res = await fetch(
            API_BASE_URL + '/api/listening-history/' + encodeURIComponent(historyId),
            {
                method: 'DELETE',
                headers: {
                    'Authorization': localStorage.getItem('token') || ''
                }
            }
        );

        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
            throw new Error(data.error || 'Không thể xóa lịch sử nghe');
        }

        await showListeningHistory();
    } catch (error) {
        console.error('❌ DELETE LISTENING HISTORY:', error);
        alert('❌ ' + (error.message || 'Không thể xóa lịch sử nghe'));
    }
}

async function clearListeningHistory() {
    if (!confirm('Xóa toàn bộ lịch sử nghe của bạn?')) return;

    try {
        const res = await fetch(
            API_BASE_URL + '/api/listening-history',
            {
                method: 'DELETE',
                headers: {
                    'Authorization': localStorage.getItem('token') || ''
                }
            }
        );

        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
            throw new Error(data.error || 'Không thể xóa lịch sử nghe');
        }

        await showListeningHistory();
    } catch (error) {
        console.error('❌ CLEAR LISTENING HISTORY:', error);
        alert('❌ ' + (error.message || 'Không thể xóa lịch sử nghe'));
    }
}

async function showListeningHistory() {
    const mainContent = document.getElementById('main-content');
    if (!mainContent) return;

    mainContent.innerHTML = `
        <div class="p-5 md:p-8 pb-40 max-w-6xl mx-auto">
            <div class="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-7">
                <div>
                    <div class="flex items-center gap-3 mb-2">
                        <div class="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center">
                            <i class="fas fa-clock-rotate-left"></i>
                        </div>
                        <div>
                            <h1 class="text-3xl md:text-4xl font-bold">Lịch sử nghe</h1>
                            <p class="text-zinc-500 text-sm">Những bài hát bạn đã bắt đầu nghe gần đây</p>
                        </div>
                    </div>
                </div>

                <button
                    type="button"
                    onclick="clearListeningHistory()"
                    class="self-start md:self-auto px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-red-500/10 border border-zinc-800 hover:border-red-500/30 text-zinc-400 hover:text-red-300 transition"
                >
                    <i class="fas fa-trash-can mr-2"></i>
                    Xóa lịch sử
                </button>
            </div>

            <div id="listening-history-stats" class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-7"></div>

            <div class="rounded-3xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
                <div class="px-4 md:px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
                    <div>
                        <h2 class="font-bold text-lg">Nghe gần đây</h2>
                        <p class="text-xs text-zinc-500 mt-1">Tối đa 50 phiên nghe gần nhất</p>
                    </div>
                    <button
                        type="button"
                        onclick="showListeningHistory()"
                        class="w-9 h-9 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white"
                        title="Làm mới"
                    >
                        <i class="fas fa-rotate-right"></i>
                    </button>
                </div>

                <div id="listening-history-list" class="divide-y divide-zinc-800/80"></div>
            </div>
        </div>
    `;

    const list = document.getElementById('listening-history-list');
    const stats = document.getElementById('listening-history-stats');

    if (list) {
        list.innerHTML = `
            <div class="py-16 text-center text-zinc-500">
                <i class="fas fa-spinner fa-spin text-xl mb-3"></i>
                <p>Đang tải lịch sử nghe...</p>
            </div>
        `;
    }

    try {
        const token = localStorage.getItem('token') || '';
        const headers = { 'Authorization': token };

        const [historyRes, statsRes] = await Promise.all([
            fetch(API_BASE_URL + '/api/listening-history?limit=50', { headers }),
            fetch(API_BASE_URL + '/api/listening-history/stats', { headers })
        ]);

        const historyData = await historyRes.json().catch(() => ({}));
        const statsData = await statsRes.json().catch(() => ({}));

        if (historyRes.status === 401 || statsRes.status === 401) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            document.getElementById('login-modal')?.classList.remove('hidden');
            return;
        }

        if (!historyRes.ok || !historyData.success) {
            throw new Error(historyData.error || 'Không thể tải lịch sử nghe');
        }

        const songs = Array.isArray(historyData.songs) ? historyData.songs : [];

        if (stats && statsData.success) {
            const summary = statsData.summary || {};
            stats.innerHTML = [
                ['fa-play', 'Lượt nghe', Number(summary.totalPlays || 0)],
                ['fa-music', 'Bài đã nghe', Number(summary.uniqueSongs || 0)],
                ['fa-clock', 'Thời gian nghe', formatListeningSeconds(summary.listenedSeconds || 0)],
                ['fa-circle-check', 'Nghe hết bài', Number(summary.completedPlays || 0)]
            ].map(([icon, label, value]) => `
                <div class="rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-4">
                    <div class="flex items-center gap-2 text-zinc-500 text-xs mb-2">
                        <i class="fas ${icon} text-emerald-400"></i>
                        <span>${label}</span>
                    </div>
                    <div class="text-xl font-bold text-white">${escapeHtml(value)}</div>
                </div>
            `).join('');
        }

        if (!list) return;

        if (!songs.length) {
            list.innerHTML = `
                <div class="py-20 text-center">
                    <div class="w-16 h-16 mx-auto rounded-full bg-zinc-900 text-zinc-600 flex items-center justify-center text-2xl mb-4">
                        <i class="fas fa-headphones"></i>
                    </div>
                    <h3 class="font-semibold text-zinc-300">Chưa có lịch sử nghe</h3>
                    <p class="text-sm text-zinc-500 mt-1">Phát một bài hát để Melody bắt đầu ghi lại.</p>
                    <button
                        type="button"
                        onclick="showDiscover()"
                        class="mt-5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold"
                    >
                        Khám phá nhạc
                    </button>
                </div>
            `;
            return;
        }

        list.innerHTML = songs.map(song => {
            const title = escapeHtml(song.title || 'Không tên');
            const artist = escapeHtml(song.artist || 'Nghệ sĩ');
            const cover = escapeHtml(song.cover || 'https://picsum.photos/300/300');
            const playedAt = formatListeningHistoryTime(song.played_at);
            const listened = formatListeningSeconds(song.listened_seconds);
            const complete = Number(song.completed) === 1;

            return `
                <div class="group flex items-center gap-3 md:gap-4 px-3 md:px-6 py-3.5 hover:bg-zinc-900/70 transition">
                    <button
                        type="button"
                        onclick='playListeningHistorySong(${JSON.stringify({
                            id: song.id,
                            title: song.title || '',
                            artist: song.artist || '',
                            src: song.src || '',
                            cover: song.cover || '',
                            type: song.type || '',
                            category: song.category || ''
                        }).replace(/'/g, '&#39;')})'
                        class="relative w-14 h-14 md:w-16 md:h-16 rounded-xl overflow-hidden shrink-0 bg-zinc-900"
                        title="Phát lại"
                    >
                        <img src="${cover}" alt="${title}" class="w-full h-full object-cover" onerror="this.src='https://picsum.photos/300/300'">
                        <span class="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                            <i class="fas fa-play text-white"></i>
                        </span>
                    </button>

                    <button
                        type="button"
                        onclick='playListeningHistorySong(${JSON.stringify({
                            id: song.id,
                            title: song.title || '',
                            artist: song.artist || '',
                            src: song.src || '',
                            cover: song.cover || '',
                            type: song.type || '',
                            category: song.category || ''
                        }).replace(/'/g, '&#39;')})'
                        class="flex-1 min-w-0 text-left"
                    >
                        <div class="font-semibold text-white truncate">${title}</div>
                        <div class="text-sm text-zinc-500 truncate mt-0.5">${artist}</div>
                        <div class="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-zinc-600">
                            <span><i class="far fa-clock mr-1"></i>${escapeHtml(playedAt)}</span>
                            <span>•</span>
                            <span>${escapeHtml(listened)} đã nghe</span>
                            ${complete ? '<span class="text-emerald-400"><i class="fas fa-circle-check mr-1"></i>Đã nghe hết</span>' : ''}
                        </div>
                    </button>

                    <button
                        type="button"
                        onclick="deleteListeningHistoryItem(${Number(song.history_id)})"
                        class="w-9 h-9 rounded-xl text-zinc-600 hover:text-red-400 hover:bg-red-500/10 shrink-0 transition"
                        title="Xóa khỏi lịch sử"
                    >
                        <i class="fas fa-trash-can"></i>
                    </button>
                </div>
            `;
        }).join('');
    } catch (error) {
        console.error('❌ LISTENING HISTORY UI:', error);
        if (list) {
            list.innerHTML = `
                <div class="py-16 px-6 text-center text-red-300">
                    <i class="fas fa-circle-exclamation text-xl mb-3"></i>
                    <p>${escapeHtml(error.message || 'Không thể tải lịch sử nghe')}</p>
                    <button
                        type="button"
                        onclick="showListeningHistory()"
                        class="mt-4 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white"
                    >
                        Thử lại
                    </button>
                </div>
            `;
        }
    }
}

async function showLibrary() {

    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/library`,
                {

                    headers: {

                        Authorization:
                            localStorage.getItem(
                                'token'
                            )

                    }

                }
            );


        const likedSongs =
            await res.json();


        document.getElementById(
            'main-content'
        ).innerHTML = `

            <div class="p-8 pb-32">

                <h1
                    class="text-4xl font-bold mb-2"
                >
                    ❤️ Thư viện yêu thích
                </h1>


                <p
                    class="text-zinc-400 mb-8"
                >
                    ${likedSongs.length} bài hát
                </p>


                <div
                    id="song-list"
                    class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6"
                ></div>

            </div>

        `;


        renderSongList(
            likedSongs
        );

    } catch (err) {

        console.log(
            err
        );

    }
}


async function showDiscover() {

    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/discover`
            );


        const data =
            await res.json();


        document.getElementById(
            'main-content'
        ).innerHTML = `

            <div
                class="p-8 space-y-12 pb-32"
            >

                <div
                    class="rounded-3xl p-10 bg-gradient-to-r from-emerald-500 to-cyan-500"
                >

                    <h1
                        class="text-5xl font-black mb-3"
                    >
                        🎵 KHÁM PHÁ
                    </h1>


                    <p
                        class="text-lg text-white/90"
                    >
                        Dành riêng cho bạn
                    </p>

                </div>


                <div>

                    <h2
                        class="text-2xl font-bold mb-6"
                    >
                        🎧 Dành cho bạn
                    </h2>


                    <div
                        id="recommended-list"
                        class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6"
                    ></div>

                </div>


                <div>

                    <h2
                        class="text-2xl font-bold mb-6"
                    >
                        🔥 Trending
                    </h2>


                    <div
                        id="trending-list"
                        class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6"
                    ></div>

                </div>

            </div>

        `;


        renderCustomList(
            'recommended-list',
            data.recommended || []
        );


        renderCustomList(
            'trending-list',
            data.trending || []
        );

    } catch (err) {

        console.log(
            err
        );

    }
}


// ====================== CUSTOM SONG LIST ======================

function renderCustomList(
    containerId,
    songs
) {

    const container =
        document.getElementById(
            containerId
        );


    if (!container) return;


    if (
        !songs ||
        songs.length === 0
    ) {

        container.innerHTML = `

            <div
                class="col-span-full text-zinc-400 py-5"
            >
                Không tìm thấy bài phù hợp.
            </div>

        `;

        return;
    }


    container.innerHTML = '';


    songs.forEach(song => {

        const realIndex =
            window.songs.findIndex(
                s =>
                    Number(s.id) ===
                    Number(song.id)
            );


        const card =
            document.createElement(
                'div'
            );


        card.className =
            "song-card bg-zinc-900 rounded-2xl overflow-hidden cursor-pointer group relative";


        card.innerHTML = `

            <div
                class="relative"
            >

                <img
                    src="${escapeHtml(song.cover)}"
                    class="w-full aspect-square object-cover"
                    onerror="this.src='https://picsum.photos/300/300'"
                >

            </div>


            <div
                class="p-4 flex justify-between items-center"
            >

                <div class="min-w-0">

                    <p
                        class="font-medium truncate"
                    >
                        ${escapeHtml(song.title)}
                    </p>


                    <p
                        class="text-sm text-zinc-400 truncate"
                    >
                        ${escapeHtml(song.artist)}
                    </p>

                </div>


                <button
                    onclick="event.stopPropagation(); addToQueue(${song.id})"
                    class="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center shrink-0"
                >

                    <i
                        class="fas fa-plus text-sm"
                    ></i>

                </button>

            </div>

        `;


        card.onclick = () => {

            if (
                typeof playSong === 'function' &&
                realIndex >= 0
            ) {

                playSong(
                    realIndex
                );

            }

        };


        container.appendChild(
            card
        );

    });
}


// ====================== AUTH ======================

async function login() {

    const username =
        document.getElementById(
            'login-username'
        ).value;


    const password =
        document.getElementById(
            'login-password'
        ).value;


    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/login`,
                {

                    method: 'POST',

                    headers: {

                        'Content-Type':
                            'application/json'

                    },

                    body:
                        JSON.stringify({

                            username,

                            password

                        })

                }
            );


        const data =
            await res.json();


        if (!data.token) {

            return alert(
                'Sai tài khoản'
            );

        }


        localStorage.setItem(
            'token',
            data.token
        );


        localStorage.setItem(
            'user',
            JSON.stringify(
                data.user
            )
        );


        location.reload();

    } catch (err) {

        console.log(
            err
        );

    }
}


// Expose explicitly for the inline onclick="login()" in index.html.
window.login = login;


async function register() {

    const username =
        document.getElementById(
            'register-username'
        ).value;


    const password =
        document.getElementById(
            'register-password'
        ).value;


    const confirmPassword =
        document.getElementById(
            'register-confirm-password'
        ).value;


    if (
        password !==
        confirmPassword
    ) {

        return alert(
            '❌ Mật khẩu không khớp'
        );

    }


    try {

        const res =
            await fetch(
                `${API_BASE_URL}/api/register`,
                {

                    method: 'POST',

                    headers: {

                        'Content-Type':
                            'application/json'

                    },

                    body:
                        JSON.stringify({

                            username,

                            password

                        })

                }
            );


        const data =
            await res.json();


        if (!data.success) {

            return alert(

                data.error ||

                'Thất bại'

            );

        }


        alert(
            '✅ Đăng ký thành công'
        );


        closeRegister();

    } catch (err) {

        console.log(
            err
        );

    }
}


function logout() {

    let userData = null;


    try {

        userData =
            JSON.parse(
                localStorage.getItem(
                    'user'
                )
            );

    } catch (e) {}


    if (
        confirm(
            `${userData?.username || 'Bạn'} muốn đăng xuất à?`
        )
    ) {

        localStorage.removeItem(
            'token'
        );


        localStorage.removeItem(
            'user'
        );


        location.reload();

    }
}


function showProfile() {

    let user = null;


    try {

        user =
            JSON.parse(
                localStorage.getItem(
                    'user'
                )
            );

    } catch (e) {}


    document.getElementById(
        'main-content'
    ).innerHTML = `

        <div
            class="p-6"
        >

            <div
                class="bg-zinc-900 rounded-3xl p-6 flex flex-col items-center text-center"
            >

                <div
                    class="w-24 h-24 rounded-full bg-emerald-500 flex items-center justify-center text-4xl font-bold mb-4"
                >

                    ${
                        user?.username
                            ?.charAt(0)
                            ?.toUpperCase() ||
                        'U'
                    }

                </div>


                <h1
                    class="text-3xl font-bold mb-2"
                >
                    ${escapeHtml(
                        user?.username ||
                        'Unknown'
                    )}
                </h1>


                <p
                    class="text-zinc-400"
                >

                    Role:

                    <span
                        class="text-emerald-400"
                    >
                        ${escapeHtml(
                            user?.role ||
                            'user'
                        )}
                    </span>

                </p>


                <button
                    onclick="logout()"
                    class="mt-6 bg-red-500 px-6 py-3 rounded-2xl font-semibold"
                >

                    <i
                        class="fas fa-right-from-bracket mr-2"
                    ></i>

                    Đăng xuất

                </button>

            </div>

        </div>

    `;
}


// ====================== ROOM BUBBLE ======================

async function checkRoomBubble() {

    const token =
        localStorage.getItem(
            "token"
        );


    const btn =
        document.getElementById(
            "room-bubble-btn"
        );


    if (!btn) return;


    if (!token) {

        btn.classList.add(
            "hidden"
        );

        return;
    }


    try {

        const res =
            await fetch(
                "http://localhost:3000/api/me",
                {

                    headers: {

                        Authorization:
                            "Bearer " +
                            token

                    }

                }
            );


        const user =
            await res.json();


        if (
            user.role === "admin"
        ) {

            btn.classList.add(
                "hidden"
            );

        } else {

            btn.classList.remove(
                "hidden"
            );

        }

    } catch (err) {

        btn.classList.add(
            "hidden"
        );

    }
}


// ====================== GLOBAL EXPORTS ======================

Object.assign(window, {

    goHome: () => {

        loadHome();

        updateGreeting();

        fetchSongs();

        checkAdmin();


        document
            .getElementById(
                'main-content'
            )
            ?.scrollTo({

                top: 0,

                behavior: 'smooth'

            });

    },


    uploadMusic: () =>
        document
            .getElementById(
                'add-song-modal'
            )
            ?.classList.replace(
                'hidden',
                'flex'
            ),


    closeAddSongModal: () =>
        document
            .getElementById(
                'add-song-modal'
            )
            ?.classList.replace(
                'flex',
                'hidden'
            ),


    editSong: (index) => {

        const s =
            window.songs[index];


        if (!s) return;


        window.editingIndex =
            index;


        [
            'edit-song-title',
            'edit-song-artist',
            'edit-song-src',
            'edit-song-cover',
            'edit-song-category',
            'edit-song-lyrics'
        ].forEach(id => {

            const el =
                document.getElementById(
                    id
                );


            if (el) {

                el.value =
                    s[
                        id.replace(
                            'edit-song-',
                            ''
                        )
                    ] || "";

            }

        });


        document
            .getElementById(
                'edit-song-modal'
            )
            ?.classList.replace(
                'hidden',
                'flex'
            );

    },


    closeEditSongModal: () =>
        document
            .getElementById(
                'edit-song-modal'
            )
            ?.classList.replace(
                'flex',
                'hidden'
            ),


    searchSongs: (kw) => {

        kw =
            kw
                .toLowerCase()
                .trim();


        renderSongList(

            kw

                ? window.songs.filter(
                    s =>

                        s.title
                            .toLowerCase()
                            .includes(
                                kw
                            ) ||

                        s.artist
                            .toLowerCase()
                            .includes(
                                kw
                            )
                )

                : window.songs

        );

    },


    filterByCategory: (cat) => {

        renderSongList(

            cat

                ? window.songs.filter(
                    s =>

                        (
                            s.category ||
                            ""
                        )
                        .toLowerCase() ===
                        cat.toLowerCase()

                )

                : window.songs

        );

    },


    focusSearch: () => {

        window.goHome();


        setTimeout(() => {

            const input =
                document.getElementById(
                    'search-input'
                );


            if (input) {

                input.focus();


                input.scrollIntoView({

                    behavior:
                        'smooth'

                });

            }

        }, 400);

    },


    setActiveMobileNav: (btn) => {

        document
            .querySelectorAll(
                '.mobile-nav-btn'
            )
            .forEach(
                b =>
                    b.classList.remove(
                        'active-mobile-nav'
                    )
            );


        btn.classList.add(
            'active-mobile-nav'
        );

    },



    showRegister: () =>
        document
            .getElementById(
                'register-modal'
            )
            .classList.replace(
                'hidden',
                'flex'
            ),


    closeRegister: () =>
        document
            .getElementById(
                'register-modal'
            )
            .classList.replace(
                'flex',
                'hidden'
            ),


    login,

    register,

    logout,

    showProfile,

    showLibrary,

    showDiscover,

    toggleLike,

    submitSong,

    updateSong,

    deleteSong,

    fetchSongs,

    checkRoomBubble,


    createAIPlaylist,

    openMelodyAI,

    closeMelodyAI,

    resetMelodyAIConversation

});
function renderMelodyAIQueue() {

    const container =
        document.getElementById('ai-song-list');

    if (
        !container ||
        typeof window.getCurrentPlayQueue !== 'function'
    ) {
        return;
    }

    const queue =
        window.getCurrentPlayQueue();

    const ids =
        Array.isArray(window.aiQueueSongIds)
            ? window.aiQueueSongIds
            : [];

    const queueSongs =
        queue.filter(song =>
            ids.includes(Number(song.id))
        );

    // AI DJ đã phát hết
    if (queueSongs.length === 0) {

        container.innerHTML = `
            <div
                class="col-span-full text-center text-zinc-500 text-sm py-5"
            >
                AI DJ đã phát hết danh sách 🎧
            </div>
        `;

        return;
    }

   container.innerHTML = queueSongs.map(song => {

    const cover =
        song.cover ||
        'https://placehold.co/300x300?text=Music';

    return `
        <div
            class="group relative bg-zinc-900/70 border border-zinc-800 rounded-xl overflow-hidden hover:border-zinc-700 transition"
        >

            <!-- Ảnh -->
            <div
                class="aspect-square overflow-hidden cursor-pointer"
                onclick="playSong(window.songs.findIndex(s => Number(s.id) === Number(${song.id})))"
            >
                <img
                    src="${escapeHtml(cover)}"
                    alt="${escapeHtml(song.title || '')}"
                    class="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                >
            </div>

            <!-- Thông tin -->
            <div class="p-2.5">

                <p
                    class="text-white text-sm font-medium truncate"
                    title="${escapeHtml(song.title || '')}"
                >
                    ${escapeHtml(song.title || 'Không có tên')}
                </p>

                <p
                    class="text-zinc-500 text-xs truncate mt-0.5"
                    title="${escapeHtml(song.artist || '')}"
                >
                    ${escapeHtml(song.artist || 'Unknown')}
                </p>

            </div>

            <!-- Nút xóa -->
            <button
                onclick="event.stopPropagation(); removeMelodyAIQueue(${Number(song.id)})"
                class="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/70 hover:bg-red-500 text-zinc-300 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
                title="Xóa khỏi AI Playlist"
            >
                <i class="fas fa-xmark text-xs"></i>
            </button>

        </div>
    `;
}).join('');
}

window.renderMelodyAIQueue =
    renderMelodyAIQueue;

    function removeMelodyAIQueue(songId) {

    const queue =
        typeof window.getCurrentPlayQueue === 'function'
            ? window.getCurrentPlayQueue()
            : [];

    const index = queue.findIndex(
        song => Number(song.id) === Number(songId)
    );

    if (index === -1) {
        return;
    }

    // Dùng hàm removeQueue() có sẵn trong player.js
    if (typeof window.removeQueue === 'function') {
        window.removeQueue(index);
    }

    // Cập nhật lại danh sách AI
    if (typeof window.renderMelodyAIQueue === 'function') {
        window.renderMelodyAIQueue();
    }
}

window.removeMelodyAIQueue =
    removeMelodyAIQueue;
