import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import {
  DEFAULT_ARMY, applyMove, armyCost, chooseBotMove, defaultLayout, findLegalMove, gameStatus,
  initialState, randomArmy, validateArmy, validateLayout, BUDGET, MAX_PIECES,
  chaosAfterMove, chooseBotChaosAction, initChaos, useChaos, GAMBLE_WHEEL_MS,
} from './engine.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};
const STATIC_FILES = new Set(['/index.html', '/engine.js']);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;
const BOT_DELAY_MS = 700;
const BOT_MODES = ['easy', 'medium', 'hard'];

// room = { code, phase: 'lobby' | 'playing', seats: { w, b }, state, over, botMode, botTimer, cleanupTimer }
// seat = { token, ws, taken, bot, army, layout, ready }
//   ws is null while a human is disconnected (e.g. phone locked); bot seats have no ws.
const rooms = new Map();

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const name = pathname === '/' ? '/index.html' : pathname;
  if (!STATIC_FILES.has(name)) {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const body = await readFile(path.join(ROOT, name));
    res.writeHead(200, { 'Content-Type': MIME[path.extname(name)] || 'application/octet-stream' });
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

function emptySeat() {
  return { token: randomUUID(), ws: null, taken: false, bot: false, army: [...DEFAULT_ARMY], layout: null, ready: false };
}

function botSeat() {
  return { token: null, ws: null, taken: true, bot: true, army: randomArmy(), layout: null, ready: true };
}

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function err(ws, message) {
  send(ws, { type: 'error', message });
}

function layoutFor(seat, color) {
  return seat.layout ?? defaultLayout(color, seat.army);
}

function roomStatus(room) {
  if (room.over) return { over: true, ...room.over };
  if (!room.state) return { over: false, check: false };
  return gameStatus(room.state);
}

function seatView(room, color) {
  const seat = room.seats[color];
  return {
    taken: seat.taken,
    bot: seat.bot,
    connected: seat.bot || Boolean(seat.ws),
    army: seat.army,
    cost: armyCost(seat.army),
    layout: layoutFor(seat, color),
    ready: seat.ready,
  };
}

function viewFor(room, color) {
  return {
    type: 'view',
    code: room.code,
    color,
    token: room.seats[color].token,
    phase: room.phase,
    budget: BUDGET,
    maxPieces: MAX_PIECES,
    botMode: room.botMode,
    botOwner: room.botOwner,
    chaosOn: room.chaosOn,
    seats: { w: seatView(room, 'w'), b: seatView(room, 'b') },
    state: room.state,
    status: roomStatus(room),
  };
}

function broadcast(room) {
  for (const color of ['w', 'b']) send(room.seats[color].ws, viewFor(room, color));
  broadcastLobbies();
}

// Lobbies that are waiting for player 2. Sent live to everyone who is not in a game.
function openLobbies() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.phase !== 'lobby' || room.seats.b.taken) continue;
    list.push({ code: room.code, hostCost: armyCost(room.seats.w.army), hostReady: room.seats.w.ready });
  }
  return list;
}

function broadcastLobbies() {
  const message = { type: 'lobbies', lobbies: openLobbies() };
  for (const client of wss.clients) {
    if (!client.roomCode) send(client, message);
  }
}

function setPresence(room, color, connected) {
  const other = room.seats[color === 'w' ? 'b' : 'w'];
  send(other.ws, { type: 'presence', connected });
}

function attachSeat(ws, room, color) {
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
  room.cleanupTimer = setTimeout(() => {
    clearTimeout(room.botTimer);
    rooms.delete(room.code);
    broadcastLobbies();
  }, EMPTY_ROOM_TTL_MS);
}

function startGame(room) {
  room.phase = 'playing';
  room.state = initialState({ w: layoutFor(room.seats.w, 'w'), b: layoutFor(room.seats.b, 'b') });
  if (room.chaosOn) room.state = initChaos(room.state);
  room.over = null;
  room.busyUntil = 0;
  broadcast(room);
  scheduleBotMove(room);
}

