// Web server: serves the browser client and runs game rooms over Socket.IO.
'use strict';
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./engine.js');

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/health', (_req, res) => res.send('ok'));
const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map(); // code -> room
const conn = new Map();  // socket.id -> { room, member }
const moved = new Map(); // old room code -> new room code (after "End room → new room")
const rid = (n) => crypto.randomBytes(n).toString('hex');
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += A[crypto.randomInt(A.length)];
    if (!rooms.has(c)) return c;
  }
}
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);
const STANDARD_LIFE = { 2: 30, 3: 25, 4: 20 };

function makeRoom(hostId) {
  const r = { code: newCode(), hostId, members: [], game: null, settings: { startLife: null, turnSeconds: null }, lastActive: Date.now() };
  rooms.set(r.code, r);
  return r;
}
function lobbyView(room, me) {
  return {
    code: room.code, hostId: room.hostId, meId: me ? me.id : null,
    members: room.members.map((m) => ({ id: m.id, name: m.name, connected: m.sockets.size > 0 })),
    started: !!room.game,
    startLife: room.settings.startLife, turnSeconds: room.settings.turnSeconds, standardLife: STANDARD_LIFE[Math.min(4, Math.max(2, room.members.length))],
  };
}
function broadcast(room) {
  if (rooms.get(room.code) !== room) return; // room was closed or replaced
  for (const m of room.members) {
    const view = { lobby: lobbyView(room, m), game: room.game ? room.game.viewFor(m.id) : null };
    for (const sid of m.sockets) io.to(sid).emit('state', view);
  }
}
function scheduleBroadcast(room) {
  if (room.bTimer) return;
  room.bTimer = setImmediate(() => { room.bTimer = null; broadcast(room); });
}
function startGame(room) {
  const seats = room.members.map((m) => ({ id: m.id, name: m.name }));
  if (room.game) room.game.stop();
  const game = new Game(seats, { onUpdate: () => { if (room.game === game) scheduleBroadcast(room); } }, Math.random,
    { startLife: room.settings.startLife, turnSeconds: room.settings.turnSeconds });
  room.game = game;
  game.start();
  scheduleBroadcast(room);
}
function attach(socket, r, m) {
  const old = conn.get(socket.id);
  if (old && old.member !== m) old.member.sockets.delete(socket.id);
  conn.set(socket.id, { room: r, member: m });
  m.sockets.add(socket.id);
  r.lastActive = Date.now();
  socket.emit('joined', { code: r.code, token: m.token, id: m.id, name: m.name });
  scheduleBroadcast(r);
}

