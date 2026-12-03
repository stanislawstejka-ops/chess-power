import { legalMoves, PIECE_NAMES, rowOf, colOf } from '/shared/engine.js';

const GLYPHS = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙', s: '♙', l: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟', s: '♟', l: '♟' },
};
const NEW_PIECES = { s: { badge: 'S', cls: 'scout' }, l: { badge: 'L', cls: 'lancer' } };
const SESSION_KEY = 'chess.session';
const COLOR_NAME = { w: 'White', b: 'Black' };

const $ = (id) => document.getElementById(id);
const el = {
  connection: $('connection'),
  lobby: $('lobby'),
  game: $('game'),
  createBtn: $('create-btn'),
  joinForm: $('join-form'),
  codeInput: $('code-input'),
  lobbyError: $('lobby-error'),
  status: $('status'),
  board: $('board'),
  promo: $('promo'),
  promoChoices: $('promo-choices'),
  resignBtn: $('resign-btn'),
  newgameBtn: $('newgame-btn'),
  leaveBtn: $('leave-btn'),
  share: $('share'),
  shareCode: $('share-code'),
  shareLink: $('share-link'),
  moveList: $('move-list'),
};

// Client-side view of the game, always replaced by the server's authoritative state.
let view = null;        // last 'state' message from the server
let selected = null;    // selected board square index (0..63, in board coordinates)
let pendingPromo = null; // { from, to, options: [move, ...] }
let socket = null;
let reconnectTimer = null;

const board = () => view.state.board;
const myColor = () => view.color;

// ----- connection -----

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${proto}://${location.host}`);

  socket.addEventListener('open', () => {
    setConnection(true);
    // Rejoin the saved game (after a reload, phone sleep, or network drop).
    const saved = loadSession();
    if (saved) socket.send(JSON.stringify({ type: 'rejoin', ...saved }));
  });

  socket.addEventListener('message', (event) => handleServerMessage(JSON.parse(event.data)));

  socket.addEventListener('close', () => {
    setConnection(false);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 1500);
  });
}

function send(msg) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
  } else {
    showAlert('Not connected to the server. Reconnecting…');
  }
}

function setConnection(online) {
  el.connection.textContent = online ? 'online' : 'offline – reconnecting…';
  el.connection.className = `connection ${online ? 'online' : 'offline'}`;
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case 'joined':
      saveSession({ code: msg.code, color: msg.color, token: msg.token });
      showGame(msg);
      break;
    case 'state':
      view = msg;
      selected = null;
      pendingPromo = null;
      render();
      break;
    case 'presence':
      if (view) {
        view.opponentConnected = msg.connected;
        render();
      }
      break;
    case 'error':
      if (msg.message === 'Game not found') {
        // The saved seat no longer exists on the server (e.g. server restarted) – back to the lobby.
        clearSession();
        if (view) location.href = '/';
      }
      if (view) {
        showAlert(msg.message);
      } else {
        el.lobbyError.textContent = msg.message;
      }
      break;
  }
}

function showGame(msg) {
  view = msg;
  el.lobby.classList.add('hidden');
  el.game.classList.remove('hidden');
  el.lobbyError.textContent = '';
  history.replaceState(null, '', `/?code=${msg.code}`);
  render();
}

// ----- session persistence (so a phone that locks or drops network can rejoin) -----

// sessionStorage (not localStorage) so two tabs in the same browser are separate players.
function saveSession(session) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}
function loadSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}
function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

// ----- rendering -----

function render() {
  if (!view) return;
  const { state, status, color } = view;
  const flip = color === 'b';
  const legal = legalMoves(state);
  const targets = selected === null ? [] : legal.filter((m) => m.from === selected);
  const targetSquares = new Map(targets.map((m) => [m.to, m]));
  const kingInCheck = status.check ? state.board.findIndex((p) => p && p.t === 'k' && p.c === state.turn) : -1;

  el.board.innerHTML = '';
  for (let d = 0; d < 64; d++) {
    const sq = flip ? 63 - d : d;
    const piece = state.board[sq];
    const cell = document.createElement('div');
    const isLight = (rowOf(sq) + colOf(sq)) % 2 === 0;
    cell.className = `sq ${isLight ? 'light' : 'dark'}`;
    cell.dataset.sq = sq;
    if (state.last && (state.last.from === sq || state.last.to === sq)) cell.classList.add('last');
    if (sq === selected) cell.classList.add('selected');
    if (sq === kingInCheck) cell.classList.add('check');
    if (targetSquares.has(sq)) cell.classList.add(piece ? 'capture' : 'target');

    if (piece) {
      const span = document.createElement('span');
      span.className = `piece ${piece.c}`;
      span.textContent = GLYPHS[piece.c][piece.t];
      const newPiece = NEW_PIECES[piece.t];
      if (newPiece) {
        span.classList.add('new', newPiece.cls);
        span.dataset.badge = newPiece.badge;
        span.title = PIECE_NAMES[piece.t];
      } else {
        span.title = PIECE_NAMES[piece.t];
      }
      cell.appendChild(span);
    }

    // Coordinates on the edge squares of the visible board.
    const displayRow = Math.floor(d / 8);
    const displayCol = d % 8;
    if (displayCol === 0) addCoord(cell, 'rank', String(8 - rowOf(sq)));
    if (displayRow === 7) addCoord(cell, 'file', 'abcdefgh'[colOf(sq)]);

    cell.addEventListener('click', () => onSquareClick(sq));
    el.board.appendChild(cell);
  }

  renderStatus();
  renderControls();
  renderMoves();
  el.shareCode.textContent = view.code;
  el.shareLink.textContent = `${location.origin}/?code=${view.code}`;
  el.share.classList.toggle('hidden', !(myColor() === 'w' && !view.opponentConnected && view.moves.length === 0));
  el.promo.classList.add('hidden');
}

