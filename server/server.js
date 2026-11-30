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

function lobbyView(room, me) {
  return {
    code: room.code, hostId: room.hostId, meId: me ? me.id : null,
    members: room.members.map((m) => ({ id: m.id, name: m.name, connected: m.sockets.size > 0 })),
    started: !!room.game, chat: room.chat.slice(-60),
  };
}
function broadcast(room) {
  for (const m of room.members) {
    const view = { lobby: lobbyView(room, m), game: room.game ? room.game.viewFor(m.id) : null };
    for (const sid of m.sockets) io.to(sid).emit('state', view);
  }
}
function startGame(room) {
  const seats = room.members.map((m) => ({ id: m.id, name: m.name }));
  room.game = new Game(seats, { onUpdate: () => scheduleBroadcast(room) });
  room.game.start();
  scheduleBroadcast(room);
}
function scheduleBroadcast(room) {
  if (room.bTimer) return;
  room.bTimer = setImmediate(() => { room.bTimer = null; broadcast(room); });
}

io.on('connection', (socket) => {
  let room = null; let member = null;
  const fail = (msg) => socket.emit('errorMsg', msg);
  const attach = (r, m) => {
    room = r; member = m; m.sockets.add(socket.id); r.lastActive = Date.now();
    socket.emit('joined', { code: r.code, token: m.token, id: m.id, name: m.name });
    scheduleBroadcast(r);
  };

  socket.on('create', ({ name } = {}) => {
    name = clean(name, 20); if (!name) return fail('Enter your name.');
    const code = newCode();
    const m = { id: rid(6), token: rid(16), name, sockets: new Set() };
    const r = { code, hostId: m.id, members: [m], game: null, chat: [], lastActive: Date.now() };
    rooms.set(code, r);
    attach(r, m);
  });

  socket.on('join', ({ code, name, token } = {}) => {
    const r = rooms.get(clean(code, 8).toUpperCase());
    if (!r) return fail('No game with that code. Check the code, or the server may have restarted.');
    if (token) {
      const m = r.members.find((x) => x.token === token);
      if (m) return attach(r, m);
    }
    name = clean(name, 20); if (!name) return fail('Enter your name.');
    if (r.game) return fail('That game has already started.');
    if (r.members.length >= 4) return fail('That game is full (4 players max).');
    if (r.members.some((x) => x.name.toLowerCase() === name.toLowerCase())) return fail('Someone in that game already has that name.');
    const m = { id: rid(6), token: rid(16), name, sockets: new Set() };
    r.members.push(m);
    attach(r, m);
  });

  socket.on('leaveLobby', () => {
    if (!room || room.game) return;
    room.members = room.members.filter((m) => m !== member);
    if (!room.members.length) rooms.delete(room.code);
    else if (room.hostId === member.id) room.hostId = room.members[0].id;
    const r = room; room = null; member = null;
    socket.emit('left');
    scheduleBroadcast(r);
  });

  socket.on('start', () => {
    if (!room || room.hostId !== member.id) return fail('Only the host can start.');
    if (room.game && !room.game.over && room.game.phase !== 'error') return fail('The game is already running.');
    if (room.members.length < 2) return fail('You need at least 2 players.');
    startGame(room);
  });

  socket.on('answer', ({ promptId, answer } = {}) => {
    if (!room || !room.game) return;
    const err = room.game.answer(member.id, promptId, answer);
    if (err) fail(err);
  });

  socket.on('forgeAction', (action) => {
    if (!room || !room.game) return;
    const err = room.game.forgeAction(member.id, action);
    if (err) fail(err);
  });

  socket.on('concede', () => { if (room && room.game) room.game.concede(member.id); });

  socket.on('adjust', ({ playerId, life, veil } = {}) => {
    if (!room || !room.game || room.hostId !== member.id) return fail('Only the host can fix the table.');
    room.game.adjust(member.name, playerId, Number(life), Number(veil));
  });

  socket.on('forceConcede', ({ playerId } = {}) => {
    if (!room || !room.game || room.hostId !== member.id) return fail('Only the host can do that.');
    const m = room.members.find((x) => x.id === playerId);
    if (!m || m.sockets.size > 0) return fail('You can only concede for a player who is disconnected.');
    room.game.concede(playerId);
  });

  socket.on('chat', (text) => {
    if (!room) return;
    text = clean(text, 300); if (!text) return;
    room.chat.push({ name: member.name, text, t: Date.now() });
    if (room.chat.length > 200) room.chat.shift();
    scheduleBroadcast(room);
  });

  socket.on('disconnect', () => {
    if (member) { member.sockets.delete(socket.id); if (room) { room.lastActive = Date.now(); scheduleBroadcast(room); } }
  });
});

// Forget rooms nobody has touched for 12 hours
setInterval(() => {
  const cutoff = Date.now() - 12 * 3600 * 1000;
  for (const [code, r] of rooms) if (r.lastActive < cutoff && r.members.every((m) => m.sockets.size === 0)) rooms.delete(code);
}, 3600 * 1000).unref();

server.listen(PORT, () => console.log(`Godforge server running on http://localhost:${PORT}`));