io.on('connection', (socket) => {
  const fail = (msg) => socket.emit('errorMsg', msg);
  const ctx = () => conn.get(socket.id) || {};

  socket.on('create', ({ name } = {}) => {
    name = clean(name, 20); if (!name) return fail('Enter your name.');
    const m = { id: rid(6), token: rid(16), name, sockets: new Set() };
    const r = makeRoom(m.id);
    r.members.push(m);
    attach(socket, r, m);
  });

  socket.on('join', ({ code, name, token } = {}) => {
    let c = clean(code, 8).toUpperCase();
    for (let i = 0; i < 20 && !rooms.has(c) && moved.has(c); i++) c = moved.get(c);
    const r = rooms.get(c);
    if (!r) return fail('No game with that code. Check the code, or the room may have been closed.');
    if (token) {
      const m = r.members.find((x) => x.token === token);
      if (m) return attach(socket, r, m);
    }
    name = clean(name, 20); if (!name) return fail('Enter your name.');
    if (r.game) return fail('That game has already started.');
    if (r.members.length >= 4) return fail('That game is full (4 players max).');
    if (r.members.some((x) => x.name.toLowerCase() === name.toLowerCase())) return fail('Someone in that game already has that name.');
    const m = { id: rid(6), token: rid(16), name, sockets: new Set() };
    r.members.push(m);
    attach(socket, r, m);
  });

  // Host removes a player from the lobby (not during a game). They can rejoin with the code if they want.
  socket.on('kick', ({ playerId } = {}) => {
    const { room, member } = ctx();
    if (!room || room.hostId !== member.id) return fail('Only the host can remove players.');
    if (room.game) return fail('Players can only be removed in the lobby, before the game starts.');
    if (playerId === member.id) return fail('You can’t remove yourself — use Leave instead.');
    const m = room.members.find((x) => x.id === playerId);
    if (!m) return fail('That player is no longer in the room.');
    room.members = room.members.filter((x) => x !== m);
    for (const sid of m.sockets) {
      conn.delete(sid);
      io.to(sid).emit('kicked', `${member.name} removed you from the room.`);
    }
    m.sockets.clear();
    scheduleBroadcast(room);
  });

  socket.on('leaveLobby', () => {
    const { room, member } = ctx();
    if (!room || room.game) return;
    room.members = room.members.filter((m) => m !== member);
    member.sockets.delete(socket.id);
    conn.delete(socket.id);
    if (!room.members.length) rooms.delete(room.code);
    else if (room.hostId === member.id) room.hostId = room.members[0].id;
    socket.emit('left');
    scheduleBroadcast(room);
  });

  socket.on('settings', (body = {}) => {
    const { room, member } = ctx();
    if (!room || room.hostId !== member.id) return fail('Only the host can change settings.');
    if (room.game && !room.game.over && room.game.phase !== 'error') return fail('Change settings between games.');
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (has('startLife')) {
      if (body.startLife === null) room.settings.startLife = null;
      else {
        const n = Math.round(Number(body.startLife));
        if (!Number.isFinite(n) || n < 1 || n > 100) return fail('Starting life must be between 1 and 100.');
        room.settings.startLife = n;
      }
    }
    if (has('turnSeconds')) {
      // null = no timer; otherwise 30 s to 5 min in 15-second steps
      const t = body.turnSeconds;
      if (t === null) room.settings.turnSeconds = null;
      else if (Number.isInteger(t) && t >= 30 && t <= 300 && t % 15 === 0) room.settings.turnSeconds = t;
      else return fail('The turn timer must be between 0:30 and 5:00, in 15-second steps.');
    }
    scheduleBroadcast(room);
  });

  socket.on('forgeDraft', (draft) => {
    const { room, member } = ctx();
    if (room && room.game) room.game.forgeDraft(member.id, draft);
  });

  socket.on('start', () => {
    const { room, member } = ctx();
    if (!room || room.hostId !== member.id) return fail('Only the host can start.');
    if (room.game && !room.game.over && room.game.phase !== 'error') return fail('The game is already running.');
    if (room.members.length < 2) return fail('You need at least 2 players.');
    startGame(room);
  });

  // End the room. mode 'new': everyone moves to a fresh lobby with a new code. mode 'close': everyone goes home.
  socket.on('endRoom', ({ mode } = {}) => {
    const { room, member } = ctx();
    if (!room || room.hostId !== member.id) return fail('Only the host can end the room.');
    rooms.delete(room.code);
    if (room.game) room.game.stop();
    room.game = null;
    if (mode === 'new') {
      const r = makeRoom(room.hostId);
      moved.set(room.code, r.code);
      r.members = room.members;
      r.settings = Object.assign({}, room.settings);
      for (const m of r.members) {
        for (const sid of m.sockets) {
          conn.set(sid, { room: r, member: m });
          io.to(sid).emit('joined', { code: r.code, token: m.token, id: m.id, name: m.name });
          if (m !== member) io.to(sid).emit('info', `${member.name} started a new room (code ${r.code}).`);
        }
      }
      scheduleBroadcast(r);
    } else {
      for (const m of room.members) {
        for (const sid of m.sockets) {
          conn.delete(sid);
          io.to(sid).emit('roomClosed', `${member.name} closed the room.`);
        }
      }
    }
  });

  socket.on('answer', ({ promptId, answer } = {}) => {
    const { room, member } = ctx();
    if (!room || !room.game) return;
    const err = room.game.answer(member.id, promptId, answer);
    if (err) fail(err);
  });

  socket.on('unready', () => {
    const { room, member } = ctx();
    if (!room || !room.game) return;
    const err = room.game.unready(member.id);
    if (err) fail(err);
  });

  socket.on('forgeAction', (action) => {
    const { room, member } = ctx();
    if (!room || !room.game) return;
    const err = room.game.forgeAction(member.id, action);
    if (err) fail(err);
  });

  socket.on('concede', () => { const { room, member } = ctx(); if (room && room.game) room.game.concede(member.id); });

  socket.on('forceConcede', ({ playerId } = {}) => {
    const { room, member } = ctx();
    if (!room || !room.game || room.hostId !== member.id) return fail('Only the host can do that.');
    const m = room.members.find((x) => x.id === playerId);
    if (!m || m.sockets.size > 0) return fail('You can only concede for a player who is disconnected.');
    room.game.concede(playerId);
  });

  socket.on('adjust', ({ playerId, life, veil } = {}) => {
    const { room, member } = ctx();
    if (!room || !room.game || room.hostId !== member.id) return fail('Only the host can fix the table.');
    room.game.adjust(member.name, playerId, Number(life), Number(veil));
  });

  socket.on('disconnect', () => {
    const { room, member } = ctx();
    conn.delete(socket.id);
    if (member) { member.sockets.delete(socket.id); if (room) { room.lastActive = Date.now(); scheduleBroadcast(room); } }
  });
});

// Forget rooms nobody has touched for 12 hours
setInterval(() => {
  const cutoff = Date.now() - 12 * 3600 * 1000;
  for (const [code, r] of rooms) if (r.lastActive < cutoff && r.members.every((m) => m.sockets.size === 0)) rooms.delete(code);
}, 3600 * 1000).unref();

server.listen(PORT, () => console.log(`Godsforge server running on http://localhost:${PORT}`));
