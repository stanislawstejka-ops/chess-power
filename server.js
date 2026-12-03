import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { initialState, applyMove, findLegalMove, gameStatus, sqName } from './shared/engine.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;

// room = { code, state, moves, over, seats: { w, b }, cleanupTimer }
// seat = { token, ws, taken } – ws is null while that player is disconnected (e.g. phone locked)
const rooms = new Map();

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  let filePath;
  if (pathname === '/') {
    filePath = path.join(ROOT, 'public', 'index.html');
  } else if (pathname.startsWith('/public/') || pathname.startsWith('/shared/')) {
    filePath = path.join(ROOT, pathname);
  } else {
    res.writeHead(404).end('Not found');
    return;
  }
  if (!filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

const wss = new WebSocketServer({ server });

function makeCode() {
  let code;
  do {
    code = Array.from(randomBytes(5), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
  } while (rooms.has(code));
  return code;
}

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function roomStatus(room) {
  if (room.over) return { over: true, ...room.over };
  return gameStatus(room.state);
}

function viewFor(room, color, type = 'state') {
  return {
    type,
    code: room.code,
    color,
    token: room.seats[color].token,
    state: room.state,
    status: roomStatus(room),
    moves: room.moves,
    opponentConnected: Boolean(room.seats[color === 'w' ? 'b' : 'w'].ws),
  };
}

function broadcast(room) {
  for (const color of ['w', 'b']) send(room.seats[color].ws, viewFor(room, color));
}

function setPresence(room, color, connected) {
  send(room.seats[color === 'w' ? 'b' : 'w'].ws, { type: 'presence', connected });
}

function seatWs(ws, room, color) {
  room.seats[color].ws = ws;
  ws.roomCode = room.code;
  ws.color = color;
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
}

function scheduleCleanup(room) {
  if (room.seats.w.ws || room.seats.b.ws) return;
  room.cleanupTimer = setTimeout(() => rooms.delete(room.code), EMPTY_ROOM_TTL_MS);
}

function handleMessage(ws, msg) {
  if (['create', 'join', 'rejoin'].includes(msg.type) && ws.roomCode) {
    return send(ws, { type: 'error', message: 'Already in a game' });
  }

  if (msg.type === 'create') {
    const room = {
      code: makeCode(),
      state: initialState(),
      moves: [],
      over: null,
      seats: {
        w: { token: randomUUID(), ws: null, taken: true },
        b: { token: randomUUID(), ws: null, taken: false },
      },
      cleanupTimer: null,
    };
    rooms.set(room.code, room);
    seatWs(ws, room, 'w');
    return send(ws, viewFor(room, 'w', 'joined'));
  }

  if (msg.type === 'join') {
    const room = rooms.get(String(msg.code || '').trim().toUpperCase());
    if (!room) return send(ws, { type: 'error', message: 'No game with that code' });
    if (room.seats.b.taken) return send(ws, { type: 'error', message: 'Game is full' });
    room.seats.b.taken = true;
    seatWs(ws, room, 'b');
    send(ws, viewFor(room, 'b', 'joined'));
    setPresence(room, 'b', true);
    return broadcast(room);
  }

  if (msg.type === 'rejoin') {
    const room = rooms.get(String(msg.code || ''));
    const color = msg.color === 'b' ? 'b' : 'w';
    const seat = room && room.seats[color];
    if (!seat || !seat.taken || seat.token !== msg.token) {
      return send(ws, { type: 'error', message: 'Game not found' });
    }
    if (seat.ws && seat.ws !== ws) seat.ws.close(); // stale connection from before the reconnect
    seatWs(ws, room, color);
    send(ws, viewFor(room, color, 'joined'));
    setPresence(room, color, true);
    return;
  }

  const room = ws.roomCode && rooms.get(ws.roomCode);
  if (!room) return send(ws, { type: 'error', message: 'Not in a game' });

  if (msg.type === 'move') {
    if (roomStatus(room).over) return send(ws, { type: 'error', message: 'Game is over' });
    if (room.state.turn !== ws.color) return send(ws, { type: 'error', message: 'Not your turn' });
    const move = findLegalMove(room.state, Number(msg.from), Number(msg.to), msg.promo);
    if (!move) return send(ws, { type: 'error', message: 'Illegal move' });
    room.state = applyMove(room.state, move);
    room.moves.push(sqName(move.from) + sqName(move.to) + (move.promo || ''));
    return broadcast(room);
  }

  if (msg.type === 'resign') {
    if (roomStatus(room).over) return;
    room.over = { result: 'resign', winner: ws.color === 'w' ? 'b' : 'w' };
    return broadcast(room);
  }

  if (msg.type === 'newgame') {
    if (!roomStatus(room).over) return send(ws, { type: 'error', message: 'Game is still running' });
    room.state = initialState();
    room.moves = [];
    room.over = null;
    return broadcast(room);
  }

  send(ws, { type: 'error', message: 'Unknown message' });
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return send(ws, { type: 'error', message: 'Bad message' });
    }
    handleMessage(ws, msg);
  });

  ws.on('close', () => {
    const room = ws.roomCode && rooms.get(ws.roomCode);
    if (!room || room.seats[ws.color].ws !== ws) return; // already replaced by a rejoin
    room.seats[ws.color].ws = null;
    setPresence(room, ws.color, false);
    scheduleCleanup(room);
  });
});

server.listen(PORT, () => {
  console.log(`Chess server running at http://localhost:${PORT}`);
});