// Plays a move, then lets Chaos Mode (if on) react to it: events, items, banana peels.
function playMove(room, move) {
  const before = room.state;
  room.state = chaosAfterMove(before, applyMove(before, move), move);
}

// While the Gamble wheel spins nobody may move; the clients show the animation and the server enforces the wait.
function wheelBusy(room) {
  return Date.now() < (room.busyUntil ?? 0);
}

// If it is the bot's turn, play its move after a short pause so the human can see the last move.
function scheduleBotMove(room) {
  if (room.phase !== 'playing' || roomStatus(room).over) return;
  if (!room.seats[room.state.turn].bot) return;
  clearTimeout(room.botTimer);
  const delay = Math.max(BOT_DELAY_MS, (room.busyUntil ?? 0) - Date.now() + BOT_DELAY_MS);
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (room.phase !== 'playing' || roomStatus(room).over) return;
    // Chaos Mode: the bot may use an item or ability before its move.
    const botColor = room.state.turn;
    const action = chooseBotChaosAction(room.state);
    if (action) {
      const used = useChaos(room.state, botColor, action);
      if (used.state) {
        room.state = used.state;
        if (used.endsTurn) room.busyUntil = Date.now() + GAMBLE_WHEEL_MS + 300;
        broadcast(room);
        // An ability that used the bot's turn (Gamble) means it must not also move.
        if (room.state.turn !== botColor) return scheduleBotMove(room);
      }
    }
    const move = chooseBotMove(room.state, room.botMode);
    if (!move) return;
    playMove(room, move);
    broadcast(room);
    scheduleBotMove(room);
  }, delay);
}