function addCoord(cell, kind, text) {
  const span = document.createElement('span');
  span.className = `coord ${kind}`;
  span.textContent = text;
  cell.appendChild(span);
}

function renderStatus() {
  const { status, state, opponentConnected } = view;
  const me = COLOR_NAME[myColor()];
  let text;
  let alert = false;

  if (status.over) {
    if (status.result === 'checkmate') text = `Checkmate! ${COLOR_NAME[status.winner]} wins.`;
    else if (status.result === 'stalemate') text = 'Stalemate – draw.';
    else if (status.result === 'draw') text = `Draw (${status.reason}).`;
    else if (status.result === 'resign') text = `${COLOR_NAME[status.winner]} wins by resignation.`;
  } else if (!opponentConnected && view.moves.length === 0 && myColor() === 'w') {
    text = 'Waiting for opponent to join…';
  } else if (!opponentConnected) {
    text = 'Opponent disconnected – waiting for them to return…';
    alert = true;
  } else if (state.turn === myColor()) {
    text = status.check ? 'Your turn – you are in check!' : 'Your turn';
    alert = status.check;
  } else {
    text = `${COLOR_NAME[state.turn]} to move${status.check ? ' (check)' : ''}`;
  }

  el.status.textContent = `You are ${me}. ${text}`;
  el.status.classList.toggle('alert', alert);
}

function renderControls() {
  const over = view.status.over;
  el.resignBtn.classList.toggle('hidden', over);
  el.newgameBtn.classList.toggle('hidden', !over);
}

function renderMoves() {
  if (view.moves.length === 0) {
    el.moveList.textContent = 'No moves yet.';
    return;
  }
  el.moveList.textContent = view.moves
    .map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m))
    .join('  ');
}

function showAlert(text) {
  el.status.textContent = text;
  el.status.classList.add('alert');
  clearTimeout(showAlert.timer);
  showAlert.timer = setTimeout(() => render(), 2500);
}

// ----- input -----

function onSquareClick(sq) {
  if (!view || view.status.over) return;
  if (view.state.turn !== myColor()) {
    showAlert('Please wait – it is not your turn.');
    return;
  }

  if (selected !== null) {
    const options = legalMoves(view.state).filter((m) => m.from === selected && m.to === sq);
    if (options.length > 0) {
      if (options[0].promo) showPromotion(options);
      else send({ type: 'move', from: selected, to: sq });
      return;
    }
  }

  const piece = board()[sq];
  selected = piece && piece.c === myColor() && selected !== sq ? sq : null;
  render();
}

function showPromotion(options) {
  el.promoChoices.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'promo-choices';
  for (const move of options) {
    const btn = document.createElement('button');
    btn.textContent = GLYPHS[myColor()][move.promo];
    btn.title = PIECE_NAMES[move.promo];
    btn.setAttribute('aria-label', `Promote to ${PIECE_NAMES[move.promo]}`);
    btn.addEventListener('click', () => {
      send({ type: 'move', from: move.from, to: move.to, promo: move.promo });
      el.promo.classList.add('hidden');
    });
    wrap.appendChild(btn);
  }
  el.promoChoices.appendChild(wrap);
  el.promo.classList.remove('hidden');
}

el.createBtn.addEventListener('click', () => send({ type: 'create' }));

el.joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  el.lobbyError.textContent = '';
  const code = el.codeInput.value.trim().toUpperCase();
  if (!code) {
    el.lobbyError.textContent = 'Enter the game code.';
    return;
  }
  send({ type: 'join', code });
});

el.resignBtn.addEventListener('click', () => {
  if (confirm('Resign this game?')) send({ type: 'resign' });
});
el.newgameBtn.addEventListener('click', () => send({ type: 'newgame' }));
el.leaveBtn.addEventListener('click', () => {
  clearSession();
  location.href = '/';
});

// Opening the shared link pre-fills the code.
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) el.codeInput.value = urlCode.toUpperCase();

connect();
