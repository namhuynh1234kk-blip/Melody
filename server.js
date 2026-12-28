// ================= IMPORT =================
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const mysql = require('mysql2');
const path = require('path');
const jwt = require('jsonwebtoken');
const http = require('http');
const { Server } = require('socket.io');
const OpenAI = require('openai');

// Transcript engine: lấy timestamp từ đúng video YouTube trong src.
// Fallback này dùng InnerTube + transcript endpoint và có retry.
let youtubeTranscriptFetch = null;
try {
  const ytTranscript = require('youtube-transcript-plus');
  youtubeTranscriptFetch = ytTranscript.fetchTranscript || ytTranscript.default?.fetchTranscript || null;
} catch (error) {
  console.warn('⚠️ Không nạp được youtube-transcript-plus:', error.message);
}

const app = express();
const server = http.createServer(app);

// ================= SOCKET =================
const io = new Server(server, {
  cors: { origin: '*' }
});

// ================= CONFIG =================
const SECRET_KEY = process.env.SECRET_KEY || "secret123";

// ================= GEMINI AI =================
const ai = new OpenAI({
  baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  apiKey: process.env.GEMINI_API_KEY,
  timeout: 7000,
  maxRetries: 0
});
// ================= MIDDLEWARE =================
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '16mb' }));
app.use(express.static(path.join(__dirname)));

// ================= MYSQL =================
const db = mysql.createConnection({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  // TLS remains enabled. Temporary compatibility for providers using
  // a self-signed certificate without exposing their CA certificate.
  // Prefer DB_SSL_CA + rejectUnauthorized:true when the provider supplies its CA.
  ssl: process.env.DB_SSL_CA
    ? {
        ca: process.env.DB_SSL_CA.replace(/\\n/g, '\n'),
        rejectUnauthorized: true
      }
    : {
        rejectUnauthorized: false
      }
});

db.connect(err => {
  if (err) {
    console.log('❌ MYSQL ERROR', err);
    return;
  }

  console.log('✅ MYSQL CONNECTED');
});

db.query(
  `
    SELECT COUNT(*) AS count
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'songs'
      AND column_name = 'category'
  `,
  (err, rows) => {
    if (err) {
      console.warn('⚠️ Không kiểm tra được cột category:', err.message);
      return;
    }

    if (!rows?.[0]?.count) {
      db.query(
        `ALTER TABLE songs ADD COLUMN category VARCHAR(50) NOT NULL DEFAULT 'V-Pop' AFTER type`,
        alterErr => {
          if (alterErr) {
            console.error('❌ Không thể thêm cột category vào songs:', alterErr.message);
          } else {
            console.log('✅ Đã thêm cột category vào songs');
          }
        }
      );
    } else {
      console.log('✅ Cột category đã tồn tại trong songs');
    }
  }
);

 
// ================= LYRICS MIGRATION =================
// Lưu lời bài hát dạng TEXT. Hỗ trợ lyrics thường và lyrics có timestamp [mm:ss].
db.query(
  `
    SELECT COUNT(*) AS count
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'songs'
      AND column_name = 'lyrics'
  `,
  (err, rows) => {
    if (err) {
      console.warn('⚠️ Không kiểm tra được cột lyrics:', err.message);
      return;
    }

    if (!rows?.[0]?.count) {
      db.query(
        `ALTER TABLE songs ADD COLUMN lyrics LONGTEXT NULL AFTER category`,
        alterErr => {
          if (alterErr) {
            console.error('❌ Không thể thêm cột lyrics vào songs:', alterErr.message);
          } else {
            console.log('✅ Đã thêm cột lyrics vào songs');
          }
        }
      );
    } else {
      console.log('✅ Cột lyrics đã tồn tại trong songs');
    }
  }
);


