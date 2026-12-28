// js/room.js
const socket = io('https://melody-ehdi.onrender.com/');

let currentRoom = null;
let isRoomDJ = false;
let totalMessages = 0;

/* Public room chat: hidden on the normal library page, visible while in a room. */
function setRoomChatVisibility(visible) {
  const launcher = document.getElementById('chat-launcher');
  const chatBox = document.getElementById('chat-messenger-box');

  const widget = document.getElementById('chat-widget');

  if (launcher) {
    launcher.classList.toggle('hidden', !visible);
  }

  if (widget) {
    widget.classList.toggle('room-chat-position', visible);
  }

  if (!visible && chatBox) {
    chatBox.classList.add('hidden');
  }
}

function renderRoomUI() {
  if (!currentRoom) {
    setRoomChatVisibility(false);
    return;
  }

  // Entering/updating a room must always restore the chat launcher.
  setRoomChatVisibility(true);  const members = Array.isArray(currentRoom.members) ? currentRoom.members : [];

  document.getElementById('music-room')?.classList.remove('hidden');
  document.getElementById('room-code-text').textContent = currentRoom.code;

  isRoomDJ = (currentRoom.dj === socket.id);
  window.isRoomDJ = isRoomDJ; // Đẩy giá trị cập nhật ra window liên tục

  const membersBox = document.getElementById('room-members');
  if (!membersBox) return;

  membersBox.innerHTML = members.map(member => {
    const isTargetDj = (currentRoom.dj === member.id);
    const roleText = isTargetDj ? "DJ" : "Member";
    const roleBadge = isTargetDj 
      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" 
      : "bg-zinc-800 text-zinc-400 border-zinc-700/50";

    return `
      <div class="bg-zinc-900/50 border border-zinc-800/40 p-2.5 rounded-xl flex items-center justify-between group transition-all duration-200 hover:bg-zinc-850">
        <div class="flex items-center gap-2 min-w-0">
          <div class="w-7 h-7 rounded-lg bg-zinc-800 flex items-center justify-center font-medium text-xs text-zinc-300">
            ${member.username.charAt(0).toUpperCase()}
          </div>
          <div class="truncate flex flex-col">
            <span class="text-sm font-medium text-zinc-200 truncate">${member.username}</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded border ${roleBadge} w-max font-semibold mt-0.5">${roleText}</span>
          </div>
        </div>

        ${isRoomDJ && member.id !== socket.id ? `
          <div class="relative">
            <button onclick="toggleActionMenu('${member.id}')" class="text-zinc-500 hover:text-white p-1.5 rounded-lg hover:bg-zinc-800 transition">
              <i class="fas fa-ellipsis-v text-xs"></i>
            </button>
            <div id="menu-${member.id}" class="hidden absolute right-0 mt-1 w-44 bg-zinc-900 border border-zinc-800/80 rounded-xl shadow-2xl z-50 p-1 animate-fadeIn">
              <button onclick="changeUserRole('${member.id}', '${isTargetDj ? 'member' : 'dj'}')" 
                      class="w-full text-left px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 rounded-lg flex items-center gap-2 transition">
                <i class="fas fa-exchange-alt text-zinc-400"></i> Chỉ định làm ${isTargetDj ? 'Thành viên' : 'Quản phòng (DJ)'}
              </button>
              <button onclick="kickUser('${member.id}')" 
                      class="w-full text-left px-3 py-2 text-xs text-red-400 hover:bg-red-500/10 rounded-lg mt-0.5 flex items-center gap-2 transition">
                <i class="fas fa-user-slash"></i> Mời khỏi phòng
              </button>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  updateDJControls();
}

function toggleActionMenu(memberId) {
  const menu = document.getElementById(`menu-${memberId}`);
  if (menu) menu.classList.toggle("hidden");
}

function changeUserRole(targetId, newRole) {
  if (!currentRoom) return;
  socket.emit("room:change-role", {
    roomCode: currentRoom.code,
    targetId,
    newRole
  });
}

function kickUser(targetId) {
  if (!currentRoom) return;
  if (confirm("Bạn có chắc muốn kick thành viên này không?")) {
    socket.emit("room:kick", {
      roomCode: currentRoom.code,
      targetId
    });
  }
}

function openRoomModal() {
  const modal = document.getElementById('room-modal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function closeRoomModal() {
  const modal = document.getElementById('room-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

// ================= CREATE ROOM =================
function createRoom() {
  const passwordInput = document.getElementById('room-password-create');
  const password = passwordInput ? passwordInput.value : "";

  let username = "Ẩn danh";
  try {
    const localUser = localStorage.getItem('user');
    if (localUser) {
      const user = JSON.parse(localUser);
      if (user && user.username) username = user.username;
    }
  } catch (e) { console.error("Lỗi đọc localStorage:", e); }

  console.log("🚀 Đang gửi yêu cầu tạo phòng với tên:", username);
  socket.emit('room:create', { username, password });
}

// ================= JOIN ROOM =================
function joinRoom() {
  const codeInput = document.getElementById('room-code-join');
  const passwordInput = document.getElementById('room-password-join');
  
  const roomCode = codeInput ? codeInput.value.trim().toUpperCase() : "";
  const password = passwordInput ? passwordInput.value : "";

  if (!roomCode) {
    alert("Vui lòng nhập mã phòng!");
    return;
  }

  let username = "Ẩn danh";
  try {
    const localUser = localStorage.getItem('user');
    if (localUser) {
      const user = JSON.parse(localUser);
      if (user && user.username) username = user.username;
    }
  } catch (e) { console.error("Lỗi đọc localStorage:", e); }

  console.log("🚀 Đang gửi yêu cầu vào phòng:", roomCode, "với tên:", username);
  socket.emit('room:join', { roomCode, password, username });
}

function leaveRoom() {
  setRoomChatVisibility(false);
  location.reload();
}

function showToast(message, username = "System") {
  const toast = document.createElement("div");
  toast.className = "fixed top-5 right-5 z-[99999] min-w-[260px] bg-zinc-900/95 text-white px-4 py-3 rounded-2xl shadow-2xl border border-zinc-700 backdrop-blur-md animate-fadeIn";
  toast.innerHTML = `
    <div class="flex items-center gap-2">
      <div class="w-2 h-2 bg-emerald-400 rounded-full animate-pulse"></div>
      <div class="text-sm font-semibold text-emerald-400">${username}</div>
    </div>
    <div class="text-sm mt-1 text-zinc-200">${message}</div>
  `;

  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(20px)";
    toast.style.transition = "all 0.4s ease";
    setTimeout(() => toast.remove(), 400);
  }, 2500);
}

function renderRoomSongs() {
  const box = document.getElementById('room-song-list');
  if (!box || !window.songs) return;

  box.innerHTML = window.songs.map(song => `
    <div onclick="roomPlaySong(${song.id})" 
         class="flex items-center gap-3 bg-zinc-900/40 border border-zinc-900/80 p-3 rounded-xl transition-all duration-300 group ${isRoomDJ ? 'hover:bg-zinc-800/60 cursor-pointer hover:border-emerald-500/20 hover:translate-y-[-1px]' : 'opacity-60 cursor-not-allowed'}">
      <div class="relative w-12 h-12 rounded-lg overflow-hidden flex-shrink-0 shadow-md">
        <img src="${song.cover}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300">
        ${isRoomDJ ? `
          <div class="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
            <i class="fas fa-play text-white text-xs"></i>
          </div>
        ` : ''}
      </div>
      <div class="flex-1 min-w-0">
        <div class="truncate text-sm font-medium text-zinc-200 group-hover:text-emerald-400 transition-colors">${song.title}</div>
        <div class="truncate text-xs text-zinc-400 mt-0.5">${song.artist}</div>
      </div>
    </div>
  `).join('');
}

function roomPlaySong(songId) {
  if (!isRoomDJ || !currentRoom) return;

  const song = window.songs.find(s => s.id === songId);
  if (!song) return;

  window.currentSong = song; 
  currentRoom.song = song;

  const idx = window.songs.findIndex(s => s.id === songId);
  if (typeof playSong === "function") {
    playSong(idx, 0); // Kích hoạt phát nhạc cục bộ ngay lập tức cho DJ
  }

  socket.emit('player:play', {
    roomCode: currentRoom.code,
    song,
    currentTime: 0
  });
}

function updateDJControls() {
  const disabled = !isRoomDJ;
  // Sửa lỗi so sánh logic: Nếu là DJ (disabled = false) thì nút sẽ KHÔNG bị khóa
  const djElements = document.querySelectorAll('#room-play-btn, #play-btn, #progress, #speed-control, [onclick="nextSong()"], [onclick="prevSong()"]');

  djElements.forEach(el => {
    el.disabled = disabled;
    el.style.opacity = disabled ? "0.4" : "1";
    el.style.pointerEvents = disabled ? "none" : "auto";
  });
  
  const systemButtons = document.querySelectorAll('[onclick="leaveRoom()"], [onclick^="toggleActionMenu"]');
  systemButtons.forEach(el => {
    el.disabled = false;
    el.style.opacity = "1";
    el.style.pointerEvents = "auto";
  });
}


function setRoomChatVisibility(visible) {
  const launcher = document.getElementById("chat-launcher");
  const chatBox = document.getElementById("chat-messenger-box");
  const widget = document.getElementById("chat-widget");
  const aiWidget = document.getElementById("melody-ai-widget");

  if (launcher) {
    launcher.classList.toggle("hidden", !visible);
  }

  if (widget) {
    widget.classList.toggle("room-chat-position", visible);
    widget.style.setProperty("position", "fixed", "important");
    if (visible) {
      widget.style.setProperty("top", "96px", "important");
      widget.style.setProperty("right", "24px", "important");
      widget.style.setProperty("bottom", "auto", "important");
      widget.style.setProperty("z-index", "10001", "important");
    } else {
      widget.style.removeProperty("top");
      widget.style.removeProperty("right");
      widget.style.removeProperty("bottom");
      widget.style.removeProperty("z-index");
    }
  }

  if (aiWidget) {
    aiWidget.style.setProperty("display", visible ? "none" : "", "important");
  }

  if (!visible && chatBox) {
    chatBox.classList.add("hidden");
  }
}

// ================= SEND CHAT LOGIC =================
function sendChat() {
  const input = document.getElementById("chat-input");
  const message = input.value.trim();
  if (!message || !currentRoom) return;

  let username = "Ẩn danh";
  try {
    const user = JSON.parse(localStorage.getItem("user"));
    if (user && user.username) username = user.username;
  } catch (e) { console.error(e); }

  socket.emit("chat:send", {
    roomCode: currentRoom.code,
    username,
    message,
    isEmoji: false
  });
  input.value = "";
}

function sendQuickEmoji(emoji) {
  if (!currentRoom) return;

  let username = "Ẩn danh";
  try {
    const user = JSON.parse(localStorage.getItem("user"));
    if (user && user.username) username = user.username;
  } catch (e) { console.error(e); }

  socket.emit("chat:send", {
    roomCode: currentRoom.code,
    username,
    message: emoji,
    isEmoji: true
  });
}

function toggleMessengerChat() {
  const chatBox = document.getElementById("chat-messenger-box");
  const chatDot = document.getElementById("chat-dot");
  const boxMessages = document.getElementById("chat-messages");
  if (!chatBox) return;

  chatBox.classList.toggle("hidden");

  if (!chatBox.classList.contains("hidden")) {
    if (chatDot) chatDot.classList.add("hidden");
    if (boxMessages) {
      setTimeout(() => { boxMessages.scrollTop = boxMessages.scrollHeight; }, 80);
    }
  }
}

// ================= SOCKET LISTENERS =================
socket.on('room:update', (room) => {
  currentRoom = room;
  window.currentRoom = room; 
  
  renderRoomUI();
  renderRoomSongs();
  closeRoomModal();

  if (typeof updatePlayerVisibility === "function") {
    updatePlayerVisibility();
  }

  const box = document.getElementById("chat-messages");
  if (box && room.messages && room.messages.length > 0) {
    box.innerHTML = ""; 
    totalMessages = 0;   

    room.messages.forEach(data => {
      if (data.isSystem) {
        const sysDiv = document.createElement("div");
        sysDiv.className = "w-full text-center my-1 text-[11px] text-zinc-500 font-medium tracking-wide bg-zinc-900/40 py-1 px-3 rounded-lg border border-zinc-800/30 self-center max-w-[90%] truncate shadow-sm";
        sysDiv.innerHTML = data.message;
        box.appendChild(sysDiv);
        return;
      }

      totalMessages++;
      const isMe = data.senderId === socket.id;
      const mainDiv = document.createElement("div");
      mainDiv.className = `flex flex-col max-w-[75%] ${isMe ? 'self-end items-end' : 'self-start items-start'} mb-1.5 animate-fadeIn`;
      let roleBadge = data.role === 'dj' ? `<span class="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] px-1 rounded font-bold ml-1">DJ</span>` : '';

      if (data.isEmoji) {
        mainDiv.innerHTML = `
          ${!isMe ? `<span class="text-[10px] text-zinc-500 mb-0.5 ml-1">${data.username} ${roleBadge}</span>` : ''}
          <div class="text-3xl my-1 animate-bounce">${data.message}</div>
        `;
      } else {
        const bubbleBg = isMe ? 'bg-emerald-600 text-white rounded-2xl rounded-tr-sm' : 'bg-zinc-800 text-zinc-200 rounded-2xl rounded-tl-sm';
        mainDiv.innerHTML = `
          ${!isMe ? `<span class="text-[10px] text-zinc-500 mb-0.5 ml-1">${data.username} ${roleBadge}</span>` : ''}
          <div class="${bubbleBg} px-3 py-2 text-sm shadow-md break-all leading-relaxed">
            ${data.message}
          </div>
        `;
      }
      box.appendChild(mainDiv);
    });

    const countEl = document.getElementById("chat-count");
    if (countEl) countEl.textContent = `${totalMessages} tin nhắn`;
    box.scrollTop = box.scrollHeight;
  }
});

socket.on('room:created', (room) => {
  console.log("✅ Đã tạo phòng thành công từ Server:", room);
  currentRoom = room;
  window.currentRoom = room;
  isRoomDJ = true;
  window.isRoomDJ = true;
  
  closeRoomModal();
  renderRoomUI();
  renderRoomSongs();
  updateDJControls();
  
  if (typeof updatePlayerVisibility === "function") {
    updatePlayerVisibility(); 
  }
});

socket.on("room:kicked-notice", (msg) => {
  alert(msg);
  location.reload(); 
});

socket.on('room:error', (msg) => {
  alert(msg);
});

socket.on("user-joined", (data) => {
  showToast(data.message, data.username || "System");
});

socket.on("chat:receive", (data) => {
  const chatBox = document.getElementById("chat-messenger-box");
  if (chatBox && chatBox.classList.contains("hidden") && !data.isSystem) {
    document.getElementById("chat-dot")?.classList.remove("hidden");
  }

  const box = document.getElementById("chat-messages");
  if (!box) return;

  if (data.isSystem) {
    const sysDiv = document.createElement("div");
    sysDiv.className = "w-full text-center my-2 text-[11px] text-zinc-500 font-medium tracking-wide bg-zinc-900/40 py-1 px-3 rounded-lg border border-zinc-800/30 self-center max-w-[90%] truncate shadow-sm";
    sysDiv.innerHTML = data.message;
    box.appendChild(sysDiv);
    box.scrollTop = box.scrollHeight;
    return;
  }

  totalMessages++;
  const countEl = document.getElementById("chat-count");
  if (countEl) countEl.textContent = `${totalMessages} tin nhắn`;

  const isMe = data.senderId === socket.id;
  const mainDiv = document.createElement("div");
  mainDiv.className = `flex flex-col w-full ${isMe ? 'items-end' : 'items-start'} mb-2 animate-fadeIn`;
  let roleBadge = data.role === 'dj' ? `<span class="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] px-1 rounded font-bold ml-1">DJ</span>` : '';

  if (data.isEmoji) {
    mainDiv.innerHTML = `
      ${!isMe ? `<span class="text-[11px] text-zinc-400 mb-0.5 ml-1 font-medium">${data.username} ${roleBadge}</span>` : ''}
      <div class="text-4xl my-1 select-none transform hover:scale-110 transition active:scale-95 duration-150">${data.message}</div>
    `;
  } else {
    const bubbleClass = isMe ? 'bg-emerald-600 text-white rounded-2xl rounded-tr-none ml-12' : 'bg-zinc-800 text-zinc-100 rounded-2xl rounded-tl-none mr-12';
    mainDiv.innerHTML = `
      ${!isMe ? `<span class="text-[11px] text-zinc-400 mb-1 ml-1 font-medium">${data.username} ${roleBadge}</span>` : ''}
      <div class="${bubbleClass} px-3.5 py-2 text-sm shadow-md break-all max-w-[75%] leading-relaxed tracking-wide">
        ${data.message}
      </div>
    `;
  }

  box.appendChild(mainDiv);
  box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
});

// ================= ĐỒNG BỘ TIN HỆ THỐNG PHÁT / DỪNG NHẠC MỚI =================
socket.on('player:syncPlay', (data) => {
  if (!data || !data.song || !window.songs) return;

  if (currentRoom) {
    currentRoom.song = data.song;
    currentRoom.isPlaying = true;
    currentRoom.currentTime = Number(data.currentTime) || 0;
  }
  window.currentSong = data.song;

  // DJ đã tự phát tại máy mình; member mới là bên cần căn theo clock của server.
  if (isRoomDJ) return;

  const idx = window.songs.findIndex(s => String(s.id) === String(data.song.id));
  if (idx === -1 || typeof playSong !== "function") return;

  const receivedAt = Date.now();
  const networkDelay = data.timestamp
    ? Math.max(0, (receivedAt - Number(data.timestamp)) / 1000)
    : 0;

  // Nếu event là PLAY/RESUME thì cộng thời gian mạng đã trôi qua.
  // Với YouTube/MP3, playSong sẽ seek tới vị trí này trước khi phát.
  const targetTime = Math.max(
    0,
    (Number(data.currentTime) || 0) +
    networkDelay
  );

  const playbackRate = Number(data.playbackRate) || 1;

  playSong(idx, targetTime, true);

  // Sau khi player thật sự load xong, ép lại vị trí một lần nữa.
  // Điều này xử lý trường hợp YouTube mất vài trăm ms mới READY.
  setTimeout(() => {
    try {
      if (typeof setPlaybackSpeed === "function") {
        setPlaybackSpeed(playbackRate, false);
      }

      const extra = Math.max(
        0,
        (Date.now() - receivedAt) / 1000
      );
      const syncTime = targetTime + extra * playbackRate;

      const src = String(data.song.src || "").toLowerCase();
      const isYoutube = src.includes("youtube.com") || src.includes("youtu.be");

      if (isYoutube && youtubePlayer?.seekTo) {
        youtubePlayer.seekTo(syncTime, true);
        youtubePlayer.playVideo?.();
      } else if (audio) {
        audio.currentTime = syncTime;
        audio.play?.().catch(() => {});
      }
    } catch (_) {}
  }, 350);
});


// ================= SYNC NHẠC LIÊN TỤC =================
// DJ gửi mốc thời gian thực tế mỗi ~700ms. Member dùng mốc này để
// tự bù buffer/network drift, thay vì chỉ sync một lần lúc Play.
socket.on('player:heartbeat', (data) => {
  if (!data || isRoomDJ || !window.songs) return;

  const songId = String(data.song?.id ?? '');
  const idx = window.songs.findIndex(s => String(s.id) === songId);
  if (idx < 0) return;

  const receivedAt = Date.now();
  const networkDelay = data.timestamp
    ? Math.max(0, (receivedAt - Number(data.timestamp)) / 1000)
    : 0;
  const target = Math.max(0, Number(data.currentTime) || 0) + networkDelay;
  const src = String(data.song?.src || '').toLowerCase();
  const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');

  try {
    let current = 0;
    if (isYoutube && youtubePlayer?.getCurrentTime) {
      current = Number(youtubePlayer.getCurrentTime()) || 0;
    } else if (!isYoutube && audio && Number.isFinite(audio.currentTime)) {
      current = Number(audio.currentTime) || 0;
    }

    // Chỉ seek khi lệch đáng kể, tránh giật nhạc liên tục.
    if (Math.abs(current - target) > 0.30) {
      if (isYoutube && youtubePlayer?.seekTo) {
        youtubePlayer.seekTo(target, true);
        if (data.isPlaying) youtubePlayer.playVideo?.();
      } else if (audio) {
        audio.currentTime = target;
        if (data.isPlaying) audio.play?.().catch(() => {});
      }
    }
  } catch (_) {}
});

socket.on('player:syncPause', (data) => {
  if (isRoomDJ) return;

  const time = Math.max(0, Number(data?.currentTime) || 0);

  try { youtubePlayer?.pauseVideo?.(); } catch (_) {}
  try {
    if (audio) {
      audio.pause();
      if (Number.isFinite(audio.duration)) {
        audio.currentTime = Math.min(time, audio.duration);
      } else {
        audio.currentTime = time;
      }
    }
  } catch (_) {}

  // YouTube phải seek trực tiếp. Trước đây code chỉ pauseVideo(),
  // nên lúc DJ bấm play lại member có thể bị load lại bài từ đầu.
  try { youtubePlayer?.seekTo?.(time, true); } catch (_) {}

  if (currentRoom) {
    currentRoom.isPlaying = false;
    currentRoom.currentTime = time;
  }

  if (typeof window.setMelodyPlaybackState === 'function') {
    window.setMelodyPlaybackState(false);
  } else {
    window.isPlaying = false;
    window.isMusicPlaying = false;
    const playBtn = document.getElementById('play-btn');
    if (playBtn) playBtn.innerHTML = '<i class="fas fa-play"></i>';
    document.getElementById('now-cover')?.classList.add('paused');
  }
});
// ================= UTILS & KEY EVENTS =================
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const input = document.getElementById("chat-input");
    if (document.activeElement === input) {
      sendChat();
    }
  }
});


