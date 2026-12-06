const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Room } = require('./game');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
// ICE servers for the video call. STUN is free; TURN (needed on some mobile /
// strict networks) can be supplied with env vars TURN_URL, TURN_USERNAME, TURN_CREDENTIAL
app.get('/ice', (req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(',').map(s => s.trim()),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    });
  }
  res.json({ iceServers });
});

const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map(); // code -> Room

function newCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function socketsIn(code) {
  return [...io.sockets.sockets.values()].filter(s => s.rooms.has(code));
}

function broadcast(room) {
  room.lastActivity = Date.now();
  for (const s of socketsIn(room.code)) {
    if (s.data.playerId) s.emit('state', room.viewFor(s.data.playerId));
  }
}

function createRoom() {
  const code = newCode();
  const room = new Room(code, () => broadcast(room));
  rooms.set(code, room);
  return room;
}

io.on('connection', socket => {
  const getRoom = () => rooms.get(socket.data.roomCode);
  const reply = (cb, err) => { if (typeof cb === 'function') cb(err ? { error: err } : { ok: true }); };

  socket.on('join', ({ roomCode, name, playerId }, cb) => {
    if (!playerId || typeof playerId !== 'string') return reply(cb, 'playerId ไม่ถูกต้อง');
    let room;
    if (roomCode) {
      room = rooms.get(String(roomCode).toUpperCase().trim());
      if (!room) return reply(cb, 'ไม่พบห้องนี้');
    } else {
      room = createRoom();
    }
    const res = room.addPlayer(playerId, name);
    if (!res.ok) return reply(cb, res.error);
    socket.data.playerId = playerId;
    socket.data.roomCode = room.code;
    socket.join(room.code);
    if (typeof cb === 'function') cb({ ok: true, code: room.code });
    broadcast(room);
  });

  // generic action handler: run fn(room, playerId) -> error|null, then broadcast
  const action = (event, fn) => {
    socket.on(event, (payload, cb) => {
      const room = getRoom();
      if (!room) return reply(cb, 'ยังไม่ได้เข้าห้อง');
      let err;
      try { err = fn(room, socket.data.playerId, payload || {}); } catch (e) { console.error(e); err = 'เกิดข้อผิดพลาด'; }
      reply(cb, err);
      if (!err) broadcast(room);
    });
  };

  action('updateSettings', (r, id, p) => r.updateSettings(id, p));
  action('start', (r, id) => r.start(id));
  action('ready', (r, id) => r.markReady(id));
  action('nightAction', (r, id, p) => r.nightAction(id, p));
  action('vote', (r, id, p) => r.castVote(id, p.targetId));
  action('revengeShoot', (r, id, p) => r.revengeShoot(id, p.targetId));
  action('forceNext', (r, id) => r.forceNext(id));
  action('addTime', (r, id, p) => r.addTime(id, p.sec));
  action('playAgain', (r, id) => {
    if (id !== r.hostId) return 'เฉพาะหัวห้อง';
    r.resetGame();
    r.autoBalanceVillagers();
    return null;
  });
  action('kick', (r, id, p) => {
    if (id !== r.hostId) return 'เฉพาะหัวห้อง';
    if (r.phase !== 'lobby') return 'เตะได้เฉพาะในห้องรอ';
    if (p.playerId === id) return 'เตะตัวเองไม่ได้';
    r.removePlayer(p.playerId);
    for (const s of socketsIn(r.code)) {
      if (s.data.playerId === p.playerId) { s.emit('kicked'); s.leave(r.code); s.data.roomCode = null; }
    }
    return null;
  });
  action('leave', (r, id) => {
    leaveCall();
    if (r.phase === 'lobby') r.removePlayer(id);
    else r.setConnected(id, false);
    socket.leave(r.code);
    socket.data.roomCode = null;
    if (r.players.size === 0) { r.clearTimer(); rooms.delete(r.code); }
    else broadcast(r);
    return 'left'; // suppress second broadcast (socket already left)
  });

  // ---------- video call signaling (WebRTC mesh, server only relays) ----------
  const callPeers = room => socketsIn(room.code).filter(s => s.data.inCall && s.id !== socket.id);
  const leaveCall = () => {
    const room = getRoom();
    if (!room || !socket.data.inCall) return;
    socket.data.inCall = false;
    for (const s of callPeers(room)) s.emit('rtc:peer-left', { id: socket.data.playerId });
  };
  socket.on('rtc:join', () => {
    const room = getRoom();
    if (!room) return;
    const peers = [...new Set(callPeers(room).map(s => s.data.playerId))].filter(id => id !== socket.data.playerId);
    socket.data.inCall = true;
    socket.emit('rtc:peers', peers); // the newcomer calls everybody already in the call
  });
  socket.on('rtc:signal', ({ to, data } = {}) => {
    const room = getRoom();
    if (!room || !socket.data.inCall) return;
    for (const s of callPeers(room)) {
      if (s.data.playerId === to) s.emit('rtc:signal', { from: socket.data.playerId, data });
    }
  });
  socket.on('rtc:status', (st = {}) => {
    const room = getRoom();
    if (!room || !socket.data.inCall) return;
    for (const s of callPeers(room)) s.emit('rtc:status', { id: socket.data.playerId, mic: !!st.mic, cam: !!st.cam });
  });
  socket.on('rtc:leave', leaveCall);

  socket.on('disconnect', () => {
    leaveCall();
    const room = getRoom();
    if (!room) return;
    const id = socket.data.playerId;
    // still connected through another tab?
    const other = socketsIn(room.code).some(s => s.data.playerId === id);
    if (!other) room.setConnected(id, false);
    broadcast(room);
  });
});

// clean up idle rooms (no activity for 6 hours)
setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const [code, room] of rooms) {
    if (room.lastActivity < cutoff) { room.clearTimer(); rooms.delete(code); }
  }
}, 10 * 60 * 1000).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🐺 Werewolf server running on http://localhost:${PORT}`));