function handleMessage(ws, msg) {
  if (['create', 'join', 'rejoin'].includes(msg.type) && ws.roomCode) {
    return err(ws, 'Already in a game');
  }

  if (msg.type === 'create') {
    const room = {
      code: makeCode(),
      phase: 'lobby',
      seats: { w: { ...emptySeat(), taken: true }, b: emptySeat() },
      state: null,
      over: null,
      botMode: 'medium',
      botOwner: null,
      chaosOn: false,
      busyUntil: 0,
      botTimer: null,
      cleanupTimer: null,
    };
    rooms.set(room.code, room);
    attachSeat(ws, room, 'w');
    return broadcast(room);
  }

  if (msg.type === 'join') {
    const room = rooms.get(String(msg.code || '').trim().toUpperCase());
    if (!room) return err(ws, 'No game with that code');
    if (room.phase !== 'lobby') return err(ws, 'Game already started');
    if (room.seats.b.taken) return err(ws, 'Lobby is full');
    room.seats.b = { ...room.seats.b, taken: true };
    attachSeat(ws, room, 'b');
    setPresence(room, 'b', true);
    return broadcast(room);
  }

  if (msg.type === 'rejoin') {
    const room = rooms.get(String(msg.code || '').trim().toUpperCase());
    const color = msg.color === 'b' ? 'b' : 'w';
    const seat = room && room.seats[color];
    if (!seat || !seat.taken || seat.bot || seat.token !== msg.token) return err(ws, 'Game not found');
    if (seat.ws && seat.ws !== ws) seat.ws.close(); // stale connection from before the reconnect
    attachSeat(ws, room, color);
    setPresence(room, color, true);
    return send(ws, viewFor(room, color));
  }

  const room = ws.roomCode && rooms.get(ws.roomCode);
  if (!room) return err(ws, 'Not in a game');
  const color = ws.color;
  const seat = room.seats[color];

  switch (msg.type) {
    case 'addBot': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      if (room.seats.b.taken) return err(ws, 'Player 2 seat is taken');
      room.seats.b = botSeat();
      room.botOwner = color;
      room.botMode = BOT_MODES.includes(msg.mode) ? msg.mode : room.botMode;
      return broadcast(room);
    }

    case 'removeBot': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      if (!room.seats.b.bot) return err(ws, 'No bot in this lobby');
      room.seats.b = emptySeat();
      room.botOwner = null;
      return broadcast(room);
    }

    case 'setBotMode': {
      if (!room.seats.b.bot) return err(ws, 'No bot in this lobby');
      if (!BOT_MODES.includes(msg.mode)) return err(ws, 'Unknown bot mode');
      room.botMode = msg.mode;
      return broadcast(room);
    }

    case 'setChaos': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      if (color !== 'w') return err(ws, 'Only the host can switch Chaos Mode');
      room.chaosOn = Boolean(msg.value);
      return broadcast(room);
    }

    case 'setArmy': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      // Players pick their own army; the player who added the bot also picks the bot's army.
      const targetColor = msg.seat === 'b' ? 'b' : color;
      if (targetColor !== color && !(room.seats.b.bot && room.botOwner === color)) {
        return err(ws, 'Only the player who added the bot can choose its pieces');
      }
      const target = room.seats[targetColor];
      const error = validateArmy(msg.army);
      if (error) return err(ws, error);
      target.army = msg.army;
      target.layout = null; // the layout belongs to the old army, so go back to the default layout
      if (!target.bot) target.ready = false;
      return broadcast(room);
    }

    case 'setLayout': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      if (msg.layout === null) {
        seat.layout = null;
      } else {
        const error = validateLayout(color, seat.army, msg.layout);
        if (error) return err(ws, error);
        seat.layout = msg.layout;
      }
      seat.ready = false;
      return broadcast(room);
    }

    case 'ready': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      if (validateArmy(seat.army)) return err(ws, 'Fix your army before you are ready');
      seat.ready = Boolean(msg.value);
      return broadcast(room);
    }

    case 'start': {
      if (room.phase !== 'lobby') return err(ws, 'Game already started');
      if (!room.seats.w.ready || !room.seats.b.ready) return err(ws, 'Both players must be ready');
      return startGame(room);
    }

    case 'move': {
      if (room.phase !== 'playing') return err(ws, 'Game has not started');
      if (roomStatus(room).over) return err(ws, 'Game is over');
      if (room.state.turn !== color) return err(ws, 'Not your turn');
      if (wheelBusy(room)) return err(ws, 'Wait for the wheel to stop.');
      const move = findLegalMove(room.state, Number(msg.from), Number(msg.to), msg.promo, Boolean(msg.tele), Boolean(msg.hp), Boolean(msg.jump), Boolean(msg.possess), Boolean(msg.leave), msg.hulkAction);
      if (!move) return err(ws, 'Illegal move');
      playMove(room, move);
      broadcast(room);
      return scheduleBotMove(room);
    }

    case 'chaos': {
      if (room.phase !== 'playing') return err(ws, 'Game has not started');
      if (roomStatus(room).over) return err(ws, 'Game is over');
      if (wheelBusy(room)) return err(ws, 'Wait for the wheel to stop.');
      const used = useChaos(room.state, color, msg);
      if (used.error) return err(ws, used.error);
      room.state = used.state;
      if (used.endsTurn) room.busyUntil = Date.now() + GAMBLE_WHEEL_MS + 300;
      broadcast(room);
      // Gamble uses the turn, so the bot (if it is next) has to be woken up.
      return scheduleBotMove(room);
    }

    case 'resign': {
      if (room.phase !== 'playing' || roomStatus(room).over) return;
      room.over = { result: 'resign', winner: color === 'w' ? 'b' : 'w' };
      return broadcast(room);
    }

    case 'newgame': {
      if (room.phase !== 'playing' || !roomStatus(room).over) return err(ws, 'Game is still running');
      clearTimeout(room.botTimer);
      room.botTimer = null;
      room.phase = 'lobby';
      room.state = null;
      room.over = null;
      room.busyUntil = 0;
      for (const c of ['w', 'b']) {
        const s = room.seats[c];
        if (s.bot) s.layout = null; // the bot keeps the army its owner picked
        else s.ready = false;
      }
      return broadcast(room);
    }

    default:
      return err(ws, 'Unknown message');
  }
}

wss.on('connection', (ws) => {
  send(ws, { type: 'lobbies', lobbies: openLobbies() });
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return err(ws, 'Bad message');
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