// DJ heartbeat: lấy currentTime từ player thật, không lấy audio ẩn.
clearInterval(window.__roomDJHeartbeat);
window.__roomDJHeartbeat = setInterval(() => {
  if (!currentRoom || !isRoomDJ || !window.isPlaying) return;

  const song = window.songs?.[window.currentSongIndex];
  if (!song) return;

  const src = String(song.src || '').toLowerCase();
  const isYoutube = src.includes('youtube.com') || src.includes('youtu.be');
  let currentTime = 0;

  try {
    if (isYoutube && youtubePlayer?.getCurrentTime) {
      currentTime = Number(youtubePlayer.getCurrentTime()) || 0;
    } else if (!isYoutube && audio && Number.isFinite(audio.currentTime)) {
      currentTime = Number(audio.currentTime) || 0;
    }
  } catch (_) {}

  socket.emit('player:heartbeat', {
    roomCode: currentRoom.code,
    song,
    currentTime,
    isPlaying: true,
    playbackRate: parseFloat(document.getElementById('speed-control')?.value) || 1,
    timestamp: Date.now()
  });
}, 700);

Object.assign(window, {
  toggleActionMenu, changeUserRole, kickUser,
  openRoomModal, closeRoomModal, createRoom, joinRoom, leaveRoom,
  roomPlaySong, toggleMessengerChat, sendQuickEmoji, sendChat
});