// ================= LISTENING HISTORY MIGRATION =================
// Lưu từng lần user bắt đầu nghe bài hát để Recommendation Engine học gu cá nhân.
db.query(
  `
    SELECT COUNT(*) AS count
    FROM information_schema.tables
    WHERE table_schema = DATABASE()
      AND table_name = 'listening_history'
  `,
  (err, rows) => {
    if (err) {
      console.warn('⚠️ Không kiểm tra được bảng listening_history:', err.message);
      return;
    }

    if (!rows?.[0]?.count) {
      db.query(
        `
          CREATE TABLE listening_history (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            user_id BIGINT NOT NULL,
            song_id BIGINT NOT NULL,
            played_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            listened_seconds INT UNSIGNED NOT NULL DEFAULT 0,
            completed TINYINT(1) NOT NULL DEFAULT 0,
            source VARCHAR(30) NOT NULL DEFAULT 'player',
            PRIMARY KEY (id),
            INDEX idx_history_user_time (user_id, played_at),
            INDEX idx_history_user_song (user_id, song_id),
            INDEX idx_history_song (song_id)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        createErr => {
          if (createErr) {
            console.error('❌ Không thể tạo listening_history:', createErr.message);
          } else {
            console.log('✅ Đã tạo bảng listening_history');
          }
        }
      );
    } else {
      console.log('✅ Bảng listening_history đã tồn tại');
    }
  }
);

// ================= ROOMS MEMORY =================
const rooms = {};

// ================= SOCKET LOGIC =================
io.on("connection", (socket) => {

  console.log("User connected:", socket.id);

  // ============================================================
  // CREATE ROOM
  // ============================================================
  socket.on("room:create", ({ username, password }) => {

    const code = Math.random()
      .toString(36)
      .substring(2, 6)
      .toUpperCase();

    rooms[code] = {
      code,
      password: password || "",
      dj: socket.id,

      members: [
        {
          id: socket.id,
          username
        }
      ],

      song: null,
      isPlaying: false,
      currentTime: 0,
      messages: []
    };

    socket.join(code);

    socket.emit("room:created", rooms[code]);
  });


  // ============================================================
  // CHAT
  // ============================================================
  socket.on(
    "chat:send",
    ({ roomCode, username, message, isEmoji = false }) => {

      const room = rooms[roomCode];

      if (!room) return;

      const isDj = room.dj === socket.id;

      const msgData = {
        username,
        message,
        time: Date.now(),
        senderId: socket.id,
        isEmoji,
        role: isDj ? 'dj' : 'member'
      };

      if (!room.messages) {
        room.messages = [];
      }

      room.messages.push(msgData);

      io.to(roomCode).emit(
        "chat:receive",
        msgData
      );
    }
  );


  // ============================================================
  // JOIN ROOM
  // ============================================================
  socket.on("room:join", (data) => {

    if (!data) return;

    const roomCode = data.roomCode
      ? data.roomCode.trim().toUpperCase()
      : null;

    const username = data.username || "Ẩn danh";

    const room = rooms[roomCode];

    if (!room) {
      socket.emit(
        "room:error",
        "Room không tồn tại"
      );

      return;
    }

    if (
      room.password &&
      data.password !== room.password
    ) {

      socket.emit(
        "room:error",
        "Sai mật khẩu phòng!"
      );

      return;
    }

    socket.join(roomCode);

    if (!room.messages) {
      room.messages = [];
    }

    const isExist = room.members.some(
      m => m.id === socket.id
    );

    if (!isExist) {

      room.members.push({
        id: socket.id,
        username
      });
    }

    io.to(roomCode).emit(
      "room:update",
      room
    );

    const joinMsg = {
      isSystem: true,
      message:
        `🎵 ${username} đã tham gia phòng nghe nhạc.`
    };

    room.messages.push(joinMsg);

    io.to(roomCode).emit(
      "chat:receive",
      joinMsg
    );
  });


  // ============================================================
  // MUSIC SYNC - PLAY
  // ============================================================
  socket.on(
    "player:play",
    ({ roomCode, song, currentTime, playbackRate, isResume, sentAt }) => {

      const room = rooms[roomCode];

      if (!room) return;

      const now = Date.now();
      room.song = song;
      room.isPlaying = true;
      room.currentTime = Number(currentTime) || 0;
      room.playbackRate = Number(playbackRate) || 1;
      room.playStartedAt = now;
      room.playEventId = now;

      io.to(roomCode).emit(
        "player:syncPlay",
        {
          song,
          currentTime: room.currentTime,
          playbackRate: room.playbackRate,
          isResume: !!isResume,
          timestamp: now,
          playEventId: room.playEventId
        }
      );

      const playMsg = {
        isSystem: true,
        message:
          `▶️ DJ đang phát bài hát: ${song.title} - ${song.artist}`
      };

      if (!room.messages) {
        room.messages = [];
      }

      room.messages.push(playMsg);

      io.to(roomCode).emit(
        "chat:receive",
        playMsg
      );
    }
  );


  // ============================================================
  // MUSIC SYNC - CONTINUOUS HEARTBEAT
  // ============================================================
  socket.on("player:heartbeat", ({ roomCode, song, currentTime, isPlaying, playbackRate, timestamp }) => {
    const room = rooms[roomCode];
    if (!room) return;

    room.song = song || room.song;
    room.currentTime = Number(currentTime) || 0;
    room.isPlaying = !!isPlaying;
    room.playbackRate = Number(playbackRate) || 1;
    room.lastHeartbeatAt = Date.now();

    socket.to(roomCode).emit("player:heartbeat", {
      song: room.song,
      currentTime: room.currentTime,
      isPlaying: room.isPlaying,
      playbackRate: room.playbackRate,
      timestamp: Number(timestamp) || Date.now()
    });
  });


  // ============================================================
  // MUSIC SYNC - PAUSE
  // ============================================================
  socket.on(
    "player:pause",
    ({ roomCode, currentTime, playbackRate }) => {

      const room = rooms[roomCode];

      if (!room) return;

      const now = Date.now();
      room.isPlaying = false;
      room.currentTime = Number(currentTime) || 0;
      room.playbackRate = Number(playbackRate) || room.playbackRate || 1;
      room.playStartedAt = null;

      io.to(roomCode).emit(
        "player:syncPause",
        {
          currentTime: room.currentTime,
          playbackRate: room.playbackRate,
          timestamp: now
        }
      );

      const pauseMsg = {
        isSystem: true,
        message:
          `⏸️ DJ đã tạm dừng bài nhạc.`
      };

      if (!room.messages) {
        room.messages = [];
      }

      room.messages.push(pauseMsg);

      io.to(roomCode).emit(
        "chat:receive",
        pauseMsg
      );
    }
  );


  // ============================================================
  // ĐỔI QUYỀN DJ
  // ============================================================
  socket.on(
    "room:change-role",
    ({ roomCode, targetId, newRole }) => {

      const room = rooms[roomCode];

      if (!room) return;

      if (room.dj !== socket.id) {

        return socket.emit(
          "room:error",
          "Bạn không có quyền quản lý!"
        );
      }

      if (newRole === 'dj') {

        room.dj = targetId;

      } else if (
        newRole === 'member' &&
        room.dj === targetId
      ) {

        room.dj =
          room.members.find(
            m => m.id !== targetId
          )?.id || targetId;
      }

      io.to(roomCode).emit(
        "room:update",
        room
      );
    }
  );


  // ============================================================
  // KICK THÀNH VIÊN
  // ============================================================
  socket.on(
    "room:kick",
    ({ roomCode, targetId }) => {

      const room = rooms[roomCode];

      if (!room) return;

      if (room.dj !== socket.id) {

        return socket.emit(
          "room:error",
          "Bạn không có quyền kick người khác!"
        );
      }

      const kickedMember =
        room.members.find(
          m => m.id === targetId
        );

      if (kickedMember) {

        io.to(targetId).emit(
          "room:kicked-notice",
          "Bạn đã bị DJ kick khỏi phòng!"
        );

        const kickMsg = {
          isSystem: true,
          message:
            `❌ ${kickedMember.username} đã bị mời ra khỏi phòng.`
        };

        if (!room.messages) {
          room.messages = [];
        }

        room.messages.push(kickMsg);

        io.to(roomCode).emit(
          "chat:receive",
          kickMsg
        );
      }

      room.members =
        room.members.filter(
          m => m.id !== targetId
        );

      if (room.dj === targetId) {

        room.dj =
          room.members[0]?.id || null;
      }

      const targetSocket =
        io.sockets.sockets.get(targetId);

      if (targetSocket) {
        targetSocket.leave(roomCode);
      }

      io.to(roomCode).emit(
        "room:update",
        room
      );
    }
  );


  // ============================================================
  // DISCONNECT
  // ============================================================
  socket.on("disconnect", () => {

    for (const code in rooms) {

      const room = rooms[code];

      const leavingMember =
        room.members.find(
          m => m.id === socket.id
        );

      if (!leavingMember) continue;

      room.members =
        room.members.filter(
          m => m.id !== socket.id
        );

      // Phòng không còn ai
      if (room.members.length === 0) {

        delete rooms[code];

        console.log(
          `🧹 Đã giải phóng bộ nhớ phòng trống: ${code}`
        );

        continue;
      }

      const leaveMsg = {
        isSystem: true,
        message:
          `🚪 ${leavingMember.username} đã rời phòng.`
      };

      if (!room.messages) {
        room.messages = [];
      }

      room.messages.push(leaveMsg);

      io.to(code).emit(
        "chat:receive",
        leaveMsg
      );

      // Nếu DJ rời phòng
      if (room.dj === socket.id) {

        room.dj =
          room.members[0]?.id || null;
      }

      io.to(code).emit(
        "room:update",
        room
      );
    }
  });

});

// ============================================================
// REST API
// ============================================================

app.get('/', (req, res) => {

  res.sendFile(
    path.join(__dirname, 'index.html')
  );
});


// ============================================================
// AUTH MIDDLEWARE
// ============================================================

function auth(req, res, next) {

  let token = req.headers.authorization;

  if (!token) {

    return res.status(401).json({
      error: 'Chưa đăng nhập'
    });
  }

  // Normalize Authorization so old "Bearer Bearer <JWT>" state is also accepted.
  token = String(token).trim();
  while (/^Bearer\s+/i.test(token)) {
    token = token.replace(/^Bearer\s+/i, '').trim();
  }

  try {

    req.user = jwt.verify(
      token,
      SECRET_KEY
    );

    next();

  } catch (err) {

    return res.status(401).json({
      error: 'Token không hợp lệ'
    });
  }
}


// ============================================================
// GLOBAL SEASON THEME SETTINGS
// ============================================================
db.query(`
  CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(100) NOT NULL PRIMARY KEY,
    setting_value VARCHAR(100) NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`, (err) => {
  if (err) {
    console.error('❌ Không thể tạo app_settings:', err.message);
    return;
  }
  db.query(
    "INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES ('season_theme', 'basic')",
    insertErr => {
      if (insertErr) console.error('❌ Không thể khởi tạo season_theme:', insertErr.message);
      else console.log('✅ Seasonal theme settings ready');
    }
  );
});

const allowedSeasonThemes = ['basic', 'spring', 'summer', 'autumn', 'winter'];

app.get('/api/settings/season', (req, res) => {
  db.query(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'season_theme' LIMIT 1",
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Không thể tải giao diện theo mùa' });
      res.json({ success: true, season: rows?.[0]?.setting_value || 'basic' });
    }
  );
});

app.put('/api/settings/season', auth, (req, res) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Chỉ admin mới được đổi giao diện theo mùa' });
  }

  const season = String(req.body?.season || '').trim().toLowerCase();
  if (!allowedSeasonThemes.includes(season)) {
    return res.status(400).json({ error: 'Mùa không hợp lệ' });
  }

  db.query(
    "INSERT INTO app_settings (setting_key, setting_value) VALUES ('season_theme', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",
    [season],
    err => {
      if (err) return res.status(500).json({ error: 'Không thể lưu giao diện theo mùa' });
      res.json({ success: true, season });
    }
  );
});

// ============================================================
// API ME
// ============================================================

app.get("/api/me", (req, res) => {

  res.json({
    ok: true
  });
});





/* ============================================================
 * LOCAL MUSIC INTENT ENGINE
 * ============================================================ */
function normalizeMusicText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:()[\]{}"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// So khớp nghệ sĩ theo ranh giới từ, tránh "Vũ" khớp nhầm bên trong "vui".
function containsMusicPhrase(text, phrase) {
  const normalizedText = normalizeMusicText(text);
  const normalizedPhrase = normalizeMusicText(phrase);
  if (!normalizedText || !normalizedPhrase) return false;
  return (' ' + normalizedText + ' ').includes(' ' + normalizedPhrase + ' ');
}

function clampMusicLimit(value, fallback = 10) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(Math.floor(n), 20));
}

async function parseLocalMusicIntent(message, normalizedMessage) {
  const text = normalizedMessage || normalizeMusicText(message);

  const moodRules = [
    ['sad', /\b(buon|that tinh|dau long|chia tay|khoc|tam trang buon)\b/],
    ['happy', /\b(vui|vui ve|yeu doi|hanh phuc|happy)\b/],
    ['chill', /\b(chill|thu gian|nhe nhang|em diu|relax|mua|dem)\b/],
    ['lonely', /\b(co don|mot minh|lonely|trong vang)\b/],
    ['nostalgic', /\b(hoai niem|ngay xua|ky uc|ky niem|nostalgic)\b/],
    ['romantic', /\b(lang man|tinh yeu|yeu duong|romantic|love)\b/],
    ['energetic', /\b(quay|soi dong|nang luong|party|bung xoa)\b/]
  ];

  let mood = '';
  for (const [name, rule] of moodRules) {
    if (rule.test(text)) { mood = name; break; }
  }

  const categoryRules = [
    ['Rap', /\b(rap|hiphop|hip hop)\b/],
    ['EDM', /\b(edm|electronic)\b/],
    ['Ballad', /\b(ballad)\b/],
    ['Lo-fi', /\b(lofi|lo fi|lo-fi)\b/],
    ['Remix', /\b(remix)\b/],
    ['V-Pop', /\b(vpop|v pop|v-pop|nhac viet|nhac viet nam)\b/]
  ];

  let category = '';
  for (const [name, rule] of categoryRules) {
    if (rule.test(text)) { category = name; break; }
  }

  const energy =
    /\b(gym|tap gym|chay bo|chay|party|quay|soi dong|bung xoa)\b/.test(text)
      ? 'high'
      : /\b(hoc|ngu|nghi ngoi|thu gian|relax)\b/.test(text)
        ? 'low'
        : '';

  let action = 'replace';
  if (/\b(xoa het|xoa toan bo|clear playlist|clear het|xoa playlist)\b/.test(text)) {
    action = 'clear';
  } else if (/\b(bo bai|xoa bai|remove bai|bo mon|xoa mon)\b/.test(text)) {
    action = 'remove';
  } else if (/\b(them|them nua|them bai|them vai bai|them tiep|them tiep nua|bo sung|them vao danh sach|cho them)\b/.test(text)) {
    action = 'append';
  }

  const numberMap = {
    mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5,
    sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10
  };

  const numericMatch = text.match(/\b(\d+)\s*(bai|bai hat)\b/);
  const wordMatch = text.match(/\b(mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(bai|bai hat)\b/);
  const limit = clampMusicLimit(
    numericMatch ? Number(numericMatch[1]) : wordMatch ? numberMap[wordMatch[1]] : 10
  );

  let artists = [];
  try {
    const [rows] = await db.promise().query(
      'SELECT DISTINCT artist FROM songs WHERE artist IS NOT NULL AND TRIM(artist) <> ""'
    );
    const candidates = rows
      .map(row => String(row.artist || '').trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);

    artists = candidates
      .filter(artist => {
        const normalizedArtist = normalizeMusicText(artist);
        return normalizedArtist && containsMusicPhrase(text, normalizedArtist);
      })
      .slice(0, 5);
  } catch (error) {
    console.warn('⚠️ Local artist intent failed:', error.message);
  }

  let keywords = [];
  const titleMatch = String(message || '').match(
    /(?:bai(?: hat)?|bài(?: hát)?)\s+(.+?)(?:\s+(?:cua|của)\s+.+)?$/i
  );
  if (titleMatch?.[1]) {
    const possibleTitle = titleMatch[1].trim();
    if (possibleTitle.length >= 2 && !/^(buon|vui|chill|rap|edm|ballad|remix|lo-fi|lofi|nhac)$/i.test(possibleTitle)) {
      keywords = [possibleTitle];
    }
  }

  const hasExplicitCount = Boolean(numericMatch || wordMatch);
  const confident =
    action !== 'replace' ||
    Boolean(mood || category || energy || artists.length || keywords.length || hasExplicitCount);

  return {
    confident,
    intent: {
      type: 'playlist',
      action,
      artists,
      keywords,
      mood,
      energy: energy || (mood === 'energetic' ? 'high' : ''),
      category,
      limit
    }
  };
}

// ============================================================
// AI PLAYLIST - DYNAMIC
// ============================================================

app.post('/api/ai/playlist', async (req, res) => {

  try {

    const {
      message,
      conversation,
      currentQueue
    } = req.body;


    // ==========================================================
    // VALIDATE MESSAGE
    // ==========================================================

    if (!message || !String(message).trim()) {

      return res.status(400).json({
        error: 'Vui lòng nhập yêu cầu'
      });

    }


    const currentUserMessage =
      String(message).trim();


    // ==========================================================
    // CURRENT QUEUE
    // ==========================================================

    const queue =
      Array.isArray(currentQueue)
        ? currentQueue
            .filter(
              song =>
                song &&
                song.id != null
            )
            .map(song => ({
              id: Number(song.id),
              title: String(song.title || ''),
              artist: String(song.artist || '')
            }))
            .filter(
              song =>
                Number.isFinite(song.id)
            )
            .slice(0, 50)
        : [];


    const existingSongIds =
      queue
        .map(song => Number(song.id))
        .filter(
          id =>
            Number.isFinite(id)
        );


    console.log(
      '🤖 AI PLAYLIST REQUEST:',
      currentUserMessage
    );

    console.log(
      '🎵 CURRENT QUEUE:',
      existingSongIds
    );


    // ==========================================================
    // NORMALIZE USER MESSAGE
    // ==========================================================

    const normalizedUserMessage =
      currentUserMessage
        .toLowerCase()
        .normalize('NFD')
        .replace(
          /[\u0300-\u036f]/g,
          ''
        )
        .replace(
          /[.,!?;:()[\]{}"']/g,
          ' '
        )
        .replace(
          /\s+/g,
          ' '
        )
        .trim();


    // ==========================================================
    // SERVER ACTION DETECTION
    // ==========================================================

    let forcedAction = 'replace';


    const clearMatch =
      /\b(xoa het|xoa toan bo|clear playlist|clear het|xoa playlist)\b/
        .test(normalizedUserMessage);


    const removeMatch =
      /\b(bo bai|xoa bai|remove bai|bo mon|xoa mon)\b/
        .test(normalizedUserMessage);


    const appendMatch =
      /\b(them|them nua|them bai|them vai bai|them nua bai|them tiep|them tiep nua|bo sung|them vao danh sach|cho them)\b/
        .test(normalizedUserMessage);


    if (clearMatch) {

      forcedAction = 'clear';

    }
    else if (removeMatch) {

      forcedAction = 'remove';

    }
    else if (appendMatch) {

      forcedAction = 'append';

    }


    console.log(
      '🎛️ SERVER ACTION:',
      {
        message:
          currentUserMessage,
        forcedAction
      }
    );


    // ==========================================================
    // CONVERSATION
    // ==========================================================

    const history =
      Array.isArray(conversation)
        ? conversation
            .filter(
              item =>
                item &&
                (
                  item.role === 'user' ||
                  item.role === 'assistant'
                ) &&
                typeof item.content === 'string' &&
                item.content.trim()
            )
            .slice(-12)
            .map(item => ({
              role: item.role,
              content:
                item.content.trim()
            }))
        : [];


    // ==========================================================
    // ENSURE CURRENT MESSAGE EXISTS
    // ==========================================================

    const lastMessage =
      history[
        history.length - 1
      ];


    if (
      !lastMessage ||
      lastMessage.role !== 'user' ||
      lastMessage.content !== currentUserMessage
    ) {

      history.push({
        role: 'user',
        content:
          currentUserMessage
      });

    }


    // ==========================================================
    // FAST PATH - thao tác không cần AI
    // ==========================================================
    // Lệnh xóa playlist đã rõ nghĩa, không cần gọi Gemini.
    if (clearMatch) {
      console.log('⚡ FAST AI PATH: clear playlist');
      return res.json({
        success: true,
        type: 'playlist',
        action: 'clear',
        query: {
          original: currentUserMessage,
          action: 'clear',
          artists: [],
          keywords: [],
          mood: '',
          energy: '',
          limit: 0
        },
        mood: { mood: '', energy: '' },
        songs: [],
        fallback: false,
        fastPath: true
      });
    }

    // “thêm N bài” đơn giản không kèm bộ lọc vẫn đi thẳng database.
    const simpleAppend = appendMatch &&
      !/\b(buon|vui|chill|thu gian|romantic|co don|hoai niem|quay|soi dong|gym|hoc|ngu|chay bo)\b/.test(normalizedUserMessage) &&
      !/\b(cua|nhac|bai)\s+\S+/.test(normalizedUserMessage.replace(/\b(them|them nua|them bai|them vai bai|them tiep|them tiep nua|bo sung|them vao danh sach|cho them)\b/, '').trim());

    if (simpleAppend) {
      const numericMatch = normalizedUserMessage.match(/\b(\d+)\s*(bai|bai hat)\b/);
      const wordMatch = normalizedUserMessage.match(/\b(mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(bai|bai hat)\b/);
      const numbers = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
      const fastLimit = Math.max(1, Math.min(numericMatch ? Number(numericMatch[1]) : (wordMatch ? numbers[wordMatch[1]] : 10), 10));
      const excludeIds = existingSongIds.slice(0, 100);
      const placeholders = excludeIds.map(() => '?').join(', ');
      const sql = 'SELECT id, title, artist, src, cover, type, created_at, liked, play_count FROM songs ' +
        (excludeIds.length ? 'WHERE id NOT IN (' + placeholders + ') ' : '') +
        'ORDER BY play_count DESC, id DESC LIMIT ?';
      const [fastSongs] = await db.promise().query(sql, [...excludeIds, fastLimit]);
      console.log('⚡ FAST AI PATH: append', fastSongs.length, 'songs');
      return res.json({
        success: true, type: 'playlist', action: 'append',
        query: { original: currentUserMessage, action: 'append', artists: [], keywords: [], mood: '', energy: '', limit: fastLimit },
        mood: { mood: '', energy: '' }, songs: fastSongs, fallback: false, fastPath: true
      });
    }

    // ==========================================================
    // LOCAL AI INTENT FIRST
    // ==========================================================
    const localIntent = await parseLocalMusicIntent(
      currentUserMessage,
      normalizedUserMessage
    );

    let completion;
    let aiData = null;
    let lastAIError = null;

    if (localIntent.confident) {
      aiData = localIntent.intent;
      console.log('⚡ LOCAL AI INTENT:', aiData);
    }

    // ==========================================================
    // GEMINI FALLBACK
    // ==========================================================

    const aiRequest = {
      model: 'gemini-3.5-flash-lite',
      temperature: 0.1,
      max_tokens: 320,
      messages: [

          {

            role: 'system',

            content: `

Bạn là Melody AI của MelodyVN.

NHIỆM VỤ:

Hiểu yêu cầu nghe nhạc bằng ngôn ngữ tự nhiên.

Bạn KHÔNG trực tiếp tìm bài hát.

Bạn chỉ trả về JSON để backend sử dụng
truy vấn database.

============================================================
DATABASE
============================================================

Bảng songs có:

id
title
artist
src
cover
type
category
created_at
liked
play_count

KHÔNG CÓ:

category
genre
mood
language

Do đó:

- artist dùng để lọc nghệ sĩ.
- title dùng để lọc tên bài.
- mood chỉ là thông tin mô tả.
- energy chỉ là thông tin mô tả.
- Không đưa mood vào keywords.
- Không đưa activity vào keywords.
- Không bịa artist.
- Không bịa title.

============================================================
ARTIST LOCK
============================================================

Nếu user nói tên nghệ sĩ,
phải đưa nghệ sĩ đó vào artists.

Ví dụ:

"nhạc Vũ"

=> artists: ["Vũ"]

KHÔNG:

keywords: ["Vũ"]

KHÔNG tự thêm nghệ sĩ khác.

Nếu user nói:

"nhạc Sơn Tùng và Vũ"

=> artists:

["Sơn Tùng", "Vũ"]

Chỉ hai nghệ sĩ đó.

============================================================
EXACT ARTIST
============================================================

Nếu user yêu cầu một nghệ sĩ cụ thể,
backend sẽ exact-match artist.

Ví dụ:

"nhạc Vũ"

chỉ được hiểu là nghệ sĩ:

"Vũ"

Không được đổi thành:

"Vũ Cát Tường"

Không được thêm nghệ sĩ tương tự.

============================================================
CATEGORY / THỂ LOẠI
============================================================

Các category hợp lệ:
V-Pop, Remix, Lo-fi, Ballad, Rap, EDM

Nếu user nói rõ thể loại:
"nhạc Rap" => category: "Rap"
"rap Việt" => category: "Rap"
"nhạc ballad" => category: "Ballad"
"nhạc EDM" => category: "EDM"

Không đưa category vào keywords.

============================================================
MOOD
============================================================

Chỉ trả mood khi user thực sự nói.

Ví dụ:

"nhạc buồn"

=> mood: "sad"

"nhạc Vũ buồn"

=> artists: ["Vũ"]
=> mood: "sad"

"nhạc Vũ chill"

=> artists: ["Vũ"]
=> mood: "chill"

"nhạc Vũ"

=> mood: ""

Không được tự suy luận:

Vũ = chill
Vũ = buồn
Vũ = romantic

============================================================
ENERGY
============================================================

Ví dụ:

"nhạc để chạy bộ"

=> energy: "high"

"nhạc để tập gym"

=> energy: "high"

"nhạc để học"

=> energy: "low"

"nhạc để ngủ"

=> energy: "low"

Nếu user không nói hoạt động hoặc năng lượng,
energy phải để rỗng.

============================================================
KEYWORDS
============================================================

keywords CHỈ dùng cho tên bài hát.

Ví dụ:

"cho tao bài Có chắc yêu là đây"

=> keywords:

["Có chắc yêu là đây"]

Không đưa:

buồn
vui
chill
gym
học
ngủ
chạy bộ

vào keywords nếu chúng chỉ là mood/activity.

============================================================
ACTION
============================================================

Có 4 action:

replace
append
remove
clear

Mặc định:

replace

Nếu user muốn thêm bài:

"thêm bài"
"thêm vài bài"
"thêm 2 bài"
"thêm nữa"
"thêm tiếp"
"thêm tiếp nữa"

=> action: "append"

Nếu user muốn xóa playlist:

"xóa hết playlist"
"xóa playlist"

=> action: "clear"

Nếu user muốn bỏ bài:

"bỏ bài"
"xóa bài"

=> action: "remove"

============================================================
LIMIT
============================================================

limit là số bài user muốn.

Ví dụ:

"nhạc Vũ"

=> limit: 10

"thêm 2 bài"

=> action: "append"
=> limit: 2

"thêm 5 bài"

=> action: "append"
=> limit: 5

"cho 3 bài"

=> limit: 3

Nếu user không nói số lượng:

=> limit: 10

============================================================
HỘI THOẠI
============================================================

Nếu user nói:

"nhạc Vũ"

sau đó:

"chill"

hiểu là:

"nhạc Vũ chill"

Nếu user nói:

"buồn"

hiểu là:

"nhạc Vũ buồn"

Nhưng:

"nhạc Vũ"

là yêu cầu mới.

Không lấy mood cũ nếu user bắt đầu
một yêu cầu mới.

============================================================
HỎI LẠI
============================================================

Nếu user nói:

"cho tao nhạc"

có thể hỏi:

"Bạn muốn nghe nhạc theo mood hoặc hoạt động nào?"

Nhưng:

"nhạc Vũ"

đã đủ.

Không hỏi mood.

============================================================
============================================================
HIỂU CÁCH NÓI TỰ NHIÊN
============================================================

"tâm trạng buồn", "đang buồn", "buồn", "thất tình", "đau lòng"
=> mood: "sad"

"tâm trạng vui", "vui", "vui vẻ", "yêu đời"
=> mood: "happy"

"chill", "thư giãn", "nhẹ nhàng", "êm dịu"
=> mood: "chill"

"cô đơn", "một mình", "lonely"
=> mood: "lonely"

"hoài niệm", "nhớ ngày xưa", "ký ức"
=> mood: "nostalgic"

"lãng mạn", "tình yêu", "yêu đương", "romantic"
=> mood: "romantic"

"quẩy", "sôi động", "năng lượng", "party", "bung xõa"
=> mood: "energetic", energy: "high"

"thêm", "thêm nữa", "thêm vào danh sách", "bổ sung"
=> action: "append"

"cho tao 3 bài", "gợi ý 3 bài", "kiếm 3 bài"
=> limit: 3

"thêm 3 bài tâm trạng buồn"
=> action: "append", limit: 3, mood: "sad"

Không biến mood/activity thành keywords tên bài.

============================================================

KHÔNG FALLBACK ARTIST
============================================================

Nếu user yêu cầu nghệ sĩ cụ thể
nhưng database không có nghệ sĩ đó:

songs phải là [].

Không lấy nghệ sĩ khác.

Ví dụ:

"nhạc ABCXYZ"

nếu không có:

songs: []

Không lấy bài phổ biến khác.

============================================================
OUTPUT
============================================================

Nếu cần hỏi:

{
  "type": "question",
  "question": "..."
}

Nếu đủ:

{
  "type": "playlist",
  "action": "replace",
  "artists": [],
  "keywords": [],
  "mood": "",
  "energy": "",
  "limit": 10
}

============================================================
VÍ DỤ
============================================================

Input:

"nhạc Vũ"

Output:

{
  "type": "playlist",
  "action": "replace",
  "artists": ["Vũ"],
  "keywords": [],
  "mood": "",
  "energy": "",
  "limit": 10
}

Input:

"nhạc Vũ buồn"

Output:

{
  "type": "playlist",
  "action": "replace",
  "artists": ["Vũ"],
  "keywords": [],
  "mood": "sad",
  "energy": "",
  "limit": 10
}

Input:

"nhạc Vũ chill"

Output:

{
  "type": "playlist",
  "action": "replace",
  "artists": ["Vũ"],
  "keywords": [],
  "mood": "chill",
  "energy": "",
  "limit": 10
}

Input:

"nhạc Sơn Tùng và Vũ"

Output:

{
  "type": "playlist",
  "action": "replace",
  "artists": ["Sơn Tùng", "Vũ"],
  "keywords": [],
  "mood": "",
  "energy": "",
  "limit": 10
}

Input:

"bài Có chắc yêu là đây"

Output:

{
  "type": "playlist",
  "action": "replace",
  "artists": [],
  "keywords": ["Có chắc yêu là đây"],
  "mood": "",
  "energy": "",
  "limit": 10
}

Input:

"thêm 2 bài"

Output:

{
  "type": "playlist",
  "action": "append",
  "artists": [],
  "keywords": [],
  "mood": "",
  "energy": "",
  "limit": 2
}

Input:

"thêm 5 bài của Vũ"

Output:

{
  "type": "playlist",
  "action": "append",
  "artists": ["Vũ"],
  "keywords": [],
  "mood": "",
  "energy": "",
  "limit": 5
}

CHỈ TRẢ JSON THUẦN TÚY.

KHÔNG MARKDOWN.

KHÔNG GIẢI THÍCH.

`

          },

          ...history

        ]

    };

    // Gọi Gemini một lần. Timeout được cấu hình ở OpenAI client,
    // không truyền AbortSignal vào request Gemini để tránh INVALID_ARGUMENT 400.
    if (!aiData) {
      try {
        completion = await ai.chat.completions.create({
        ...aiRequest,
        model: 'gemini-3.5-flash-lite'
      });
    } catch (aiError) {
      lastAIError = aiError;

      const status = aiError?.status || aiError?.response?.status || null;
      const providerMessage =
        aiError?.error?.message ||
        aiError?.response?.data?.error?.message ||
        aiError?.message ||
        'Gemini AI đang tạm thời không khả dụng';

      console.error('❌ Gemini request failed:', {
        status,
        code: aiError?.code || null,
        message: providerMessage
      });
      }
    }

    if (!completion && !aiData) {
      const status = lastAIError?.status || lastAIError?.response?.status || 503;
      const providerMessage =
        lastAIError?.error?.message ||
        lastAIError?.response?.data?.error?.message ||
        lastAIError?.message ||
        'Gemini AI đang tạm thời không khả dụng';

      // Gemini có thể trả 429 do quota/rate-limit. Melody vẫn phải hoạt động,
      // nên dùng local intent parser thay vì trả lỗi cho người dùng.
      // Parser này chỉ tạo JSON cùng schema với Gemini; phần truy vấn bài hát
      // phía dưới vẫn dùng chung, nên UX không bị gãy.
      console.warn('⚠️ Gemini unavailable, using local intent fallback:', status, providerMessage);

      if ([401, 403].includes(status)) {
        return res.status(status).json({
          error: 'Gemini API key không khả dụng',
          detail: providerMessage,
          retryable: false,
          fastFail: true
        });
      }

      const moodRules = [
        ['sad', /\b(buon|that tinh|dau long|co don|khoc|chia tay)\b/],
        ['happy', /\b(vui|vui ve|yeu doi|hanh phuc)\b/],
        ['chill', /\b(chill|thu gian|nhe nhang|em diu|mua|dem)\b/],
        ['lonely', /\b(co don|mot minh|lonely|trong vang)\b/],
        ['nostalgic', /\b(hoai niem|ngay xua|ky uc|ky niem)\b/],
        ['romantic', /\b(lang man|tinh yeu|yeu duong|romantic)\b/],
        ['energetic', /\b(quay|soi dong|nang luong|party|bung xoa)\b/]
      ];

      let localMood = '';
      for (const [mood, rule] of moodRules) {
        if (rule.test(normalizedUserMessage)) {
          localMood = mood;
          break;
        }
      }

      const activityHigh = /\b(gym|tap gym|chay bo|chay|party|quay|soi dong)\b/.test(normalizedUserMessage);
      const activityLow = /\b(hoc|ngu|nghi ngoi|thu gian)\b/.test(normalizedUserMessage);

      const numericMatch = normalizedUserMessage.match(/\b(\d+)\s*(bai|bai hat)\b/);
      const wordMatch = normalizedUserMessage.match(/\b(mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(bai|bai hat)\b/);
      const numberMap = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
      const localLimit = Math.max(
        1,
        Math.min(
          numericMatch
            ? Number(numericMatch[1])
            : (wordMatch ? numberMap[wordMatch[1]] : 10),
          10
        )
      );

      let localAction = forcedAction;
      if (localAction === 'replace' && appendMatch) localAction = 'append';
      if (localAction === 'replace' && clearMatch) localAction = 'clear';

      // Tìm artist thật trong DB để không tự bịa nghệ sĩ.
      let localArtists = [];
      try {
        const [artistRows] = await db.promise().query(
          'SELECT DISTINCT artist FROM songs WHERE artist IS NOT NULL AND artist <> ""'
        );

        const artistCandidates = artistRows
          .map(row => String(row.artist || '').trim())
          .filter(Boolean)
          .sort((a, b) => b.length - a.length);

        const normalizedForArtist = normalizedUserMessage;
        localArtists = artistCandidates
          .filter(artist => {
            const normalizedArtist = artist
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^a-z0-9\s]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            return normalizedArtist && containsMusicPhrase(normalizedForArtist, normalizedArtist);
          })
          .slice(0, 5);
      } catch (artistError) {
        console.warn('⚠️ Local artist detection failed:', artistError.message);
      }

      let localKeywords = [];
      const titleMatch = currentUserMessage.match(/(?:bai(?: hat)?|bài(?: hát)?)\s+(.+?)(?:\s+(?:cua|của)\s+.+)?$/i);
      if (titleMatch && titleMatch[1]) {
        const possibleTitle = titleMatch[1].trim();
        if (possibleTitle && possibleTitle.length >= 2) {
          localKeywords = [possibleTitle];
        }
      }

      let localEnergy = activityHigh ? 'high' : (activityLow ? 'low' : '');
      if (localMood === 'energetic') localEnergy = 'high';

      aiData = {
        type: 'playlist',
        action: localAction,
        artists: localArtists,
        keywords: localKeywords,
        mood: localMood,
        energy: localEnergy,
        limit: localLimit
      };

      console.log('⚡ LOCAL AI FALLBACK:', aiData);
    }

    // GET AI RESPONSE
    // ==========================================================

    // ==========================================================
    // PARSE JSON
    // ==========================================================

    if (completion) {
      const content =
        completion
          ?.choices?.[0]
          ?.message
          ?.content;

      if (!content) {
        console.warn('⚠️ Gemini returned an empty response');
        return res.status(503).json({
          error: 'AI không trả về kết quả',
          retryable: true,
          fastFail: true
        });
      }

      try {

      let cleanedContent =
        String(content).trim();


      cleanedContent =
        cleanedContent
          .replace(
            /```json/gi,
            ''
          )
          .replace(
            /```/g,
            ''
          )
          .trim();


      const jsonStart =
        cleanedContent.indexOf('{');


      const jsonEnd =
        cleanedContent.lastIndexOf('}');


      if (
        jsonStart === -1 ||
        jsonEnd === -1
      ) {

        throw new Error(
          'Không tìm thấy JSON'
        );

      }


      cleanedContent =
        cleanedContent.substring(
          jsonStart,
          jsonEnd + 1
        );


      aiData =
        JSON.parse(
          cleanedContent
        );


    }
      catch (parseError) {

        console.error(
          '❌ AI JSON ERROR:',
          content
        );

        return res.status(500).json({
          error: 'AI trả về dữ liệu không hợp lệ',
          raw: content
        });
      }
    }

    // ==========================================================
    // FINAL ACTION LOCK
    // ==========================================================

    const aiAction =
      aiData.action
        ? String(
            aiData.action
          )
            .trim()
            .toLowerCase()
        : 'replace';


    const finalAction =
      forcedAction !== 'replace'
        ? forcedAction
        : (
            [
              'replace',
              'append',
              'remove',
              'clear'
            ].includes(aiAction)
              ? aiAction
              : 'replace'
          );


    console.log(
      '🔒 FINAL ACTION:',
      finalAction
    );


    // ==========================================================
    // QUESTION
    // ==========================================================

    if (
      aiData.type === 'question'
    ) {

      const question =
        aiData.question
          ? String(
              aiData.question
            ).trim()
          : 'Bạn muốn nghe nhạc theo phong cách nào?';


      return res.json({

        success: true,

        type: 'question',

        question

      });

    }


    // ==========================================================
    // ARTISTS
    // ==========================================================

    const artists =
      Array.isArray(
        aiData.artists
      )
        ? aiData.artists
            .map(
              x =>
                String(x).trim()
            )
            .filter(Boolean)
        : [];


    // ==========================================================
    // CATEGORY
    // ==========================================================

    const allowedCategories = [
      'V-Pop',
      'Remix',
      'Lo-fi',
      'Ballad',
      'Rap',
      'EDM'
    ];

    let category = aiData.category
      ? String(aiData.category).trim()
      : '';

    const categoryByMessage = [
      ['Rap', /\b(rap|hiphop|hip hop)\b/i],
      ['EDM', /\b(edm|electronic)\b/i],
      ['Ballad', /\b(ballad)\b/i],
      ['Lo-fi', /\b(lofi|lo-fi|lo fi)\b/i],
      ['Remix', /\b(remix)\b/i],
      ['V-Pop', /\b(vpop|v-pop|nhac viet|nhạc việt)\b/i]
    ];

    for (const [name, rule] of categoryByMessage) {
      if (rule.test(currentUserMessage)) {
        category = name;
        break;
      }
    }

    if (!allowedCategories.includes(category)) {
      category = '';
    }

    // ==========================================================
    // KEYWORDS
    // ==========================================================

    const keywords =
      Array.isArray(
        aiData.keywords
      )
        ? aiData.keywords
            .map(
              x =>
                String(x).trim()
            )
            .filter(Boolean)
        : [];


    // ==========================================================
    // MOOD VALIDATION
    // ==========================================================

    let explicitMood = '';


    if (
      /\b(buon|tam trang buon|that buon|buon qua|buon hon|u buon)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'sad';

    }
    else if (
      /\b(vui|vui ve|vui tuoi|happy|phan khoi|tich cuc)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'happy';

    }
    else if (
      /\b(chill|thu gian|relax|relaxed|nhe nhang|em diu|de chiu)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'chill';

    }
    else if (
      /\b(lang man|lang mang|tinh yeu|yeu duong|romantic|love)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'romantic';

    }
    else if (
      /\b(co don|co doc|lonely|mot minh)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'lonely';

    }
    else if (
      /\b(hoai niem|hoai co|nho xua|ky niem|nostalgic)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'nostalgic';

    }
    else if (
      /\b(soi dong|nang luong|quay|bung no|energetic|sung)\b/
        .test(
          normalizedUserMessage
        )
    ) {

      explicitMood = 'energetic';

    }


    // ==========================================================
    // AI MOOD / ENERGY
    // ==========================================================

    const aiMood =
      aiData.mood
        ? String(
            aiData.mood
          )
            .trim()
            .toLowerCase()
        : '';


    const aiEnergy =
      aiData.energy
        ? String(
            aiData.energy
          )
            .trim()
            .toLowerCase()
        : '';


    // ==========================================================
    // FINAL MOOD
    // ==========================================================

    let finalMood =
      explicitMood;


    if (
      !explicitMood
    ) {

      finalMood = '';

    }


    // ==========================================================
    // FINAL ENERGY
    // ==========================================================

    let finalEnergy = '';


    const explicitHighEnergy =
      /\b(chay bo|di bo|tap gym|gym|tap the duc|the duc|soi dong|nang luong cao|high energy|nang dong|quay|party|tiec|bung no)\b/
        .test(
          normalizedUserMessage
        );


    const explicitLowEnergy =
      /\b(hoc|hoc bai|ngu|ngu ngon|thu gian|relax|relaxed|nhe nhang|em diu)\b/
        .test(
          normalizedUserMessage
        );


    if (
      explicitHighEnergy
    ) {

      finalEnergy = 'high';

    }
    else if (
      explicitLowEnergy
    ) {

      finalEnergy = 'low';

    }


    // ==========================================================
    // SAFE KEYWORDS
    // ==========================================================

    const safeKeywords =
      keywords
        .slice(0, 6)
        .filter(
          keyword =>
            keyword.length >= 2
        );


    // ==========================================================
    // LIMIT
    // ==========================================================

    let limit =
      parseInt(
        aiData.limit,
        10
      );


    if (
      !Number.isFinite(limit)
    ) {

      limit = 10;

    }


    // ==========================================================
    // GENERIC NUMBER EXTRACTION
    // ==========================================================

    if (
      finalAction === 'append'
    ) {

      const numericMatch =
        normalizedUserMessage.match(
          /\b(\d+)\s*(bai|bai hat)\b/
        );


      if (numericMatch) {

        limit =
          parseInt(
            numericMatch[1],
            10
          );

      }
      else {

        const vietnameseNumbers = {

          'mot': 1,
          'hai': 2,
          'ba': 3,
          'bon': 4,
          'tu': 4,
          'nam': 5,
          'sau': 6,
          'bay': 7,
          'tam': 8,
          'chin': 9,
          'muoi': 10

        };


        const numberWordMatch =
          normalizedUserMessage.match(
            /\b(mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(bai|bai hat)\b/
          );


        if (
          numberWordMatch
        ) {

          limit =
            vietnameseNumbers[
              numberWordMatch[1]
            ];

        }

      }

    }


    // ==========================================================
    // LIMIT MAX
    // ==========================================================

    limit =
      Math.max(
        1,
        Math.min(
          Number(limit) || 10,
          10
        )
      );


    // ==========================================================
    // DEBUG
    // ==========================================================

    console.log(
      '🧠 AI PARSED:',
      {
        action:
          finalAction,

        artists,

        category,

        keywords:
          safeKeywords,

        mood:
          finalMood,

        energy:
          finalEnergy,

        limit
      }
    );


    // ==========================================================
    // SQL CONDITIONS
    // ==========================================================

    const conditions = [];

    const params = [];

    // DB chưa có metadata mood; sẽ dùng AI đánh giá từng bài trong candidate pool.
    
    // ==========================================================
    // CATEGORY FILTER
    // ==========================================================

    if (category) {
      conditions.push('LOWER(TRIM(category)) = LOWER(TRIM(?))');
      params.push(category);
    }

    // ==========================================================
    // ARTIST FILTER
    // ==========================================================

    if (
      artists.length > 0
    ) {

      const artistConditions = [];


      for (
        const artist of artists
      ) {

        artistConditions.push(
          'LOWER(TRIM(artist)) = LOWER(TRIM(?))'
        );


        params.push(
          artist
        );

      }


      conditions.push(
        `(${artistConditions.join(' OR ')})`
      );

    }


    // ==========================================================
    // TITLE KEYWORDS
    // ==========================================================

    if (
      safeKeywords.length > 0
    ) {

      const keywordConditions = [];


      for (
        const keyword of safeKeywords
      ) {

        keywordConditions.push(
          'title LIKE ?'
        );


        params.push(
          `%${keyword}%`
        );

      }


      conditions.push(
        `(${keywordConditions.join(' OR ')})`
      );

    }


    // ==========================================================
    // APPEND - EXCLUDE CURRENT QUEUE
    // ==========================================================

    if (
      finalAction === 'append' &&
      existingSongIds.length > 0
    ) {

      const placeholders =
        existingSongIds
          .map(
            () => '?'
          )
          .join(', ');


      conditions.push(
        `id NOT IN (${placeholders})`
      );


      params.push(
        ...existingSongIds
      );

    }


    // ==========================================================
    // AI MOOD RANKING
    // ==========================================================
    // Lọc ứng viên theo ràng buộc thật (nghệ sĩ/thể loại/tên bài/queue),
    // sau đó nhờ AI đánh giá mood dựa trên bài hát cụ thể.
    let moodMatchedSongIds = null;

    if (finalMood) {
      try {
        const candidateSql = `
          SELECT id, title, artist, category, play_count
          FROM songs
          ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
          ORDER BY COALESCE(play_count, 0) DESC, id DESC
          LIMIT 100
        `;
        const [moodCandidates] = await db.promise().query(candidateSql, params);

        if (moodCandidates.length > 0) {
          const compactCandidates = moodCandidates.map(song => ({
            id: Number(song.id),
            title: String(song.title || ''),
            artist: String(song.artist || ''),
            category: String(song.category || '')
          }));

          const moodLabels = {
            happy: 'vui vẻ, tươi sáng, tích cực, giai điệu có cảm giác vui',
            sad: 'buồn, u sầu, thất tình hoặc day dứt',
            chill: 'thư giãn, nhẹ nhàng, nghe thoải mái',
            romantic: 'lãng mạn, tình yêu',
            lonely: 'cô đơn, trống trải',
            nostalgic: 'hoài niệm, gợi nhớ quá khứ',
            energetic: 'sôi động, giàu năng lượng, phù hợp vận động/party'
          };

          const ranking = await ai.chat.completions.create({
            model: 'gemini-3.5-flash-lite',
            temperature: 0.1,
            max_tokens: 300,
            messages: [
              {
                role: 'system',
                content: `Bạn là bộ phân loại và tuyển chọn nhạc cho MelodyVN.
Chọn những bài THỰC SỰ phù hợp với mood yêu cầu, không chọn chỉ vì tên bài có từ khóa giống mood hoặc vì bài phổ biến.
Dựa vào kiến thức về bài hát nếu nhận biết được; nếu chỉ có tiêu đề/nghệ sĩ và không đủ căn cứ, hãy loại bài đó.
Không được bịa bài hoặc ID. Chỉ được chọn ID có trong danh sách.
Với happy: ưu tiên nhạc vui tươi, tích cực, sáng sủa; loại bài buồn, thất tình, tâm trạng, kể cả bài có chữ "cười" hoặc "nắng" trong tên nếu sắc thái thực tế không vui.
Trả về JSON thuần: {"selected_ids":[ID,...]} theo thứ tự phù hợp nhất. Không giải thích.`
              },
              {
                role: 'user',
                content: JSON.stringify({
                  requested_mood: finalMood,
                  mood_description: moodLabels[finalMood] || finalMood,
                  energy: finalEnergy || 'không yêu cầu',
                  max_songs: limit,
                  candidates: compactCandidates
                })
              }
            ]
          });

          const rankingContent = ranking?.choices?.[0]?.message?.content || '';
          const jsonStart = rankingContent.indexOf('{');
          const jsonEnd = rankingContent.lastIndexOf('}');
          if (jsonStart >= 0 && jsonEnd > jsonStart) {
            const rankingData = JSON.parse(rankingContent.slice(jsonStart, jsonEnd + 1));
            const allowedIds = new Set(compactCandidates.map(song => song.id));
            moodMatchedSongIds = Array.isArray(rankingData.selected_ids)
              ? rankingData.selected_ids
                  .map(Number)
                  .filter(id => Number.isInteger(id) && allowedIds.has(id))
                  .filter((id, index, all) => all.indexOf(id) === index)
                  .slice(0, limit)
              : [];
          } else {
            moodMatchedSongIds = [];
          }
        } else {
          moodMatchedSongIds = [];
        }
      } catch (moodRankingError) {
        console.error('❌ AI mood ranking failed:', moodRankingError.message);
        moodMatchedSongIds = [];
      }

      if (moodMatchedSongIds.length > 0) {
        conditions.push('id IN (' + moodMatchedSongIds.map(() => '?').join(', ') + ')');
        params.push(...moodMatchedSongIds);
      } else {
        conditions.push('1 = 0');
      }
    }


    let sql = `

      SELECT
        id,
        title,
        artist,
        src,
        cover,
        type,
        created_at,
        liked,
        play_count

      FROM songs

    `;


    if (
      conditions.length > 0
    ) {

      sql += `

        WHERE
          ${conditions.join(' AND ')}

      `;

    }


    sql += `

      ORDER BY
        ${moodMatchedSongIds && moodMatchedSongIds.length
          ? 'FIELD(id, ' + moodMatchedSongIds.join(',') + ')'
          : 'play_count DESC, id DESC'}

      LIMIT ?

    `;


    params.push(
      limit
    );


    console.log(
      '🗄️ AI SQL:',
      sql
    );


    console.log(
      '🗄️ AI PARAMS:',
      params
    );


    // ==========================================================
    // DATABASE
    // ==========================================================

    const [
      songs
    ] =
      await db
        .promise()
        .query(
          sql,
          params
        );


    // ==========================================================
    // NO SONGS
    // ==========================================================

    if (
      !songs ||
      songs.length === 0
    ) {

      console.log(
        '⚠️ Không tìm thấy bài đúng yêu cầu'
      );


      // ========================================================
      // ARTIST / TITLE
      // ========================================================

      if (
        artists.length > 0 ||
        safeKeywords.length > 0
      ) {

        let notFoundMessage =
          'Không tìm thấy bài hát phù hợp trong thư viện MelodyVN.';


        if (
          artists.length > 0
        ) {

          notFoundMessage =
            `Không tìm thấy bài hát của ${artists.join(', ')} trong thư viện MelodyVN.`;

        }


        return res.json({

          success: true,

          type: 'playlist',

          action:
            finalAction,

          query: {

            original:
              currentUserMessage,

            action:
              finalAction,

            artists,

            keywords:
              safeKeywords,

            mood:
              finalMood,

            energy:
              finalEnergy,

            limit

          },

          mood: {

            mood:
              finalMood,

            energy:
              finalEnergy

          },

          songs: [],

          fallback: false,

          message:
            notFoundMessage

        });

      }


      // ========================================================
      // APPEND WITHOUT ARTIST / TITLE
      // ========================================================

      if (
        finalAction === 'append' &&
        !finalMood
      ) {

        let fallbackSql = `

          SELECT
            id,
            title,
            artist,
            src,
            cover,
            type,
            created_at,
            liked,
            play_count

          FROM songs

        `;


        const fallbackParams = [];


        if (
          existingSongIds.length > 0
        ) {

          const placeholders =
            existingSongIds
              .map(
                () => '?'
              )
              .join(', ');


          fallbackSql += `

            WHERE id NOT IN (${placeholders})

          `;


          fallbackParams.push(
            ...existingSongIds
          );

        }


        fallbackSql += `

          ORDER BY
            play_count DESC,
            id DESC

          LIMIT ?

        `;


        fallbackParams.push(
          limit
        );


        const [
          fallbackAppendSongs
        ] =
          await db
            .promise()
            .query(
              fallbackSql,
              fallbackParams
            );


        return res.json({

          success: true,

          type: 'playlist',

          action:
            'append',

          query: {

            original:
              currentUserMessage,

            action:
              'append',

            artists,

            keywords:
              safeKeywords,

            mood:
              finalMood,

            energy:
              finalEnergy,

            limit

          },

          mood: {

            mood:
              finalMood,

            energy:
              finalEnergy

          },

          songs:
            fallbackAppendSongs || [],

          fallback:
            false

        });

      }


      // ========================================================
      // NORMAL FALLBACK
      // ========================================================

      const [
        fallbackSongs
      ] =
        await db
          .promise()
          .query(

            `

            SELECT
              id,
              title,
              artist,
              src,
              cover,
              type,
              created_at,
              liked,
              play_count

            FROM songs

            ORDER BY
              play_count DESC,
              id DESC

            LIMIT ?

            `,

            [limit]

          );


      return res.json({

        success: true,

        type: 'playlist',

        action:
          finalAction,

        query: {

          original:
            currentUserMessage,

          action:
            finalAction,

          artists,

          keywords:
            safeKeywords,

          mood:
            finalMood,

          energy:
            finalEnergy,

          limit

        },

        mood: {

          mood:
            finalMood,

          energy:
            finalEnergy

        },

        songs:
          fallbackSongs || [],

        fallback:
          true

      });

    }


    // ==========================================================
    // SHUFFLE
    // ==========================================================

    const playlist =
      [...songs];


    for (
      let i =
        playlist.length - 1;

      i > 0;

      i--
    ) {

      const j =
        Math.floor(
          Math.random() *
          (i + 1)
        );


      [
        playlist[i],
        playlist[j]
      ] =
      [
        playlist[j],
        playlist[i]
      ];

    }


    // ==========================================================
    // FINAL QUERY
    // ==========================================================

    const finalQuery = {

      original:
        currentUserMessage,

      action:
        finalAction,

      artists,

      keywords:
        safeKeywords,

      mood:
        finalMood,

      energy:
        finalEnergy,

      limit

    };


    // ==========================================================
    // RESPONSE
    // ==========================================================

    console.log(
      '✅ AI PLAYLIST RESULT:',
      {
        action:
          finalAction,

        count:
          playlist.length,

        artists,

        mood:
          finalMood,

        energy:
          finalEnergy
      }
    );


    return res.json({

      success: true,

      type: 'playlist',

      action:
        finalAction,

      query:
        finalQuery,

      mood: {

        mood:
          finalMood,

        energy:
          finalEnergy

      },

      songs:
        playlist,

      fallback:
        false

    });


  }
  catch (error) {

    console.error(
      '❌ AI PLAYLIST ERROR:',
      error
    );


    return res.status(500).json({

      error:
        'Không thể tạo playlist AI',

      detail:
        error.message

    });

  }

});

// ============================================================
// REGISTER
// ============================================================

app.post('/api/register', (req, res) => {

  const {
    username,
    password
  } = req.body;

  if (!username || !password) {

    return res.status(400).json({
      error: 'Thiếu dữ liệu'
    });
  }

  db.query(
    'SELECT * FROM users WHERE username=?',
    [username],

    (err, result) => {

      if (err) {
        return res.status(500).json(err);
      }

      if (result.length > 0) {

        return res.status(400).json({
          error: 'Username đã tồn tại'
        });
      }

      db.query(

        `
        INSERT INTO users
        (username, password, role)
        VALUES (?, ?, ?)
        `,

        [
          username,
          password,
          'user'
        ],

        (err2) => {

          if (err2) {
            return res.status(500).json(err2);
          }

          res.json({
            success: true
          });
        }
      );
    }
  );
});


// ============================================================
// LOGIN
// ============================================================

app.post('/api/login', (req, res) => {

  const {
    username,
    password
  } = req.body;

  db.query(

    'SELECT * FROM users WHERE username=?',

    [username],

    (err, result) => {

      if (err) {
        return res.status(500).json(err);
      }

      if (result.length === 0) {

        return res.status(401).json({
          error: 'Sai tài khoản'
        });
      }

      const user = result[0];

      if (password !== user.password) {

        return res.status(401).json({
          error: 'Sai mật khẩu'
        });
      }

      const token =
        jwt.sign(

          {
            id: user.id,
            role: user.role,
            username: user.username
          },

          SECRET_KEY,

          {
            expiresIn: '7d'
          }
        );

      res.json({

        token:
          "Bearer " + token,

        user: {
          id: user.id,
          username: user.username,
          role: user.role
        }

      });
    }
  );
});


// ============================================================
// GET SONGS
// ============================================================

// ============================================================
// ADMIN VISUALIZER BACKGROUND MANAGER
// ============================================================
const GITHUB_OWNER = process.env.GITHUB_OWNER || 'namhuynh1234kk-blip';
const GITHUB_REPO = process.env.GITHUB_REPO || 'Melody';
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || 'main';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

async function githubApi(pathname, options = {}) {
  if (!GITHUB_TOKEN) throw new Error('Thiếu GITHUB_TOKEN trên Render');

  const response = await fetch('https://api.github.com' + pathname, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2026-03-10',
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch (_) {}

  if (!response.ok) {
    const error = new Error(data?.message || `GitHub API ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function safeVisualizerTheme(value) {
  const theme = String(value || '').trim().toLowerCase();
  return ['rain', 'midnight', 'sakura', 'ember', 'abyss'].includes(theme) ? theme : null;
}

function safeImageExtension(mime, fileName) {
  const byMime = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };
  if (byMime[mime]) return byMime[mime];
  const ext = String(fileName || '').toLowerCase().match(/\\.(jpg|jpeg|png|webp)$/);
  return ext ? (ext[1] === 'jpeg' ? 'jpg' : ext[1]) : null;
}

app.post('/api/admin/visualizer/background', auth, async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin only' });
    }

    const theme = safeVisualizerTheme(req.body?.theme);
    const dataUrl = String(req.body?.imageData || '');
    const fileName = String(req.body?.fileName || '');

    if (!theme || !dataUrl) {
      return res.status(400).json({ error: 'Thiếu theme hoặc ảnh' });
    }

    const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      return res.status(400).json({ error: 'Chỉ hỗ trợ JPG, PNG, WEBP hoặc GIF' });
    }

    const mime = match[1].toLowerCase();
    const base64 = match[2];
    const bufferSize = Math.floor(base64.length * 0.75);
    if (bufferSize > 12 * 1024 * 1024) {
      return res.status(413).json({ error: 'Ảnh/GIF quá lớn. Hãy dùng file dưới 12MB.' });
    }

    const ext = safeImageExtension(mime, fileName);
    if (!ext) return res.status(400).json({ error: 'Định dạng ảnh không hợp lệ' });

    const visualizerPath = 'js/visualizer.js';
    const visualizerApiPath = encodeURIComponent(visualizerPath);

    // Dùng Contents API thay vì Git Trees API.
    // Git Trees dễ gặp GitRPC::BadObjectState khi branch vừa có commit mới
    // hoặc có nhiều request upload chạy gần nhau.
    const visualizerFile = await githubApi(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${visualizerApiPath}?ref=${encodeURIComponent(GITHUB_BRANCH)}`
    );
    const visualizerSource = Buffer.from(visualizerFile.content, 'base64').toString('utf8');

    const themeRegex = new RegExp(
      `(^|[^A-Za-z0-9_$])(${theme}\\s*:\\s*\\{[\\s\\S]*?image\\s*:\\s*['"])([^'"]+)(['"])`,
      'i'
    );
    const themeMatch = visualizerSource.match(themeRegex);
    if (!themeMatch) {
      return res.status(404).json({ error: 'Không tìm thấy theme trong visualizer.js' });
    }

    const oldImageUrl = themeMatch[3];
    const oldLocalMatch = oldImageUrl.match(/(?:^|\/)assets\/visualizer\/backgrounds\/([^?#]+)$/);
    const oldLocalPath = oldLocalMatch ? `assets/visualizer/backgrounds/${oldLocalMatch[1]}` : null;

    const newPath = `assets/visualizer/backgrounds/${theme}-${Date.now()}.${ext}`;
    const newImageUrl = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/${newPath}`;

    // 1) Upload ảnh mới bằng Contents API.
    await githubApi(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodeURIComponent(newPath)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: `feat: upload ${theme} visualizer background`,
          content: base64,
          branch: GITHUB_BRANCH
        })
      }
    );

    // 2) Cập nhật visualizer.js, dùng SHA mới nhất của file.
    const latestVisualizerFile = await githubApi(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${visualizerApiPath}?ref=${encodeURIComponent(GITHUB_BRANCH)}`
    );
    const latestVisualizerSource = Buffer.from(latestVisualizerFile.content, 'base64').toString('utf8');
    const latestThemeMatch = latestVisualizerSource.match(themeRegex);

    if (!latestThemeMatch) {
      return res.status(404).json({
        error: 'Ảnh đã upload nhưng không tìm thấy theme để cập nhật visualizer.js'
      });
    }

    const updatedVisualizerSource = latestVisualizerSource.replace(
      themeRegex,
      `$1$2${newImageUrl}$4`
    );

    const visualizerUpdate = await githubApi(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${visualizerApiPath}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: `feat: change ${theme} visualizer background`,
          content: Buffer.from(updatedVisualizerSource, 'utf8').toString('base64'),
          sha: latestVisualizerFile.sha,
          branch: GITHUB_BRANCH
        })
      }
    );

    // 3) Xóa ảnh cũ sau khi visualizer.js đã trỏ sang ảnh mới.
    let deletedOldProjectFile = false;
    if (oldLocalPath && oldLocalPath !== newPath) {
      try {
        const oldFile = await githubApi(
          `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodeURIComponent(oldLocalPath)}?ref=${encodeURIComponent(GITHUB_BRANCH)}`
        );

        await githubApi(
          `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodeURIComponent(oldLocalPath)}`,
          {
            method: 'DELETE',
            body: JSON.stringify({
              message: `chore: remove old ${theme} visualizer background`,
              sha: oldFile.sha,
              branch: GITHUB_BRANCH
            })
          }
        );
        deletedOldProjectFile = true;
      } catch (deleteError) {
        // Không làm hỏng upload mới chỉ vì ảnh cũ không xóa được.
        console.warn('⚠️ Không xóa được ảnh visualizer cũ:', deleteError.message);
      }
    }

    return res.json({
      success: true,
      theme,
      imageUrl: newImageUrl,
      deletedOldProjectFile,
      oldProjectFile: oldLocalPath,
      commit: visualizerUpdate.commit?.sha || null
    });
  } catch (error) {
    console.error('❌ Visualizer background update failed:', error);
    return res.status(error.status === 409 ? 409 : 500).json({
      error: 'Không thể đổi ảnh nền',
      detail: error.message
    });
  }
});

app.get('/api/songs', (req, res) => {

  db.query(
    `
    SELECT *
    FROM songs
    ORDER BY id DESC
    `,

    (err, result) => {

      if (err) {
        return res.status(500).json(err);
      }

      res.json(
        result || []
      );
    }
  );
});


// ============================================================
// ADD SONG
//
// ĐÃ BỎ category vì DB KHÔNG CÓ category
// ============================================================

app.post('/api/songs', auth, (req, res) => {

  if (req.user.role !== 'admin') {

    return res.status(403).json({
      error: 'Admin only'
    });
  }

  const {
    title,
    artist,
    src,
    cover,
    type,
    category,
    lyrics
  } = req.body;


  db.query(

    `
    INSERT INTO songs
    (
      title,
      artist,
      src,
      cover,
      type,
      category,
      lyrics,
      liked,
      play_count
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
    `,

    [
      title,
      artist,
      src,
      cover,
      type,
      category || 'V-Pop',
      typeof lyrics === 'string' ? lyrics : ''
    ],

    (err, result) => {

      if (err) {

        return res.status(500).json(err);
      }

      const newSongId = result.insertId;

      // Nếu admin không nhập lyrics thủ công, tự động lấy lyrics có timestamp
      // từ đúng video YouTube trong src; nếu video không có caption thì
      // fallback sang synced lyrics có độ tương đồng cao.
      if (!String(lyrics || '').trim()) {
        setImmediate(() => {
          autoFetchLyricsAfterSongCreated(newSongId);
        });
      }

      res.json({
        success: true,
        id: newSongId,
        lyricsAutoFetch: !String(lyrics || '').trim()
      });
    }
  );
});


// ============================================================
// UPDATE SONG
//
// ĐÃ BỎ category
// ============================================================

app.put('/api/songs/:id', auth, (req, res) => {

  if (req.user.role !== 'admin') {

    return res.status(403).json({
      error: 'Admin only'
    });
  }

  const {
    title,
    artist,
    src,
    cover,
    type,
    category,
    lyrics
  } = req.body;


  db.query(

    `
    UPDATE songs
    SET
      title=?,
      artist=?,
      src=?,
      cover=?,
      type=?,
      category=?,
      lyrics=?
    WHERE id=?
    `,

    [
      title,
      artist,
      src,
      cover,
      type,
      category || 'V-Pop',
      typeof lyrics === 'string' ? lyrics : '',
      req.params.id
    ],

    (err) => {

      if (err) {

        return res.status(500).json(err);
      }

      res.json({
        success: true
      });
    }
  );
});


// ============================================================
// DELETE SONG
// ============================================================

app.delete('/api/songs/:id', auth, (req, res) => {

  if (req.user.role !== 'admin') {

    return res.status(403).json({
      error: 'Admin only'
    });
  }

  db.query(

    `
    DELETE FROM songs
    WHERE id=?
    `,

    [req.params.id],

    (err) => {

      if (err) {

        return res.status(500).json(err);
      }

      res.json({
        success: true
      });
    }
  );
});


// ============================================================
// LYRICS SMART MATCHING + YOUTUBE TIMED LYRICS
// ============================================================

function normalizeLyricsText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(official\s+music\s+video|official\s+video|official\s+audio|official\s+lyric(?:s)?|lyric(?:s)?\s+video|music\s+video|mv)\b/gi, ' ')
    .replace(/\[(?:official|lyrics?|audio|video|mv|visualizer)[^\]]*\]/gi, ' ')
    .replace(/\((?:official|lyrics?|audio|video|mv|visualizer)[^\)]*\)/gi, ' ')
    .replace(/\b(feat|ft|featuring|prod|production)\b/gi, ' ')
    .replace(/[.,!?;:()[\]{}"']/g, ' ')
    .replace(/[x&+|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lyricsTokens(value) {
  return normalizeLyricsText(value).split(' ').filter(x => x.length >= 2);
}

function lyricsTitleVariants(title) {
  const raw = String(title || '').trim();
  const withoutVersion = raw
    .replace(/\[(?:lofi|lo-fi|acoustic|live|remix|version|ver\.?)\s*[^\]]*\]/gi, ' ')
    .replace(/\((?:lofi|lo-fi|acoustic|live|remix|version|ver\.?)\s*[^\)]*\)/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  return [...new Set([raw, normalizeLyricsText(raw), withoutVersion].filter(Boolean))];
}

function lyricsArtistVariants(artist) {
  const raw = String(artist || '').trim();
  const parts = raw
    .split(/\s+(?:ft\.?|feat\.?|featuring)\s+|\s*\|\|\s*|\s*[x&+]\s*/i)
    .map(x => x.replace(/\bprod\.?\s*.*$/i, '').trim()).filter(Boolean);
  return [...new Set([raw, ...parts].filter(Boolean))];
}

function lyricsSimilarity(a, b) {
  const aa = normalizeLyricsText(a), bb = normalizeLyricsText(b);
  if (!aa || !bb) return 0;
  if (aa === bb) return 1;
  const A = new Set(lyricsTokens(a)), B = new Set(lyricsTokens(b));
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const token of A) if (B.has(token)) common++;
  return common / Math.max(A.size, B.size);
}

function youtubeVideoId(src) {
  const value = String(src || '').trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    if (u.hostname.includes('youtu.be')) return u.pathname.replace(/^\//, '').split('/')[0];
    if (u.hostname.includes('youtube.com')) return u.searchParams.get('v') || '';
  } catch (_) {}
  const m = value.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : '';
}

function decodeXmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function formatTimedLyrics(entries) {
  const lines = [];
  for (const e of entries || []) {
    const start = Number(e.start);
    const text = String(e.text || '').replace(/\s+/g, ' ').trim();
    if (!Number.isFinite(start) || !text) continue;
    const total = Math.max(0, start);
    const mm = Math.floor(total / 60);
    const ss = total - mm * 60;
    lines.push('[' + String(mm).padStart(2, '0') + ':' + ss.toFixed(2).padStart(5, '0') + '] ' + text);
  }
  return lines.join('\n');
}

function parseTimedTextXml(xml) {
  const entries = [];
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    const start = /start="([^"]+)"/i.exec(attrs)?.[1];
    const text = decodeXmlEntities(m[2].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '));
    if (start != null && text.trim()) entries.push({ start: Number(start), text });
  }
  return entries.sort((a,b) => a.start - b.start);
}

async function fetchYouTubeTimedLyrics(src) {
  const videoId = youtubeVideoId(src);
  if (!videoId) return null;

  const selectTrack = tracks => {
    if (!Array.isArray(tracks) || !tracks.length) return null;
    return tracks.find(t => /^vi(?:-|$)/i.test(String(t.languageCode || '')))
      || tracks.find(t => /^en(?:-|$)/i.test(String(t.languageCode || '')))
      || tracks[0];
  };

  const fetchTrack = async (track, userAgent) => {
    const baseUrl = track?.baseUrl;
    if (!baseUrl) return null;

    const headers = {
      'User-Agent': userAgent || 'Mozilla/5.0'
    };

    // json3 is easier to parse when YouTube serves the newer timed-text format.
    const candidates = [
      baseUrl + (baseUrl.includes('?') ? '&' : '?') + 'fmt=json3',
      baseUrl + (baseUrl.includes('?') ? '&' : '?') + 'fmt=srv3',
      baseUrl
    ];

    for (const url of candidates) {
      try {
        const response = await fetch(url, { headers });
        if (!response.ok) continue;
        const body = await response.text();
        if (!body.trim()) continue;

        if (body.trim().startsWith('{')) {
          try {
            const data = JSON.parse(body);
            const entries = [];
            for (const event of Array.isArray(data.events) ? data.events : []) {
              const text = Array.isArray(event.segs)
                ? event.segs.map(seg => seg?.utf8 || '').join('')
                : '';
              if (event.tStartMs != null && text.trim()) {
                entries.push({
                  start: Number(event.tStartMs) / 1000,
                  text
                });
              }
            }
            if (entries.length) return entries;
          } catch (_) {}
        }

        const xmlEntries = parseTimedTextXml(body);
        if (xmlEntries.length) return xmlEntries;
      } catch (_) {}
    }

    return null;
  };

  try {
    // 1) Preferred route: YouTube InnerTube player response.
    // This is more reliable than scraping "captionTracks" directly from page HTML.
    try {
      const response = await fetch(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)'
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'ANDROID',
                clientVersion: '20.10.38'
              }
            },
            videoId
          })
        }
      );

      if (response.ok) {
        const data = await response.json();
        const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        const preferred = selectTrack(tracks);
        if (preferred) {
          const entries = await fetchTrack(
            preferred,
            'com.google.android.youtube/20.10.38 (Linux; U; Android 14)'
          );
          if (entries?.length) {
            const lyrics = formatTimedLyrics(entries);
            if (lyrics) {
              return {
                lyrics,
                source: 'youtube-caption',
                trackLanguage: preferred.languageCode || ''
              };
            }
          }
        }
      }
    } catch (innerTubeError) {
      console.warn('⚠️ YouTube InnerTube transcript failed:', innerTubeError.message);
    }

    // 2) Fallback: normal YouTube watch page.
    const page = await fetch(
      'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId),
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36',
          'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8'
        }
      }
    );
    if (!page.ok) return null;

    const html = await page.text();
    let tracks = null;

    // Try ytInitialPlayerResponse first.
    const marker = 'ytInitialPlayerResponse = ';
    const markerIndex = html.indexOf(marker);
    if (markerIndex >= 0) {
      const jsonStart = markerIndex + marker.length;
      let depth = 0;
      let inString = false;
      let escaped = false;

      for (let i = jsonStart; i < html.length; i++) {
        const ch = html[i];

        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }

        if (ch === '"') {
          inString = true;
          continue;
        }

        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              const player = JSON.parse(html.slice(jsonStart, i + 1));
              tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
            } catch (_) {}
            break;
          }
        }
      }
    }

    // Last fallback for older page format.
    if (!Array.isArray(tracks) || !tracks.length) {
      const captionMatch = html.match(/"captionTracks":(\[[\s\S]*?\])[,}]/);
      if (captionMatch) {
        try {
          tracks = JSON.parse(captionMatch[1].replace(/\\u0026/g, '&'));
        } catch (_) {}
      }
    }

    const preferred = selectTrack(tracks);
    if (!preferred) return null;

    const entries = await fetchTrack(preferred, 'Mozilla/5.0');
    if (!entries?.length) return null;

    const lyrics = formatTimedLyrics(entries);
    if (!lyrics) return null;

    return {
      lyrics,
      source: 'youtube-caption',
      trackLanguage: preferred.languageCode || ''
    };
  } catch (error) {
    console.warn('⚠️ YouTube timed lyrics failed:', error.message);
    return null;
  }
}

async function fetchExactYouTubeTimedLyrics(src, options = {}) {
  const videoId = youtubeVideoId(src);
  if (!videoId) {
    return { match: null, reason: 'invalid_youtube_url' };
  }

  const timeoutMs = Math.max(3000, Number(options.timeoutMs) || 12000);
  const allowLegacy = options.allowLegacy !== false;
  let lastReason = 'youtube_caption_unavailable';

  // Ưu tiên transcript của CHÍNH video YouTube.
  // Không thử hàng loạt ngôn ngữ + retry dài trong một lần refresh:
  // bulk refresh trước đây dễ chạy quá lâu và làm request Render timeout.
  if (typeof youtubeTranscriptFetch === 'function') {
    const attempts = [
      { label: 'default' },
      { lang: 'vi', label: 'vi' }
    ];

    for (const attempt of attempts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const config = {
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36',
          retries: 0,
          retryDelay: 500,
          signal: controller.signal
        };

        if (attempt.lang) config.lang = attempt.lang;

        const result = await youtubeTranscriptFetch(videoId, config);
        const segments = Array.isArray(result)
          ? result
          : Array.isArray(result?.segments)
            ? result.segments
            : [];

        const entries = segments
          .map(segment => ({
            start: Number(segment?.offset),
            text: String(segment?.text || '').replace(/\\s+/g, ' ').trim()
          }))
          .filter(item => Number.isFinite(item.start) && item.text);

        if (entries.length) {
          const lyrics = formatTimedLyrics(entries);
          if (lyrics) {
            return {
              match: {
                lyrics,
                source: 'youtube-caption',
                trackLanguage: segments[0]?.lang || attempt.lang || 'auto'
              },
              engine: 'youtube-transcript-plus'
            };
          }
        }

        lastReason = attempt.lang
          ? 'youtube_transcript_language_unavailable_' + attempt.lang
          : 'youtube_transcript_empty';
      } catch (error) {
        lastReason = String(error?.message || error || 'youtube_transcript_error')
          .replace(/\\s+/g, ' ')
          .slice(0, 300);

        if (error?.name === 'AbortError') {
          lastReason = 'youtube_transcript_timeout_' + timeoutMs + 'ms';
        }

        console.warn(
          '⚠️ Transcript ' + attempt.label + ' failed for ' + videoId + ':',
          lastReason
        );
      } finally {
        clearTimeout(timer);
      }
    }
  } else {
    lastReason = 'youtube_transcript_package_unavailable';
  }

  // Parser cũ chỉ dùng cho luồng từng bài; bulk refresh không gọi fallback
  // để tránh một request kéo dài quá lâu.
  if (allowLegacy) {
    try {
      const legacy = await fetchYouTubeTimedLyrics(src);
      if (legacy) {
        return {
          match: legacy,
          engine: 'legacy-youtube-parser'
        };
      }
    } catch (error) {
      lastReason = String(error?.message || error || lastReason)
        .replace(/\\s+/g, ' ')
        .slice(0, 300);
    }
  }

  return { match: null, reason: lastReason };
}

async function searchLyricsCandidate(song) {
  const titleVariants = lyricsTitleVariants(song.title);
  const artistVariants = lyricsArtistVariants(song.artist);
  let best = null;

  for (const title of titleVariants) {
    try {
      const params = new URLSearchParams({ track_name: title });
      if (song.artist) params.set('artist_name', String(song.artist));
      const response = await fetch('https://lrclib.net/api/search?' + params.toString(), {
        headers: { 'User-Agent': 'MelodyVN/1.0' }
      });
      if (!response.ok) continue;
      const data = await response.json();
      if (!Array.isArray(data)) continue;

      for (const item of data.slice(0, 20)) {
        const candidateTitle = String(item.trackName || item.name || '');
        const candidateArtist = String(item.artistName || '');
        const lyrics = String(item.syncedLyrics || '').trim();
        if (!lyrics) continue;

        const titleScore = Math.max(...titleVariants.map(v => lyricsSimilarity(v, candidateTitle)));
        const artistScore = Math.max(0, ...artistVariants.map(v => lyricsSimilarity(v, candidateArtist)));
        const score = titleScore * 0.65 + artistScore * 0.35;

        if (!best || score > best.score) {
          best = {
            score,
            title: candidateTitle,
            artist: candidateArtist,
            lyrics,
            synced: true
          };
        }
      }
    } catch (error) {
      console.warn('⚠️ LRCLIB search failed:', error.message);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }

  if (!best || best.score < 0.82) return null;
  return best;
}

async function getLyricsForSong(song) {
  // Ưu tiên timestamp của chính video YouTube trong src.
  const exact = await fetchExactYouTubeTimedLyrics(song.src, { timeoutMs: 10000, allowLegacy: false });
  if (exact?.match) return exact.match;

  // Fallback này chỉ dành cho luồng lấy lyrics từng bài.
  const match = await searchLyricsCandidate(song);
  if (match) return { ...match, source: 'lrclib-synced' };

  return null;
}

// Tự động lấy lyrics ngay sau khi admin thêm bài hát.
// Chạy nền để API thêm bài không phải chờ YouTube/LRCLIB phản hồi.
async function autoFetchLyricsAfterSongCreated(songId) {
  try {
    const [rows] = await db.promise().query(
      'SELECT id, title, artist, src, lyrics FROM songs WHERE id=? LIMIT 1',
      [songId]
    );

    const song = rows?.[0];
    if (!song || String(song.lyrics || '').trim()) return;

    const match = await getLyricsForSong(song);
    if (!match?.lyrics) {
      console.warn('⚠️ Không tìm thấy lyrics tự động cho bài mới:', song.title);
      return;
    }

    const [result] = await db.promise().query(
      'UPDATE songs SET lyrics=? WHERE id=? AND (lyrics IS NULL OR TRIM(lyrics)="")',
      [match.lyrics, songId]
    );

    if (result.affectedRows > 0) {
      console.log(
        '✅ Tự động thêm lyrics cho bài mới:',
        song.id,
        song.title,
        '| source:',
        match.source || 'unknown'
      );
    }
  } catch (error) {
    // Không làm thất bại thao tác thêm bài hát nếu nguồn lyrics đang lỗi.
    console.warn('⚠️ Auto lyrics cho bài mới thất bại:', error.message);
  }
}

// ============================================================
// LYRICS AUTO FETCH
// ============================================================
app.get('/api/songs/:id/lyrics', async (req, res) => {
  const songId = Number(req.params.id);
  if (!Number.isInteger(songId) || songId <= 0) {
    return res.status(400).json({ success: false, error: 'ID bài hát không hợp lệ' });
  }

  db.query(
    'SELECT id, title, artist, src, lyrics FROM songs WHERE id=? LIMIT 1',
    [songId],
    async (err, rows) => {
      if (err) return res.status(500).json({ success: false, error: err.message });

      const song = rows?.[0];
      if (!song) return res.status(404).json({ success: false, error: 'Không tìm thấy bài hát' });

      if (String(song.lyrics || '').trim()) {
        return res.json({ success: true, source: 'database', lyrics: song.lyrics });
      }

      try {
        const exact = await fetchExactYouTubeTimedLyrics(song.src);
        const match = exact?.match;
        if (!match) return res.json({
          success: true,
          source: 'none',
          lyrics: '',
          reason: exact?.reason || 'youtube_caption_unavailable'
        });

        db.query(
          'UPDATE songs SET lyrics=? WHERE id=? AND (lyrics IS NULL OR TRIM(lyrics)="")',
          [match.lyrics, songId],
          updateErr => {
            if (updateErr) console.warn('⚠️ Không lưu được lyrics tự động:', updateErr.message);
          }
        );

        return res.json({
          success: true,
          source: match.source,
          lyrics: match.lyrics,
          trackLanguage: match.trackLanguage || null
        });
      } catch (fetchErr) {
        console.warn('⚠️ Không lấy được lyrics tự động:', fetchErr.message);
        return res.json({ success: true, source: 'none', lyrics: '' });
      }
    }
  );
});

// ============================================================
// BULK LYRICS REFRESH - USE EACH SONG'S YOUTUBE SOURCE
// ============================================================
app.post('/api/songs/lyrics/refresh-all', auth, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin only' });
  }

  try {
    // Chia nhỏ thành batch để Render không phải giữ một HTTP request
    // quá lâu khi thư viện có nhiều bài chưa có lyrics.
    const afterId = Math.max(0, Number(req.body?.afterId) || 0);
    const batchSize = Math.max(1, Math.min(Number(req.body?.limit) || 2, 4));

    const [songs] = await db.promise().query(
      `SELECT id, title, artist, src, lyrics
       FROM songs
       WHERE id > ?
         AND (lyrics IS NULL OR TRIM(lyrics) = '')
       ORDER BY id ASC
       LIMIT ?`,
      [afterId, batchSize]
    );

    const results = [];
    let updated = 0, notFound = 0, errors = 0;

    for (const song of songs || []) {
      try {
        // Bước 1: ưu tiên timestamp từ đúng video YouTube trong src.
        const exact = await fetchExactYouTubeTimedLyrics(song.src, {
          timeoutMs: 6000,
          allowLegacy: false
        });

        let match = exact?.match || null;

        // Bước 2: nếu video không có caption, tìm bản synced lyrics theo
        // tên bài + ca sĩ. Chỉ nhận candidate có độ tương đồng >= 0.82.
        // Như vậy nút "Cập nhật lyrics" vẫn có tác dụng với các bài
        // YouTube không cung cấp caption, thay vì trả về "not-found" hàng loạt.
        if (!match) {
          const fallback = await searchLyricsCandidate(song);
          if (fallback) {
            match = {
              ...fallback,
              source: 'lrclib-synced-fallback'
            };
          }
        }

        if (!match) {
          notFound++;
          results.push({
            id: song.id,
            title: song.title,
            artist: song.artist,
            status: 'not-found',
            reason: exact?.reason || 'lyrics_not_found',
            src: song.src
          });
          continue;
        }

        await db.promise().query(
          'UPDATE songs SET lyrics=? WHERE id=? AND (lyrics IS NULL OR TRIM(lyrics)="")',
          [match.lyrics, song.id]
        );

        updated++;
        results.push({
          id: song.id,
          title: song.title,
          artist: song.artist,
          status: 'updated',
          source: match.source,
          matchedTitle: match.title || song.title,
          matchedArtist: match.artist || song.artist,
          matchScore: match.score == null ? null : Number(match.score.toFixed(3))
        });
      } catch (error) {
        errors++;
        results.push({
          id: song.id,
          title: song.title,
          artist: song.artist,
          status: 'error',
          error: String(error?.message || error).slice(0, 300)
        });
      }
    }

    const lastProcessedId =
      songs?.length ? Number(songs[songs.length - 1].id) : afterId;

    const hasMore = Boolean(songs?.length && songs.length >= batchSize);

    return res.json({
      success: true,
      total: results.length,
      updated,
      notFound,
      errors,
      remaining: notFound + errors,
      results,
      afterId,
      nextAfterId: lastProcessedId,
      hasMore
    });
  } catch (error) {
    console.error('❌ Bulk lyrics refresh failed:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================================
// FAVORITE
// ============================================================

app.post(
  '/api/favorite/:songId',
  auth,
  (req, res) => {

    db.query(

      `
      SELECT *
      FROM favorites
      WHERE user_id=?
      AND song_id=?
      `,

      [
        req.user.id,
        req.params.songId
      ],

      (err, result) => {

        if (err) {

          return res.status(500).json(err);
        }


        // Bỏ yêu thích
        if (result.length > 0) {

          db.query(

            `
            DELETE FROM favorites
            WHERE user_id=?
            AND song_id=?
            `,

            [
              req.user.id,
              req.params.songId
            ],

            () => {

              res.json({
                liked: false
              });
            }
          );


        } else {

          // Thêm yêu thích
          db.query(

            `
            INSERT INTO favorites
            (user_id, song_id)
            VALUES (?, ?)
            `,

            [
              req.user.id,
              req.params.songId
            ],

            () => {

              res.json({
                liked: true
              });
            }
          );
        }
      }
    );
  }
);


// ============================================================
// LIBRARY
// ============================================================

app.get(
  '/api/library',
  auth,
  (req, res) => {

    db.query(

      `
      SELECT songs.*
      FROM favorites
      JOIN songs
        ON favorites.song_id = songs.id
      WHERE favorites.user_id = ?
      ORDER BY favorites.id DESC
      `,

      [req.user.id],

      (err, result) => {

        if (err) {
          return res.json([]);
        }

        res.json(
          result || []
        );
      }
    );
  }
);



app.get('/api/recommendations', auth, async (req, res) => {
  try {
    const requestedLimit = Number(req.query.limit);
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(4, Math.min(Math.floor(requestedLimit), 20))
      : 12;

    const normalize = value => normalizeMusicText(value);

    const [favoriteRows] = await db.promise().query(
      'SELECT s.id, s.artist, s.category FROM favorites f JOIN songs s ON s.id = f.song_id WHERE f.user_id = ? ORDER BY f.id DESC LIMIT 100',
      [req.user.id]
    );

    const favoriteIds = new Set(
      favoriteRows.map(row => Number(row.id)).filter(Number.isFinite)
    );

    const favoriteArtists = new Map();
    const favoriteCategories = new Map();

    for (const row of favoriteRows) {
      const artist = normalize(row.artist);
      const category = String(row.category || '').trim().toLowerCase();
      if (artist) favoriteArtists.set(artist, (favoriteArtists.get(artist) || 0) + 1);
      if (category) favoriteCategories.set(category, (favoriteCategories.get(category) || 0) + 1);
    }

    const contextCategory = String(req.query.category || '').trim().toLowerCase();
    const contextArtist = normalize(req.query.artist);

    const [songs] = await db.promise().query(
      'SELECT id, title, artist, src, cover, type, category, created_at, liked, play_count FROM songs ORDER BY play_count DESC, id DESC LIMIT 500'
    );

    const now = Date.now();

    const scored = songs.map(song => {
      const artist = normalize(song.artist);
      const category = String(song.category || '').trim().toLowerCase();
      const plays = Math.max(0, Number(song.play_count) || 0);

      let score = Math.log1p(plays) * 1.15;
      score += Math.min(favoriteArtists.get(artist) || 0, 5) * 4.5;
      score += Math.min(favoriteCategories.get(category) || 0, 5) * 2.5;

      if (contextArtist && artist.includes(contextArtist)) score += 8;
      if (contextCategory && category === contextCategory) score += 7;

      const createdAt = song.created_at ? new Date(song.created_at).getTime() : 0;
      if (createdAt > 0) {
        const days = Math.max(0, (now - createdAt) / 86400000);
        score += Math.max(0, 3 - days / 30);
      }

      if (favoriteIds.has(Number(song.id))) score -= 5;
      score += Math.random() * 1.25;

      return { ...song, recommendationScore: Number(score.toFixed(4)) };
    }).sort((a, b) => b.recommendationScore - a.recommendationScore);

    res.json({
      success: true,
      personalized: favoriteRows.length > 0,
      basedOn: {
        favoriteArtists: [...favoriteArtists.keys()].slice(0, 5),
        favoriteCategories: [...favoriteCategories.keys()].slice(0, 5),
        category: contextCategory || '',
        artist: contextArtist || ''
      },
      songs: scored.slice(0, limit)
    });
  } catch (error) {
    console.error('❌ RECOMMENDATION ERROR:', error);
    res.status(500).json({ error: 'Không thể tạo đề xuất âm nhạc' });
  }
});

app.post('/api/songs/:id/play', auth, async (req, res) => {
  try {
    const songId = Number(req.params.id);
    if (!Number.isInteger(songId) || songId <= 0) {
      return res.status(400).json({ error: 'ID bài hát không hợp lệ' });
    }

    const [songRows] = await db.promise().query(
      'SELECT id FROM songs WHERE id = ? LIMIT 1',
      [songId]
    );

    if (!songRows.length) {
      return res.status(404).json({ error: 'Không tìm thấy bài hát' });
    }

    const [result] = await db.promise().query(
      'UPDATE songs SET play_count = COALESCE(play_count, 0) + 1 WHERE id = ?',
      [songId]
    );

    const userId = Number(req.user.id || req.user.userId || req.user.uid);
    const source = String(req.body?.source || 'player').slice(0, 30);

    // Lịch sử nghe chỉ giữ 1 dòng cho mỗi bài của mỗi tài khoản.
    // Nếu bài đã từng xuất hiện: ghi đè phiên cũ thay vì tạo thêm dòng mới.
    const [existingHistory] = await db.promise().query(
      `
        SELECT id
        FROM listening_history
        WHERE user_id = ? AND song_id = ?
        ORDER BY id DESC
        LIMIT 1
      `,
      [userId, songId]
    );

    let historyId;

    if (existingHistory.length) {
      historyId = existingHistory[0].id;

      await db.promise().query(
        `
          UPDATE listening_history
          SET played_at = CURRENT_TIMESTAMP,
              listened_seconds = 0,
              completed = 0,
              source = ?
          WHERE id = ? AND user_id = ?
        `,
        [source, historyId, userId]
      );

      // Dọn các bản ghi trùng đã có từ trước khi đổi logic này.
      await db.promise().query(
        `
          DELETE FROM listening_history
          WHERE user_id = ?
            AND song_id = ?
            AND id <> ?
        `,
        [userId, songId, historyId]
      );
    } else {
      const [insertResult] = await db.promise().query(
        `
          INSERT INTO listening_history
            (user_id, song_id, listened_seconds, completed, source)
          VALUES (?, ?, ?, ?, ?)
        `,
        [userId, songId, 0, 0, source]
      );

      historyId = insertResult.insertId;
    }

    const [historyRows] = await db.promise().query(
      'SELECT id FROM listening_history WHERE user_id = ? AND song_id = ? ORDER BY id DESC LIMIT 1',
      [userId, songId]
    );

    res.json({
      success: true,
      historyRecorded: true,
      historyId: historyRows?.[0]?.id || null
    });
  } catch (error) {
    console.error('❌ TRACK PLAY ERROR:', error);
    res.status(500).json({ error: 'Không thể ghi nhận lượt phát' });
  }
});

// ============================================================
// USER LISTENING HISTORY
// ============================================================

app.patch('/api/listening-history/:id', auth, async (req, res) => {
  try {
    const historyId = Number(req.params.id);
    const listenedSeconds = Math.max(0, Math.min(Math.floor(Number(req.body?.listenedSeconds) || 0), 86400));
    const completed = req.body?.completed ? 1 : 0;
    const userId = Number(req.user.id || req.user.userId || req.user.uid);

    if (!Number.isInteger(historyId) || historyId <= 0) {
      return res.status(400).json({ error: 'History ID không hợp lệ' });
    }

    const [result] = await db.promise().query(
      `
        UPDATE listening_history
        SET listened_seconds = GREATEST(listened_seconds, ?),
            completed = GREATEST(completed, ?)
        WHERE id = ? AND user_id = ?
      `,
      [listenedSeconds, completed, historyId, userId]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ error: 'Không tìm thấy phiên nghe' });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('❌ LISTENING HISTORY UPDATE ERROR:', error);
    res.status(500).json({ error: 'Không thể cập nhật tiến trình nghe' });
  }
});

app.get('/api/listening-history', auth, async (req, res) => {
  try {
    const requestedLimit = Number(req.query.limit);
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(Math.floor(requestedLimit), 50))
      : 20;

    const [rows] = await db.promise().query(
      `
        SELECT
          h.id AS history_id,
          h.played_at,
          h.listened_seconds,
          h.completed,
          h.source,
          s.id,
          s.title,
          s.artist,
          s.src,
          s.cover,
          s.type,
          s.category
        FROM listening_history h
        JOIN songs s ON s.id = h.song_id
        WHERE h.user_id = ?
        ORDER BY h.played_at DESC, h.id DESC
        LIMIT ?
      `,
      [Number(req.user.id || req.user.userId || req.user.uid), limit]
    );

    res.json({
      success: true,
      songs: rows
    });
  } catch (error) {
    console.error('❌ LISTENING HISTORY ERROR:', error);
    res.status(500).json({ error: 'Không thể tải lịch sử nghe nhạc' });
  }
});

app.get('/api/listening-history/stats', auth, async (req, res) => {
  try {
    const userId = Number(req.user.id || req.user.userId || req.user.uid);

    const [summaryRows] = await db.promise().query(
      `
        SELECT
          COUNT(*) AS totalPlays,
          COUNT(DISTINCT song_id) AS uniqueSongs,
          COALESCE(SUM(listened_seconds), 0) AS listenedSeconds,
          COALESCE(SUM(completed), 0) AS completedPlays
        FROM listening_history
        WHERE user_id = ?
      `,
      [userId]
    );

    const [artistRows] = await db.promise().query(
      `
        SELECT
          s.artist,
          COUNT(*) AS plays
        FROM listening_history h
        JOIN songs s ON s.id = h.song_id
        WHERE h.user_id = ?
        GROUP BY s.artist
        ORDER BY plays DESC
        LIMIT 10
      `,
      [userId]
    );

    const [categoryRows] = await db.promise().query(
      `
        SELECT
          s.category,
          COUNT(*) AS plays
        FROM listening_history h
        JOIN songs s ON s.id = h.song_id
        WHERE h.user_id = ?
          AND s.category IS NOT NULL
          AND TRIM(s.category) <> ''
        GROUP BY s.category
        ORDER BY plays DESC
        LIMIT 10
      `,
      [userId]
    );

    res.json({
      success: true,
      summary: summaryRows[0] || {
        totalPlays: 0,
        uniqueSongs: 0,
        listenedSeconds: 0,
        completedPlays: 0
      },
      topArtists: artistRows,
      topCategories: categoryRows
    });
  } catch (error) {
    console.error('❌ LISTENING HISTORY STATS ERROR:', error);
    res.status(500).json({ error: 'Không thể tải thống kê lịch sử nghe' });
  }
});


// ============================================================
// DELETE USER LISTENING HISTORY
// ============================================================

app.delete('/api/listening-history/:id', auth, async (req, res) => {
  try {
    const historyId = Number(req.params.id);
    const userId = Number(req.user.id || req.user.userId || req.user.uid);

    if (!Number.isInteger(historyId) || historyId <= 0) {
      return res.status(400).json({ error: 'History ID không hợp lệ' });
    }

    const [result] = await db.promise().query(
      'DELETE FROM listening_history WHERE id = ? AND user_id = ?',
      [historyId, userId]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ error: 'Không tìm thấy lịch sử nghe' });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('❌ DELETE LISTENING HISTORY ERROR:', error);
    res.status(500).json({ error: 'Không thể xóa lịch sử nghe' });
  }
});

app.delete('/api/listening-history', auth, async (req, res) => {
  try {
    const userId = Number(req.user.id || req.user.userId || req.user.uid);

    const [result] = await db.promise().query(
      'DELETE FROM listening_history WHERE user_id = ?',
      [userId]
    );

    res.json({
      success: true,
      deleted: result.affectedRows || 0
    });
  } catch (error) {
    console.error('❌ CLEAR LISTENING HISTORY ERROR:', error);
    res.status(500).json({ error: 'Không thể xóa toàn bộ lịch sử nghe' });
  }
});


// ============================================================
// DISCOVER
// ============================================================

app.get('/api/discover', (req, res) => {

  db.query(

    `
    SELECT *
    FROM songs
    ORDER BY RAND()
    LIMIT 8
    `,

    (err1, recommended) => {

      db.query(

        `
        SELECT *
        FROM songs
        ORDER BY play_count DESC
        LIMIT 8
        `,

        (err2, trending) => {

          db.query(

            `
            SELECT *
            FROM songs
            WHERE liked=1
            ORDER BY id DESC
            LIMIT 8
            `,

            (err3, liked) => {

              db.query(

                `
                SELECT *
                FROM songs
                ORDER BY id DESC
                LIMIT 3
                `,

                (err4, latest) => {

                  res.json({

                    recommended:
                      recommended || [],

                    trending:
                      trending || [],

                    liked:
                      liked || [],

                    latest:
                      latest || []

                  });
                }
              );
            }
          );
        }
      );
    }
  );
});


// ============================================================
// SPA FALLBACK
// ============================================================

app.get('*any', (req, res) => {

  res.sendFile(
    path.join(
      __dirname,
      'index.html'
    )
  );
});


// ============================================================
// START SERVER
// ============================================================

const PORT =
  process.env.PORT || 3000;

server.listen(
  PORT,
  () => {

    console.log(
      "🚀 SERVER RUNNING ON PORT:",
      PORT
    );
  }
);