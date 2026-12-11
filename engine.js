// Chess rules engine shared by the server (move validation, bot) and the browser client.
//
// Board: 64 squares, index 0 = a8 (top-left from White's view), index 63 = h1.
// Piece: { id, t: type, c: 'w' | 'b', hp }, or null for an empty square.
// Army: the non-King pieces a player picked in the lobby. The King is always present and costs 0.
// Layout: [[square, type], ...] including the King. It says where each piece starts the game.
//
// New pieces:
//   h Hopper     – steps 1 diagonally to an empty square; captures by jumping over exactly one piece diagonally.
//   c Chancellor – moves like a Rook and a Knight.
//   e Ranger     – moves like a Knight, or 1 square orthogonally.
//   a Catapult   – moves 1–2 squares orthogonally (empty squares); can also shoot an enemy exactly 2 squares
//                  away in a straight line without moving.
//   j Gojo       – moves 1 square in any direction (capturing enemies). Max one per army. After Gojo makes 2 moves,
//                  each turn he can use Hollow Purple instead of moving: he stays where he is and fires along any
//                  queen line, destroying every piece on that line up to the target square, including his own.
//                  Hollow Purple cannot destroy a King.
//   t Teleporter – moves like a Bishop; once per game it can teleport to any empty square instead.
//   d DID        – moves like a pawn but does not promote. While a DID is alive, its side's pawns can JUMP at enemies.

export const PIECE_NAMES = {
  k: 'King', q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight', p: 'Pawn',
  h: 'Hopper', c: 'Chancellor', e: 'Ranger', a: 'Catapult', j: 'Gojo', t: 'Teleporter', d: 'DID', m: 'Demon', u: 'Hulk',
};
// How each piece moves, and its ability if it has one (null = movement only).
export const PIECE_INFO = {
  k: { move: 'Moves 1 square in any direction. Checkmate ends the game.', ability: null },
  q: { move: 'Slides any number of squares straight or diagonally.', ability: null },
  r: { move: 'Slides any number of squares along a row or file.', ability: null },
  b: { move: 'Slides any number of squares diagonally.', ability: null },
  n: { move: 'Jumps in an L shape: 2 squares one way and 1 square sideways. Jumps over other pieces.', ability: null },
  p: { move: 'Moves 1 square forward (2 from its starting row). Captures 1 square diagonally forward. Promotes on the last row.', ability: 'While you have a DID, your Pawns can JUMP at enemy Pawns. Each Pawn recharges independently for two of your turns.' },
  h: { move: 'Steps 1 square diagonally to an empty square. Captures by jumping over exactly one piece diagonally to an enemy 2 squares away.', ability: null },
  c: { move: 'Moves like a Rook and a Knight combined.', ability: null },
  e: { move: 'Moves like a Knight, or 1 square up, down, left or right.', ability: null },
  a: { move: 'Moves 1 or 2 squares up, down, left or right to empty squares.', ability: 'Can shoot a non-King enemy exactly 2 squares away in a straight line without moving. A shot deals 1 damage.' },
  j: { move: 'Moves 1 square in any direction, to an empty square or capturing an enemy.', ability: 'Max one Gojo per army. After two normal moves Gojo can fire Hollow Purple along a queen line, destroying pieces on the line except Kings. After firing, he must make two more moves to recharge.' },
  t: { move: 'Slides any number of squares diagonally, like a Bishop.', ability: 'Once per game, instead of moving, it can teleport to any empty square.' },
  d: { move: 'Moves like a pawn: 1 square forward, or 2 from its starting row; captures 1 square diagonally forward. DID does not promote.', ability: 'While DID is on the board, all of its owner’s Pawns gain JUMP. DID has 3 HP.' },
  m: { move: 'Moves like a Pawn when unpossessed; otherwise moves like its vessel.', ability: 'Possesses enemy non-King pieces from anywhere, copying their movement and active abilities. Entering, leaving or switching consumes a turn.' },
  u: { move: 'In forms 0 and 1, moves like a King. In form 2, the entire 2×2 piece moves along rows and files.', ability: 'Evolves after every two allied piece deaths. In final form, smashes nearby enemies or jumps at distant enemies, and deals 2 damage to pieces beside its left and right sides.' },
};

export const COSTS = { p: 0.5, n: 2, b: 2, r: 2, q: 4, k: 0, h: 3, c: 5, e: 4, a: 4, j: 5, t: 4, d: 3, m: 3, u: 4 };
export const BUDGET = 30;
export const MAX_PIECES = 16;
export const MAX_PAWNS = 8;
export const MAX_GOJO = 1;
export const DEFAULT_ARMY = ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p', 'n', 'n', 'b', 'b', 'r', 'r', 'q'];

const PROMOTION_TYPES = ['q', 'r', 'b', 'n'];
const BACK_RANK = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
const KNIGHT_D = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const BISHOP_D = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_D = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export const rowOf = (i) => i >> 3;
export const colOf = (i) => i & 7;
const inside = (r, f) => r >= 0 && r < 8 && f >= 0 && f < 8;
const opponent = (c) => (c === 'w' ? 'b' : 'w');
const sameTypes = (a, b) => [...a].sort().join() === [...b].sort().join();

export const sqName = (i) => 'abcdefgh'[colOf(i)] + (8 - rowOf(i));
export const maxHpFor = (t) => (t === 'p' ? 2 : 3);

export function hasDid(board, color) {
  return board.some((piece) => piece && piece.t === 'd' && piece.c === color && !piece.demon);
}

const isShadow = (piece) => piece && piece.t === 'x';
export const rootSquare = (board, sq) => board[sq]?.t === 'v' ? board[sq].anchor : sq;
const pieceAt = (board, sq) => board[rootSquare(board, sq)];
const isPart = (piece) => piece && piece.t === 'v';
const hulkSquares = (anchor) => {
  const r = rowOf(anchor);
  const c = colOf(anchor);
  return r < 7 && c < 7 ? [anchor, anchor + 1, anchor + 8, anchor + 9] : null;
};
const canPossess = (piece, color) => piece && piece.c !== color && piece.t !== 'k'
  && piece.t !== 'm' && !piece.demon && !isShadow(piece) && !isPart(piece);

function removePiece(board, square, deaths) {
  square = rootSquare(board, square);
  const piece = board[square];
  if (!piece || isShadow(piece)) return;
  if (deaths) {
    deaths.push({ id: piece.id, c: piece.c });
    if (piece.demon) deaths.push({ id: piece.demon.id, c: piece.demon.c });
  }
  if (piece.t === 'u' && piece.form === 2) {
    for (const sq of hulkSquares(square)) {
      if (board[sq]?.id === piece.id) board[sq] = null;
    }
  }
  if (piece.demon && board[piece.demon.origin]?.shadowId === piece.demon.id) {
    board[piece.demon.origin] = null;
  }
  board[square] = null;
}

function placePiece(board, square, piece) {
  board[square] = piece;
  if (piece.t === 'u' && piece.form === 2) {
    for (const sq of hulkSquares(square).slice(1)) board[sq] = { t: 'v', c: piece.c, id: piece.id, anchor: square };
  }
}

function movePiece(board, from, to) {
  const piece = board[from];
  if (piece.t === 'u' && piece.form === 2) {
    for (const sq of hulkSquares(from)) board[sq] = null;
  } else {
    board[from] = null;
  }
  placePiece(board, to, piece);
}

function tryPush(board, square, dr, df, reserved, effects) {
  const copy = board.slice();
  const pushed = [];
  const moving = new Set();
  function push(sq) {
    sq = rootSquare(copy, sq);
    const piece = copy[sq];
    if (!piece || isShadow(piece) || moving.has(piece.id)) return false;
    const row = rowOf(sq) + dr;
    const col = colOf(sq) + df;
    if (!inside(row, col)) return false;
    const to = row * 8 + col;
    const dest = piece.t === 'u' && piece.form === 2 ? hulkSquares(to) : [to];
    if (!dest || dest.some((s) => reserved.has(s))) return false;
    moving.add(piece.id);
    const blockers = [...new Set(dest.filter((s) => copy[s] && copy[s].id !== piece.id).map((s) => rootSquare(copy, s)))];
    for (const blocker of blockers) {
      if (!push(blocker)) return false;
    }
    moving.delete(piece.id);
    movePiece(copy, sq, to);
    pushed.push({ type: 'push', from: sq, to, king: piece.t === 'k', color: piece.c });
    return true;
  }
  if (!push(square)) return false;
  for (let i = 0; i < 64; i++) board[i] = copy[i];
  effects.push(...pushed);
  return true;
}

function hulkFootprints(square) {
  const row = rowOf(square);
  const col = colOf(square);
  const candidates = [];
  for (const dr of [-1, 0]) {
    for (const df of [-1, 0]) {
      if (inside(row + dr, col + df)) {
        const anchor = (row + dr) * 8 + col + df;
        if (hulkSquares(anchor)) candidates.push(anchor);
      }
    }
  }
  return candidates;
}

function expandHulk(board, from, destination, effects, deaths, protectedId = null) {
  const hulk = board[from];
  const choices = [];
  for (const anchor of hulkFootprints(destination)) {
    const squares = hulkSquares(anchor);
    const roots = [...new Set(squares.filter((sq) => board[sq] && board[sq].id !== hulk.id).map((sq) => rootSquare(board, sq)))];
    if (roots.some((sq) => isShadow(board[sq]) || board[sq].id === protectedId)) continue;
    const copy = board.slice();
    const localEffects = [];
    const localDeaths = [];
    const reserved = new Set(squares);
    let valid = true;
    for (const sq of roots) {
      if (!copy[sq]) continue;
      if (copy[sq].t === 'k') {
        const awayR = Math.sign(rowOf(sq) - (rowOf(anchor) + 0.5));
        const awayF = Math.sign(colOf(sq) - (colOf(anchor) + 0.5));
        const directions = [[awayR, awayF], ...KING_D.filter(([dr, df]) => dr !== awayR || df !== awayF)];
        if (!directions.some(([dr, df]) => tryPush(copy, sq, dr, df, reserved, localEffects))) {
          valid = false;
          break;
        }
      } else {
        localEffects.push({ type: 'destroy', square: sq });
        removePiece(copy, sq, localDeaths);
      }
    }
    if (!valid) continue;
    if (hulk.form === 2) {
      for (const sq of hulkSquares(from)) copy[sq] = null;
    } else {
      copy[from] = null;
    }
    placePiece(copy, anchor, { ...hulk, form: 2 });
    choices.push({ copy, anchor, effects: localEffects, deaths: localDeaths });
  }
  choices.sort((a, b) => a.deaths.length - b.deaths.length || a.effects.length - b.effects.length || a.anchor - b.anchor);
  if (!choices.length) return null;
  const best = choices[0];
  for (let i = 0; i < 64; i++) board[i] = best.copy[i];
  effects.push(...best.effects);
  deaths.push(...best.deaths);
  return best.anchor;
}

function damagePiece(board, square, amount, effects, deaths) {
  square = rootSquare(board, square);
  const piece = board[square];
  if (!piece || isShadow(piece) || piece.t === 'k') return;
  const hp = piece.hp - amount;
  effects.push({ type: 'damage', square, amount, pieceId: piece.id });
  if (hp <= 0) removePiece(board, square, deaths);
  else board[square] = { ...piece, hp };
}

function hulkSideSquares(anchor) {
  const row = rowOf(anchor);
  const col = colOf(anchor);
  const sides = [];
  for (const dr of [0, 1]) {
    for (const df of [-1, 2]) {
      if (inside(row + dr, col + df)) sides.push({ sq: (row + dr) * 8 + col + df, dir: Math.sign(df) });
    }
  }
  return sides;
}

function hulkArea(board, anchor, effects, deaths, alreadyDamaged = new Set()) {
  const hulk = board[anchor];
  if (!hulk || hulk.t !== 'u' || hulk.form !== 2) return;
  const roots = new Map();
  for (const { sq, dir } of hulkSideSquares(anchor)) {
    const root = rootSquare(board, sq);
    if (board[root] && !isShadow(board[root])) roots.set(root, dir);
  }
  const kings = [];
  for (const [sq, dir] of roots) {
    if (board[sq]?.t === 'k') kings.push({ sq, dir });
    else if (board[sq] && !alreadyDamaged.has(board[sq].id)) damagePiece(board, sq, 2, effects, deaths);
  }
  const reserved = new Set(hulkSquares(anchor));
  for (const { sq, dir } of kings) {
    tryPush(board, sq, 0, dir, reserved, effects);
  }
}

function evolveHulks(board, deaths, effects) {
  const processed = new Set();
  let nextDeath = 0;
  while (true) {
    while (nextDeath < deaths.length) {
      const death = deaths[nextDeath++];
      if (processed.has(death.id)) continue;
      processed.add(death.id);
      for (let sq = 0; sq < board.length; sq++) {
        const piece = board[sq];
        if (piece?.t !== 'u' || piece.c !== death.c) continue;
        const hulk = { ...piece, losses: (piece.losses || 0) + 1 };
        if (hulk.losses >= 2 && hulk.form === 0) {
          hulk.form = 1;
          effects.push({ type: 'evolve', square: sq, form: 1 });
        }
        board[sq] = hulk;
      }
    }
    let evolved = false;
    for (let sq = 0; sq < board.length; sq++) {
      const hulk = board[sq];
      if (hulk?.t !== 'u' || hulk.form !== 1 || hulk.losses < 4) continue;
      const anchor = expandHulk(board, sq, sq, effects, deaths);
      if (anchor !== null) {
        effects.push({ type: 'evolve', square: anchor, form: 2 });
        hulkArea(board, anchor, effects, deaths);
        evolved = true;
        break;
      }
    }
    if (!evolved) break;
  }
}

function hulkSmash(board, from, to, effects, deaths) {
  const target = pieceAt(board, to);
  if (!target || target.t === 'k') return false;
  effects.push({ type: 'smash', from, to });
  removePiece(board, to, deaths);
  const handled = new Set();
  for (const { sq, dir } of hulkSideSquares(from)) {
    const root = rootSquare(board, sq);
    const piece = board[root];
    if (!piece || isShadow(piece) || handled.has(piece.id)) continue;
    handled.add(piece.id);
    if (piece.t !== 'k') damagePiece(board, root, 2, effects, deaths);
    if (!board[root]) continue;
    const copy = board.slice();
    const pushed = [];
    if (tryPush(copy, root, 0, dir, new Set(hulkSquares(from)), pushed)) {
      const current = copy.findIndex((p) => p?.id === piece.id && !isPart(p));
      if (current >= 0 && tryPush(copy, current, 0, dir, new Set(hulkSquares(from)), pushed)) {
        for (let i = 0; i < 64; i++) board[i] = copy[i];
        effects.push(...pushed);
        continue;
      }
    }
    tryPush(board, root, 0, dir, new Set(hulkSquares(from)), effects);
  }
  return true;
}

export function armyCost(army) {
  return army.reduce((sum, t) => sum + COSTS[t], 0);
}

// Returns an error message, or null when the army is allowed.
export function validateArmy(army) {
  if (!Array.isArray(army) || army.some((t) => t === 'k' || !(t in COSTS))) return 'Choose pieces from the list';
  if (army.length + 1 > MAX_PIECES) return `Max ${MAX_PIECES} pieces`;
  if (armyCost(army) > BUDGET) return `Over the ${BUDGET}-point budget`;
  if (army.filter((t) => t === 'q').length !== 1) return 'You need exactly one Queen';
  if (army.filter((t) => t === 'p').length > MAX_PAWNS) return `Max ${MAX_PAWNS} pawns`;
  if (army.filter((t) => t === 'j').length > MAX_GOJO) return 'Only one Gojo per army';
  return null;
}

// Returns an error message, or null when the layout is allowed for this colour and army.
export function validateLayout(color, army, layout) {
  if (!Array.isArray(layout)) return 'Invalid layout';
  const [lo, hi] = color === 'w' ? [48, 63] : [0, 15];
  const pawnLo = color === 'w' ? 48 : 8;
  const seen = new Set();
  for (const entry of layout) {
    if (!Array.isArray(entry) || entry.length !== 2) return 'Invalid layout';
    const [sq, t] = entry;
    if (!Number.isInteger(sq) || sq < lo || sq > hi) return 'Pieces must stay on your two rows';
    if (!(t in COSTS)) return 'Unknown piece';
    if (seen.has(sq)) return 'Two pieces on one square';
    if (t === 'p' && (sq < pawnLo || sq >= pawnLo + 8)) return 'Pawns must stay on the second row';
    seen.add(sq);
  }
  if (!sameTypes(layout.map(([, t]) => t), [...army, 'k'])) return 'Layout must use exactly your pieces';
  return null;
}

// Standard-looking start: each piece on its usual back-rank square, with overflow DID placed there too.
export function defaultLayout(color, army) {
  const home = color === 'w' ? 56 : 0;
  const pawnRow = color === 'w' ? 48 : 8;
  const layout = [];
  const usedBack = Array(8).fill(false);
  const overflow = [];
  for (const t of [...army, 'k']) {
    if (t === 'p' || t === 'd') continue;
    let f = BACK_RANK.findIndex((bt, i) => bt === t && !usedBack[i]);
    if (f < 0) f = usedBack.findIndex((u) => !u);
    if (f < 0) {
      overflow.push(t);
      continue;
    }
    usedBack[f] = true;
    layout.push([home + f, t]);
  }
  const pawnLike = army.filter((t) => t === 'p' || t === 'd');
  const pawnRowPieces = pawnLike.slice(0, 8);
  pawnRowPieces.forEach((t, i) => layout.push([pawnRow + i, t]));
  for (const t of pawnLike.slice(8)) {
    const f = usedBack.findIndex((used) => !used);
    if (f < 0) {
      overflow.push(t);
      continue;
    }
    usedBack[f] = true;
    layout.push([home + f, t]);
  }
  overflow.forEach((t, i) => layout.push([pawnRow + pawnRowPieces.length + i, t]));
  return layout;
}

// layouts = { w: [[sq, type], ...], b: [[sq, type], ...] }
export function initialState(layouts) {
  const board = Array(64).fill(null);
  let nextPieceId = 1;
  for (const c of ['w', 'b']) {
    for (const [sq, t] of layouts[c]) {
      board[sq] = { id: nextPieceId++, t, c, hp: maxHpFor(t), ...(t === 'u' ? { form: 0, losses: 0 } : {}) };
    }
  }
  const castling = { w: { k: false, q: false }, b: { k: false, q: false } };
  for (const c of ['w', 'b']) {
    const home = c === 'w' ? 60 : 4;
    const own = (sq, t) => board[sq] && board[sq].t === t && board[sq].c === c;
    if (!own(home, 'k')) continue;
    castling[c].k = own(home + 3, 'r');
    castling[c].q = own(home - 4, 'r');
  }
  return {
    board,
    turn: 'w',
    castling,
    ep: null,
    halfmove: 0,
    fullmove: 1,
    last: null,
    teleported: { w: false, b: false }, // each side may teleport once per game
    gojo: { w: 0, b: 0 },               // moves made by each side's Gojo (Hollow Purple unlocks at 2)
    turnCount: { w: 0, b: 0 },
    pendingKingBonus: { w: false, b: false },
    bonusTurn: null,
    sequence: 0,
    chaos: null,                        // set by initChaos() when Chaos Mode is on
  };
}

// Does the piece p standing on `from` attack square `to`? (Used for check and castling safety.)
function attacks(board, from, p, to) {
  const r = rowOf(from);
  const f = colOf(from);
  const dr = rowOf(to) - r;
  const df = colOf(to) - f;
  const adjacent = Math.max(Math.abs(dr), Math.abs(df)) === 1;
  const knight = (Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2);
  if (p.t === 'm') return dr === (p.c === 'w' ? -1 : 1) && Math.abs(df) === 1;
  switch (p.t) {
    case 'p': case 'd': return dr === (p.c === 'w' ? -1 : 1) && Math.abs(df) === 1;
    case 'n': return knight;
    case 'k': return adjacent;
    case 'j': return adjacent;
    case 'u': return p.form < 2 && adjacent;
    case 'e': return knight || (adjacent && (dr === 0 || df === 0));
    case 'c': return knight || rayReaches(board, from, ROOK_D, to);
    case 'b': case 't': return rayReaches(board, from, BISHOP_D, to);
    case 'r': return rayReaches(board, from, ROOK_D, to);
    case 'q': return rayReaches(board, from, [...BISHOP_D, ...ROOK_D], to);
    case 'h': return Math.abs(dr) === 2 && Math.abs(df) === 2 && Boolean(board[(r + dr / 2) * 8 + f + df / 2]);
    case 'a': return false;
    default: return false;
  }
}

// True when a slider starting at `from` reaches `to` along one of the directions.
function rayReaches(board, from, dirs, to) {
  const r = rowOf(from);
  const f = colOf(from);
  for (const [dr, df] of dirs) {
    let nr = r + dr;
    let nf = f + df;
    while (inside(nr, nf)) {
      const idx = nr * 8 + nf;
      if (idx === to) return true;
      if (board[idx]) break;
      nr += dr;
      nf += df;
    }
  }
  return false;
}

export function isAttacked(board, sq, by) {
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && !isPart(p) && p.c === by && attacks(board, i, p, sq)) return true;
  }
  return false;
}

export function inCheck(board, color) {
  const king = board.findIndex((p) => p && p.t === 'k' && p.c === color);
  if (king < 0) return false;
  return isAttacked(board, king, opponent(color));
}

// Adds moves for sliding pieces along dirs until a blocker (capture allowed only if it is an enemy).
function slideMoves(board, from, dirs, enemy, moves) {
  const r = rowOf(from);
  const f = colOf(from);
  for (const [dr, df] of dirs) {
    let nr = r + dr;
    let nf = f + df;
    while (inside(nr, nf)) {
      const to = nr * 8 + nf;
      const target = pieceAt(board, to);
      if (target) {
        if (target.c === enemy && target.t !== 'k' && !isShadow(target)) moves.push({ from, to });
        break;
      }
      moves.push({ from, to });
      nr += dr;
      nf += df;
    }
  }
}

// Pseudo-legal moves: follow piece movement rules but ignore whether our own king is left in check.
function pseudoMoves(st, color) {
  const { board } = st;
  const enemy = opponent(color);
  const fwd = color === 'w' ? -1 : 1;
  const homeRow = color === 'w' ? 6 : 1;
  const lastRow = color === 'w' ? 0 : 7;
  const moves = [];

  for (let from = 0; from < 64; from++) {
    const p = board[from];
    if (!p || isPart(p) || isShadow(p) || p.c !== color) continue;
    const r = rowOf(from);
    const f = colOf(from);
    const canLand = (to) => {
      const target = pieceAt(board, to);
      return !target || (target.c === enemy && target.t !== 'k' && !isShadow(target));
    };
    const stepTo = (dr, df) => (inside(r + dr, f + df) ? (r + dr) * 8 + f + df : -1);

    if (p.t === 'm' || p.demon) {
      for (let to = 0; to < 64; to++) {
        if (canPossess(board[to], color)) moves.push({ from, to, possess: true });
      }
      if (p.demon) moves.push({ from, to: p.demon.origin, leave: true });
    }

    if (p.t === 'p' || p.t === 'd' || p.t === 'm') {
      const addPawnMove = (to) => {
        if (p.t === 'p' && rowOf(to) === lastRow) {
          for (const promo of PROMOTION_TYPES) moves.push({ from, to, promo });
        } else {
          moves.push({ from, to });
        }
      };

      const r1 = r + fwd;
      if (inside(r1, f) && !board[r1 * 8 + f]) {
        addPawnMove(r1 * 8 + f);
        const r2 = r + 2 * fwd;
        if (r === homeRow && !board[r2 * 8 + f]) addPawnMove(r2 * 8 + f);
      }
      for (const df of [-1, 1]) {
        if (!inside(r1, f + df)) continue;
        const to = r1 * 8 + f + df;
        const target = pieceAt(board, to);
        if ((target && target.c === enemy && target.t !== 'k' && !isShadow(target)) || (!target && to === st.ep)) addPawnMove(to);
      }
      if (p.t === 'p' && !p.demon && hasDid(board, color)
        && (p.jumpReadyAt ?? 0) <= (st.turnCount?.[color] ?? 0)) {
        for (let to = 0; to < 64; to++) {
          if (board[to] && board[to].c === enemy && board[to].t === 'p' && !board[to].demon) moves.push({ from, to, jump: true });
        }
      }
      continue;
    }

    if (p.t === 'k' || p.t === 'n' || p.t === 'e' || p.t === 'c') {
      const deltas = p.t === 'k' ? KING_D : KNIGHT_D;
      for (const [dr, df] of deltas) {
        const to = stepTo(dr, df);
        if (to >= 0 && canLand(to)) moves.push({ from, to });
      }
    }

    if (p.t === 'e') {
      for (const [dr, df] of ROOK_D) {
        const to = stepTo(dr, df);
        if (to >= 0 && canLand(to)) moves.push({ from, to });
      }
    }

    if (p.t === 'c') slideMoves(board, from, ROOK_D, enemy, moves);

    if (p.t === 'b' || p.t === 'r' || p.t === 'q') {
      const dirs = p.t === 'b' ? BISHOP_D : p.t === 'r' ? ROOK_D : [...BISHOP_D, ...ROOK_D];
      slideMoves(board, from, dirs, enemy, moves);
    }

    if (p.t === 't') {
      slideMoves(board, from, BISHOP_D, enemy, moves);
      if (!st.teleported[color]) {
        for (let to = 0; to < 64; to++) {
          if (!board[to]) moves.push({ from, to, tele: true });
        }
      }
    }

    if (p.t === 'j') {
      for (const [dr, df] of KING_D) {
        const to = stepTo(dr, df);
        if (to >= 0 && canLand(to)) moves.push({ from, to });
      }
      if ((p.demon ? p.demon.gojo : st.gojo[color]) >= 2) {
        for (const [dr, df] of [...BISHOP_D, ...ROOK_D]) {
          let nr = r + dr;
          let nf = f + df;
          let hit = false; // only lines that destroy at least one piece are useful targets
          while (inside(nr, nf)) {
            const to = nr * 8 + nf;
            // Hollow Purple cannot destroy a King, so the line ends before one.
            if (pieceAt(board, to)?.t === 'k') break;
            if (board[to] && !isShadow(board[to])) hit = true;
            if (hit) moves.push({ from, to, hp: true });
            nr += dr;
            nf += df;
          }
        }
      }
    }

    if (p.t === 'u') {
      if (p.form < 2) {
        for (const [dr, df] of KING_D) {
          const to = stepTo(dr, df);
          if (to >= 0 && canLand(to)) moves.push({ from, to });
        }
      } else {
        for (const [dr, df] of ROOK_D) {
          for (let distance = 1; distance < 8; distance++) {
            const to = stepTo(dr * distance, df * distance);
            const footprint = to >= 0 ? hulkSquares(to) : null;
            if (!footprint || footprint.some((sq) => board[sq] && board[sq].id !== p.id)) break;
            moves.push({ from, to });
          }
          for (let lane = 0; lane < 2; lane++) {
            for (let distance = 1; distance < 8; distance++) {
              const row = r + (dr > 0 ? 1 : 0) + dr * distance + (df ? lane : 0);
              const col = f + (df > 0 ? 1 : 0) + df * distance + (dr ? lane : 0);
              if (!inside(row, col)) break;
              const to = row * 8 + col;
              const target = pieceAt(board, to);
              if (target && target.c === enemy && target.t !== 'k' && !isShadow(target)) {
                moves.push({ from, to, hulkSmash: distance <= 2, hulkJump: distance > 2, dr, df });
              }
            }
          }
        }
      }
    }

    if (p.t === 'h') {
      for (const [dr, df] of BISHOP_D) {
        const one = stepTo(dr, df);
        if (one >= 0 && !board[one]) moves.push({ from, to: one });
        // Jump over exactly one piece (any colour) to capture an enemy two squares away.
        if (inside(r + 2 * dr, f + 2 * df)) {
          const two = (r + 2 * dr) * 8 + f + 2 * df;
          const target = pieceAt(board, two);
          if (board[one] && target && target.c === enemy && target.t !== 'k' && !isShadow(target)) moves.push({ from, to: two });
        }
      }
    }

    if (p.t === 'a') {
      for (const [dr, df] of ROOK_D) {
        const one = stepTo(dr, df);
        if (one < 0) continue;
        if (!board[one]) {
          moves.push({ from, to: one });
          const two = inside(r + 2 * dr, f + 2 * df) ? (r + 2 * dr) * 8 + f + 2 * df : -1;
          if (two >= 0 && !board[two]) moves.push({ from, to: two });
        }
        // Shoot an enemy exactly two squares away; the Catapult stays where it is.
        const shot = inside(r + 2 * dr, f + 2 * df) ? (r + 2 * dr) * 8 + f + 2 * df : -1;
        const target = shot >= 0 ? pieceAt(board, shot) : null;
        if (target && target.c === enemy && target.t !== 'k' && !isShadow(target)) moves.push({ from, to: shot, shot: true });
      }
    }

    if (p.t === 'k' && st.castling[color]) {
      const rights = st.castling[color];
      const homeSq = color === 'w' ? 60 : 4;
      const rook = (sq) => board[sq] && board[sq].t === 'r' && board[sq].c === color;
      if (from === homeSq && !isAttacked(board, from, enemy)) {
        if (rights.k && rook(from + 3) && !board[from + 1] && !board[from + 2]
          && !isAttacked(board, from + 1, enemy) && !isAttacked(board, from + 2, enemy)) {
          moves.push({ from, to: from + 2 });
        }
        if (rights.q && rook(from - 4) && !board[from - 1] && !board[from - 2] && !board[from - 3]
          && !isAttacked(board, from - 1, enemy) && !isAttacked(board, from - 2, enemy)) {
          moves.push({ from, to: from - 2 });
        }
      }
    }
  }
  return moves;
}

export function applyMove(st, m) {
  const board = st.board.slice();
  const p = board[m.from];
  const target = pieceAt(board, m.to);
  const captured = target && target.id !== p.id && !isShadow(target) ? target : null;
  const teleported = { ...st.teleported };
  const turnCount = { ...(st.turnCount || { w: 0, b: 0 }) };
  const gojo = { ...st.gojo };
  const effects = [];
  const deaths = [];

  if (m.possess || m.leave) {
    let demon;
    if (p.demon) {
      demon = { ...p.demon };
      const { demon: unused, ...host } = p;
      placePiece(board, m.from, { ...host, c: demon.hostColor });
      if (p.t === 'j') gojo[demon.hostColor] = demon.gojo;
    } else {
      demon = { id: p.id, c: p.c, hp: p.hp, origin: m.from };
      board[m.from] = { t: 'x', c: p.c, shadowId: p.id };
    }

    if (m.leave) {
      board[demon.origin] = { id: demon.id, t: 'm', c: demon.c, hp: demon.hp };
    } else {
      const host = board[m.to];
      placePiece(board, m.to, {
        ...host,
        c: demon.c,
        demon: { ...demon, hostColor: host.c, gojo: host.t === 'j' ? gojo[host.c] : 0 },
      });
    }
  } else if (m.hulkJump) {
    const target = pieceAt(board, m.to);
    if (!target || target.t === 'k') return null;
    const targetRoot = rootSquare(board, m.to);
    const pushedRow = rowOf(targetRoot) + m.dr;
    const pushedCol = colOf(targetRoot) + m.df;
    if (!inside(pushedRow, pushedCol)
      || (target.t === 'u' && target.form === 2 && !hulkSquares(pushedRow * 8 + pushedCol))) return null;
    const targetId = target.id;
    damagePiece(board, m.to, 2, effects, deaths);
    const targetSq = board.findIndex((piece) => piece?.id === targetId && !isPart(piece));
    if (targetSq >= 0 && !tryPush(board, targetSq, m.dr, m.df, new Set(), effects)) return null;
    const anchor = expandHulk(board, m.from, m.to, effects, deaths, targetSq >= 0 ? targetId : null);
    if (anchor === null) return null;
    effects.push({ type: 'hulkJump', from: m.from, to: anchor, target: m.to });
  } else if (m.hulkSmash) {
    if (!hulkSmash(board, m.from, m.to, effects, deaths)) return null;
  } else if (m.jump) {
    board[m.from] = { ...p, jumpReadyAt: (turnCount[p.c] ?? 0) + 3 };
    const target = board[m.to];
    if (target) {
      const hp = (target.hp ?? maxHpFor(target.t)) - 1;
      if (hp > 0) board[m.to] = { ...target, hp };
      else removePiece(board, m.to, deaths);
    }
  } else if (m.hp) {
    // Hollow Purple: Gojo stays on his square; every piece on the line up to and including the target square is destroyed.
    const step = Math.sign(rowOf(m.to) - rowOf(m.from)) * 8 + Math.sign(colOf(m.to) - colOf(m.from));
    for (let s = m.from + step; ; s += step) {
      removePiece(board, s, deaths);
      if (s === m.to) break;
    }
  } else if (m.shot) {
    // Catapult shots deal one hit of damage; the Catapult stays on its square.
    const target = pieceAt(board, m.to);
    if (target && target.t !== 'k') {
      const hp = (target.hp ?? maxHpFor(target.t)) - 1;
      if (hp > 0) board[rootSquare(board, m.to)] = { ...target, hp };
      else removePiece(board, m.to, deaths);
    }
  } else if (p.t === 'u' && p.form === 2) {
    movePiece(board, m.from, m.to);
  } else {
    board[m.from] = null;

    if ((p.t === 'p' || p.t === 'd' || p.t === 'm') && m.to === st.ep && !captured) {
      // En passant: the captured pawn sits directly behind the target square.
      removePiece(board, m.to + (p.c === 'w' ? 8 : -8), deaths);
    }

    if (captured) removePiece(board, m.to, deaths);
    placePiece(board, m.to, m.promo ? { ...p, t: m.promo, hp: maxHpFor(m.promo) } : p);
    if (m.tele) teleported[p.c] = true;

    if (p.t === 'k' && Math.abs(m.to - m.from) === 2) {
      if (m.to > m.from) {
        board[m.from + 1] = board[m.from + 3];
        board[m.from + 3] = null;
      } else {
        board[m.from - 1] = board[m.from - 4];
        board[m.from - 4] = null;
      }
    }
  }

  if (p.t === 'u' && p.form === 2 && !m.possess && !m.leave && !m.hulkSmash) {
    const anchor = board.findIndex((piece) => piece?.t === 'u' && piece.id === p.id);
    const alreadyDamaged = new Set(effects.filter((effect) => effect.type === 'damage').map((effect) => effect.pieceId));
    if (anchor >= 0) hulkArea(board, anchor, effects, deaths, alreadyDamaged);
  }
  evolveHulks(board, deaths, effects);

  const castling = { w: { ...st.castling.w }, b: { ...st.castling.b } };
  if (p.t === 'k') {
    castling[p.c].k = false;
    castling[p.c].q = false;
  }
  for (const effect of effects) {
    if (effect.type === 'push' && effect.king) {
      castling[effect.color].k = false;
      castling[effect.color].q = false;
    }
  }
  const corners = [[0, 'b', 'q'], [7, 'b', 'k'], [56, 'w', 'q'], [63, 'w', 'k']];
  for (const [sq, owner, side] of corners) {
    if (m.from === sq || m.to === sq) castling[owner][side] = false;
    // A rook destroyed by Hollow Purple also removes the castling right.
    if (!(board[sq] && board[sq].t === 'r' && board[sq].c === owner)) castling[owner][side] = false;
  }

  if (p.t === 'j' && !m.possess && !m.leave) {
    if (p.demon) {
      const square = m.hp ? m.from : m.to;
      if (board[square]?.demon?.id === p.demon.id) {
        board[square] = { ...board[square], demon: { ...p.demon, gojo: m.hp ? 0 : Math.min(2, p.demon.gojo + 1) } };
      }
    } else {
      gojo[p.c] = m.hp ? 0 : Math.min(2, gojo[p.c] + 1);
    }
  }

  const ep = !m.shot && !m.hp && !m.jump && !m.possess && !m.leave
    && (p.t === 'p' || p.t === 'm') && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : null;
  const resetsHalfmove = p.t === 'p' || p.t === 'd' || Boolean(captured) || Boolean(m.shot) || Boolean(m.hp) || Boolean(m.jump)
    || deaths.length > 0 || effects.some((effect) => effect.type === 'damage');
  const pendingKingBonus = { ...(st.pendingKingBonus || { w: false, b: false }) };
  for (const effect of effects) {
    if (effect.type === 'push' && effect.king) pendingKingBonus[effect.color] = true;
  }
  const bonus = st.bonusTurn;
  const continues = bonus && bonus.remaining > 1 && !m.waiveBonus;
  let bonusTurn = null;
  let turn;
  if (continues) {
    turn = st.turn;
    bonusTurn = { remaining: bonus.remaining - 1, requireKing: bonus.requireKing && p.t !== 'k' };
  } else {
    turnCount[p.c] = (turnCount[p.c] ?? 0) + 1;
    turn = opponent(st.turn);
    if (pendingKingBonus[turn]) {
      bonusTurn = { remaining: 2, requireKing: true };
      pendingKingBonus[turn] = false;
    }
  }

  return {
    board,
    turn,
    castling,
    ep,
    halfmove: resetsHalfmove ? 0 : st.halfmove + 1,
    fullmove: st.turn === 'b' && !continues ? st.fullmove + 1 : st.fullmove,
    last: { from: m.from, to: m.to, promo: m.promo || null, hp: Boolean(m.hp), jump: Boolean(m.jump), shot: Boolean(m.shot), possess: Boolean(m.possess), leave: Boolean(m.leave), hulkJump: Boolean(m.hulkJump), hulkSmash: Boolean(m.hulkSmash), effects },
    teleported,
    gojo,
    turnCount,
    pendingKingBonus,
    bonusTurn,
    sequence: (st.sequence ?? 0) + 1,
    chaos: st.chaos ?? null,
  };
}

export function legalMoves(st) {
  const us = st.turn;
  let legal = pseudoMoves(st, us).filter((m) => {
    const next = applyMove(st, m);
    return next && !inCheck(next.board, us);
  });
  // Chaos: frozen pieces cannot move. The ice melts while your King is in check, and it never
  // takes away your last legal move, so a freeze can never cause a checkmate or a stalemate.
  if (st.chaos?.frozen?.length && legal.length && !inCheck(st.board, us)) {
    const frozen = new Set(st.chaos.frozen.map((f) => f.id));
    const free = legal.filter((m) => !frozen.has(st.board[m.from]?.id));
    if (free.length) legal = free;
  }
  if (!st.bonusTurn?.requireKing) return legal;
  if (st.bonusTurn.remaining === 1) return legal.filter((m) => st.board[m.from]?.t === 'k');
  const compatible = legal.filter((m) => {
    if (st.board[m.from]?.t === 'k') return true;
    return legalMoves(applyMove(st, m)).length > 0;
  });
  return compatible.length ? compatible : legal.map((m) => ({ ...m, waiveBonus: true }));
}

// Returns the legal move for from/to. Promotion piece, teleport and Hollow Purple choose between candidates.
export function findLegalMove(st, from, to, promo, tele = false, hp = false, jump = false, possess = false, leave = false, hulkAction = '') {
  const candidates = legalMoves(st).filter((m) => m.from === from && m.to === to);
  return candidates.find((m) => Boolean(m.tele) === Boolean(tele)
    && Boolean(m.hp) === Boolean(hp)
    && Boolean(m.jump) === Boolean(jump)
    && Boolean(m.possess) === Boolean(possess)
    && Boolean(m.leave) === Boolean(leave)
    && Boolean(m.hulkJump) === (hulkAction === 'jump')
    && Boolean(m.hulkSmash) === (hulkAction === 'smash')
    && (!m.promo || m.promo === (promo || 'q'))) || null;
}

export function gameStatus(st) {
  const check = inCheck(st.board, st.turn);
  if (legalMoves(st).length === 0) {
    if (check) return { over: true, result: 'checkmate', winner: opponent(st.turn), check };
    return { over: true, result: 'stalemate', check };
  }
  if (st.halfmove >= 100) return { over: true, result: 'draw', reason: 'fifty-move rule', check };
  return { over: false, check };
}

// Squares a lone piece of type t can reach from `sq` on an empty board (used for the info diagram).
// `unlocked` gives Gojo his Hollow Purple lines as well.
export function pieceReach(t, sq, unlocked = false) {
  const st = initialState({ w: [[sq, t]], b: [] });
  if (unlocked) st.gojo.w = 2;
  return legalMoves(st).filter((m) => m.from === sq).map((m) => m.to);
}

// ----- Chaos mode -----
// Random events, items and abilities. applyMove stays deterministic (the browser uses it to show legal
// moves), so everything random happens on the server: chaosAfterMove() runs after each move and
// useChaos() runs when a player uses an item or ability.
// Every change goes through attempt(), which only accepts a position where no King was removed or moved
// and no King is newly in check, and where the side to move still has a legal move.

export const GAMBLE_WHEEL_MS = 6000; // how long the Gamble wheel animation runs; nobody may move until it ends
export const MAX_ITEMS = 2;
export const MAX_ABILITIES = 2;
export const CHAOS_INFO = {
  // events
  disco: { kind: 'event', icon: '🕺', name: 'Disco Ball', desc: 'Four squares light up. Pieces standing on them dance to a random empty neighbouring square.' },
  lightning: { kind: 'event', icon: '⛈️', name: 'Lightning Storm', desc: 'Three random pieces are struck and teleport to random empty squares.' },
  meteor: { kind: 'event', icon: '☄️', name: 'Meteor Shower', desc: 'Three squares become dangerous for 2 turns. Pieces on them, or landing on them, take 1 damage.' },
  ice: { kind: 'event', icon: '🧊', name: 'Ice Age', desc: 'Pieces on four squares freeze for one of their owner\'s turns.' },
  blackhole: { kind: 'event', icon: '🕳️', name: 'Black Hole', desc: 'Pulls pieces within 2 squares one step towards its center, for 2 turns.' },
  // items
  laser: { kind: 'item', icon: '🔦', name: 'Laser', target: true, desc: 'Removes an enemy piece (not the King) that one of your pieces sees in a straight line.', hint: 'Tap a highlighted enemy piece.' },
  banana: { kind: 'item', icon: '🍌', name: 'Banana Peel', target: true, desc: 'Place on an empty square. The first enemy piece to land on it makes its owner lose a turn.', hint: 'Tap an empty square.' },
  shield: { kind: 'item', icon: '🛡️', name: 'Shield', target: true, desc: 'Protects one of your pieces from the next special effect (lasts 4 of your turns).', hint: 'Tap one of your pieces.' },
  potion: { kind: 'item', icon: '🧪', name: 'Magic Potion', desc: 'Random temporary bonus: Heal (+1 HP to your damaged pieces), Ward (immune to special effects, 3 turns) or Thaw (unfreeze, freeze-proof, 2 turns).' },
  // abilities
  freezePawns: { kind: 'ability', icon: '🥶', name: 'Freeze Pawns', desc: 'Freezes up to 3 random enemy Pawns for 2 of their turns.' },
  gamble: { kind: 'ability', icon: '🎲', name: 'Gamble', target: true, desc: 'Bet pieces on RED or BLACK (50/50). Win: +1 copy of each bet piece. Lose: they are removed. Uses your turn.', hint: 'Tap the pieces you want to bet, then choose RED or BLACK.' },
  swap: { kind: 'ability', icon: '🔀', name: 'Swap', target: true, desc: 'Exchanges two of your non-King pieces.', hint: 'Tap two of your pieces.' },
  doubleMove: { kind: 'ability', icon: '⏩', name: 'Double Move', desc: 'Make two moves this turn.' },
};
const CHAOS_EVENTS = ['disco', 'lightning', 'meteor', 'ice', 'blackhole'];
const ITEM_POOL = ['laser', 'laser', 'banana', 'banana', 'banana', 'shield', 'shield', 'shield', 'potion', 'potion', 'potion'];
const ABILITY_POOL = ['freezePawns', 'gamble', 'swap', 'doubleMove'];
const AREA_TURNS = { disco: 1, lightning: 1, meteor: 2, ice: 1, blackhole: 2 };
const SHIELD_TURNS = 4;

const sideName = (c) => (c === 'w' ? 'White' : 'Black');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const range64 = Array.from({ length: 64 }, (_, i) => i);
const rnd = (rng, n) => Math.floor(rng() * n);
const pick = (rng, list) => list[rnd(rng, list.length)];
function shuffle(rng, list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = rnd(rng, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const cloneChaos = (ch) => JSON.parse(JSON.stringify(ch));
// Pieces that special effects may move or hit: never Kings, Hulks, parts of a Hulk or possessed pieces.
const chaosMovable = (p) => Boolean(p) && !isPart(p) && !isShadow(p) && p.t !== 'k' && p.t !== 'u' && !p.demon;
const badPawnRow = (p, sq) => p.t === 'p' && (rowOf(sq) === 0 || rowOf(sq) === 7);

// Call after initialState() to switch Chaos Mode on. Each side starts with one random ability.
export function initChaos(st, rng = Math.random) {
  const inv = {};
  for (const c of ['w', 'b']) inv[c] = { items: [], abilities: [pick(rng, ABILITY_POOL)] };
  return {
    ...st,
    chaos: {
      timer: 3 + rnd(rng, 3),        // turns until the next event (3-5)
      next: pick(rng, CHAOS_EVENTS),
      area: [],                      // { kind, squares, left } – lit, dangerous, frozen or black-hole squares
      frozen: [],                    // { id, owner, left } – left counts the owner's turns
      shields: [],                   // { id, owner, left }
      banana: [],                    // { sq, owner }
      potions: [],                   // { owner, kind: 'ward' | 'thaw', left }
      inv,                           // { w: { items, abilities }, b: ... }
      abilityGrants: { w: 1, b: 1 },
      skip: { w: 0, b: 0 },          // turns a side will lose
      doubleActive: null,
      eid: 0,
      nextId: 1000,                  // ids for pieces spawned by Gamble (never reused, so old effects cannot stick to them)
      wheel: null,                   // result of the latest Gamble, for the wheel animation
      fx: null,                      // latest animation cue for the browser
      log: ['Chaos Mode is on!'],
    },
  };
}

function note(ch, text, fx = null) {
  ch.log.push(text);
  if (ch.log.length > 6) ch.log.shift();
  if (fx) ch.fx = { id: ++ch.eid, ...fx };
}

// A shield absorbs one effect (and is used up); a Ward potion blocks effects for a while.
function blocked(ch, piece, kind) {
  if (ch.potions.some((x) => x.owner === piece.c && (x.kind === 'ward' || (x.kind === 'thaw' && kind === 'freeze')))) return true;
  const i = ch.shields.findIndex((s) => s.id === piece.id);
  if (i < 0) return false;
  ch.shields.splice(i, 1);
  note(ch, `🛡️ A Shield absorbed the effect on a ${PIECE_NAMES[piece.t]}!`);
  return true;
}

const kingSquares = (board) => board.reduce((out, p, i) => (p && p.t === 'k' ? [...out, i] : out), []).join();

function fixCastling(st) {
  const castling = { w: { ...st.castling.w }, b: { ...st.castling.b } };
  for (const c of ['w', 'b']) {
    const home = c === 'w' ? 60 : 4;
    const kingHome = st.board[home]?.t === 'k' && st.board[home].c === c;
    const rook = (sq) => st.board[sq]?.t === 'r' && st.board[sq].c === c;
    castling[c].k = castling[c].k && kingHome && rook(home + 3);
    castling[c].q = castling[c].q && kingHome && rook(home - 4);
  }
  return castling;
}

// A change is safe when Kings stay put, nobody's King is newly in check and the side to move can still move.
function chaosSafe(before, after) {
  if (kingSquares(before.board) !== kingSquares(after.board)) return false;
  for (const c of ['w', 'b']) {
    if (inCheck(after.board, c) && !inCheck(before.board, c)) return false;
  }
  return legalMoves(after).length > 0;
}

// Applies change(next) to a copy of st. Returns the new state, or null when the change was refused or unsafe.
function attempt(st, change) {
  const next = { ...st, board: st.board.slice(), chaos: cloneChaos(st.chaos) };
  if (change(next) === false) return null;
  if (next.board.some((p, i) => p?.id !== st.board[i]?.id)) next.ep = null;
  next.castling = fixCastling(next);
  return chaosSafe(st, next) ? next : null;
}

function damageOne(n, sq, kind) {
  const root = rootSquare(n.board, sq);
  const piece = n.board[root];
  if (!piece || isShadow(piece) || piece.t === 'k') return false;
  if (blocked(n.chaos, piece, kind)) return true;
  const deaths = [];
  const effects = [];
  damagePiece(n.board, root, 1, effects, deaths);
  evolveHulks(n.board, deaths, effects);
  return true;
}

// Moves a piece to an empty square (unless it is protected, in which case only the shield is used up).
function relocate(st, piece, to) {
  const from = st.board.findIndex((p) => p && p.id === piece.id && !isPart(p));
  if (from < 0 || st.board[to] || badPawnRow(piece, to)) return null;
  return attempt(st, (n) => {
    if (blocked(n.chaos, piece, 'event')) return true;
    n.board[to] = n.board[from];
    n.board[from] = null;
    return true;
  });
}

function neighbours(sq) {
  return KING_D.map(([dr, df]) => [rowOf(sq) + dr, colOf(sq) + df]).filter(([r, f]) => inside(r, f)).map(([r, f]) => r * 8 + f);
}

// `moves` collects { from, to } for the browser's pull animation. `linger` marks later pulls of an open hole.
function blackHolePull(st, center, rng, moves = [], linger = false) {
  const near = [];
  for (const sq of range64) {
    const piece = st.board[sq];
    const dist = Math.max(Math.abs(rowOf(sq) - rowOf(center)), Math.abs(colOf(sq) - colOf(center)));
    if (chaosMovable(piece) && sq !== center && dist <= 2) near.push({ piece, dist, tie: rng() });
  }
  near.sort((a, b) => a.dist - b.dist || a.tie - b.tie);
  let moved = 0;
  for (const { piece } of near) {
    const cur = st.board.findIndex((p) => p && p.id === piece.id && !isPart(p));
    if (cur < 0) continue;
    const to = (rowOf(cur) + Math.sign(rowOf(center) - rowOf(cur))) * 8 + colOf(cur) + Math.sign(colOf(center) - colOf(cur));
    const res = relocate(st, piece, to);
    if (res) {
      if (res.board[to]?.id === piece.id) {
        moved++;
        moves.push({ from: cur, to });
      }
      st = res;
    }
  }
  if (moved) note(st.chaos, `🕳️ The Black Hole pulled ${plural(moved, 'piece')} closer.`, { kind: 'blackhole', squares: [center], moves, linger });
  return st;
}

function fireEvent(st, kind, rng) {
  let cur = st;
  let marked = [];
  let hits = 0;
  let summary = '';
  const moves = [];     // pieces that moved, for the animation
  const hitSq = [];     // squares of pieces that were hit or frozen, for the animation
  const withPiece = (pred) => range64.filter((sq) => pred(cur.board[sq]));

  if (kind === 'disco') {
    const dancers = shuffle(rng, withPiece(chaosMovable)).slice(0, 3);
    const rest = shuffle(rng, range64.filter((sq) => !dancers.includes(sq))).slice(0, 4 - dancers.length);
    marked = [...dancers, ...rest];
    for (const sq of dancers) {
      const piece = cur.board[sq];
      if (!chaosMovable(piece)) continue;
      for (const to of shuffle(rng, neighbours(sq).filter((s) => !cur.board[s]))) {
        const res = relocate(cur, piece, to);
        if (!res) continue;
        if (res.board[to]?.id === piece.id) {
          hits++;
          moves.push({ from: sq, to });
        }
        cur = res;
        break;
      }
    }
    summary = `${plural(hits, 'piece')} danced.`;
  } else if (kind === 'lightning') {
    for (const struck of shuffle(rng, withPiece(chaosMovable)).slice(0, 3)) {
      const piece = cur.board[struck];
      if (!chaosMovable(piece)) continue;
      for (const to of shuffle(rng, withPiece((p) => !p)).slice(0, 10)) {
        const res = relocate(cur, piece, to);
        if (!res) continue;
        if (res.board[to]?.id === piece.id) {
          hits++;
          marked.push(to);
          moves.push({ from: struck, to });
        }
        cur = res;
        break;
      }
    }
    summary = `${plural(hits, 'piece')} teleported.`;
  } else if (kind === 'meteor') {
    const free = (p) => !p || (p.t !== 'k' && p.t !== 'v' && p.t !== 'x');
    const hitSquares = shuffle(rng, withPiece((p) => p && free(p))).slice(0, 2);
    const others = shuffle(rng, withPiece(free).filter((sq) => !hitSquares.includes(sq))).slice(0, 3 - hitSquares.length);
    marked = [...hitSquares, ...others];
    for (const sq of marked) {
      if (!cur.board[sq]) continue;
      const res = attempt(cur, (n) => damageOne(n, sq, 'event'));
      if (res) {
        cur = res;
        hits++;
        hitSq.push(sq);
      }
    }
    summary = `${plural(hits, 'piece')} hit.`;
  } else if (kind === 'ice') {
    const targets = shuffle(rng, withPiece(chaosMovable)).slice(0, 3);
    const rest = shuffle(rng, range64.filter((sq) => !targets.includes(sq))).slice(0, 4 - targets.length);
    marked = [...targets, ...rest];
    for (const sq of targets) {
      const id = cur.board[sq]?.id;
      const res = attempt(cur, (n) => {
        const piece = n.board[sq];
        if (!chaosMovable(piece)) return false;
        if (blocked(n.chaos, piece, 'freeze')) return true;
        const existing = n.chaos.frozen.find((f) => f.id === piece.id);
        if (existing) existing.left = Math.max(existing.left, 1);
        else n.chaos.frozen.push({ id: piece.id, owner: piece.c, left: 1 });
        hits++;
        return true;
      });
      if (res) {
        cur = res;
        if (res.chaos.frozen.some((f) => f.id === id)) hitSq.push(sq);
      }
    }
    summary = `${plural(hits, 'piece')} frozen.`;
  } else if (kind === 'blackhole') {
    const empty = withPiece((p) => !p);
    const central = empty.filter((sq) => rowOf(sq) >= 2 && rowOf(sq) <= 5 && colOf(sq) >= 2 && colOf(sq) <= 5);
    const center = pick(rng, central.length ? central : empty);
    if (center === undefined) return st;
    marked = [center];
    cur = blackHolePull(cur, center, rng, moves);
    summary = `It lingers on ${sqName(center)}.`;
  }

  if (AREA_TURNS[kind] && marked.length) cur.chaos.area.push({ kind, squares: marked, left: AREA_TURNS[kind] });
  note(cur.chaos, `${CHAOS_INFO[kind].icon} ${CHAOS_INFO[kind].name}! ${summary}`, { kind, squares: marked, moves, hits: hitSq });
  return cur;
}

// Effects of the move itself: Banana Peels and Meteor squares.
function landing(st, move, mover) {
  const regular = !move.shot && !move.hp && !move.jump && !move.possess && !move.leave && !move.hulkJump && !move.hulkSmash;
  const piece = st.board[move.to];
  if (!regular || !piece || piece.c !== mover) return st;
  const ch = st.chaos;
  const peel = ch.banana.findIndex((b) => b.sq === move.to && b.owner !== mover);
  if (peel >= 0) {
    ch.banana.splice(peel, 1);
    ch.skip[mover] += 1;
    note(ch, `🍌 ${sideName(mover)} slipped on a Banana Peel and will lose a turn!`, { kind: 'banana', squares: [move.to] });
  }
  if (piece.t !== 'k' && ch.area.some((a) => a.kind === 'meteor' && a.squares.includes(move.to))) {
    const res = attempt(st, (n) => damageOne(n, move.to, 'event'));
    if (res) {
      note(res.chaos, `☄️ A ${PIECE_NAMES[piece.t]} landed in a meteor zone and took damage!`, { kind: 'meteor', squares: [move.to] });
      return res;
    }
  }
  return st;
}

// Bookkeeping when `mover` finishes a turn: effect durations, the event timer and item/ability grants.
function flipTick(st, mover, rng) {
  let ch = st.chaos;
  const alive = new Set(st.board.filter((p) => p && !isPart(p) && !isShadow(p)).map((p) => p.id));
  const ticks = (list) => list.filter((x) => (x.id === undefined || alive.has(x.id)) && !(x.owner === mover && --x.left <= 0));
  ch.frozen = ticks(ch.frozen);
  ch.shields = ticks(ch.shields);
  ch.potions = ticks(ch.potions);
  const holes = [];
  ch.area = ch.area.filter((a) => {
    a.left -= 1;
    if (a.left > 0 && a.kind === 'blackhole') holes.push(a.squares[0]);
    return a.left > 0;
  });
  for (const center of holes) st = blackHolePull(st, center, rng, [], true);

  ch = st.chaos;
  ch.timer -= 1;
  if (ch.timer <= 0) {
    const kind = ch.next;
    ch.timer = 3 + rnd(rng, 3);
    ch.next = pick(rng, CHAOS_EVENTS);
    st = fireEvent(st, kind, rng);
    ch = st.chaos;
  }

  const turns = st.turnCount?.[mover] ?? 0;
  const inv = ch.inv[mover];
  if (turns >= 3 && turns % 4 === 3 && inv.items.length < MAX_ITEMS) {
    const item = pick(rng, ITEM_POOL);
    inv.items.push(item);
    note(ch, `🎁 ${sideName(mover)} found a ${CHAOS_INFO[item].name}.`);
  }
  if (turns === 8 && ch.abilityGrants[mover] < MAX_ABILITIES && inv.abilities.length < MAX_ABILITIES) {
    const ability = pick(rng, ABILITY_POOL.filter((a) => !inv.abilities.includes(a)));
    inv.abilities.push(ability);
    ch.abilityGrants[mover] += 1;
    note(ch, `✨ ${sideName(mover)} gained a second ability.`);
  }
  return st;
}

// Run by the server after every applyMove(). `before` is the state the move was played from.
export function chaosAfterMove(before, after, move, rng = Math.random) {
  if (!after.chaos) return after;
  const mover = before.turn;
  let st = { ...after, chaos: cloneChaos(after.chaos) };
  st = landing(st, move, mover);

  let flipped = st.turn !== mover;
  if (!flipped) {
    // Mid-turn (Double Move or a Hulk bonus): en passant belongs to the finished turn only.
    st = { ...st, ep: null };
    if (st.chaos.doubleActive === mover && legalMoves(st).length === 0) {
      // No second move is possible, so the turn simply ends.
      st = { ...st, turn: opponent(mover), bonusTurn: null, turnCount: { ...st.turnCount, [mover]: (st.turnCount[mover] ?? 0) + 1 } };
      flipped = true;
    }
  }
  if (!flipped) return st;

  st.chaos.doubleActive = null;
  if (gameStatus(st).over) return st;
  st = flipTick(st, mover, rng);

  const next = st.turn;
  if (st.chaos.skip[next] > 0) {
    const other = opponent(next);
    st.chaos.skip[next] -= 1;
    const canSkip = !st.bonusTurn && !inCheck(st.board, next) && legalMoves({ ...st, turn: other }).length > 0;
    if (canSkip) {
      st = { ...st, turn: other, turnCount: { ...st.turnCount, [next]: (st.turnCount[next] ?? 0) + 1 } };
      note(st.chaos, `⏭️ ${sideName(next)} loses a turn!`);
      if (!gameStatus(st).over) st = flipTick(st, next, rng);
    } else {
      note(st.chaos, '🍌 The Banana Peel had no effect.');
    }
  }
  return st;
}

// ----- items and abilities -----

// The nearest piece of `color` that sees `target` along a straight line, or null.
function laserShooter(board, color, target) {
  let best = null;
  let bestDist = 99;
  for (const [dr, df] of [...BISHOP_D, ...ROOK_D]) {
    let r = rowOf(target) + dr;
    let f = colOf(target) + df;
    for (let dist = 1; inside(r, f); dist++, r += dr, f += df) {
      const idx = r * 8 + f;
      if (!board[idx] || isShadow(board[idx])) continue;
      const root = rootSquare(board, idx);
      if (root === target) continue;
      if (board[root].c === color && dist < bestDist) {
        best = root;
        bestDist = dist;
      }
      break;
    }
  }
  return best;
}

const swappable = (board, a, b) => !badPawnRow(board[a], b) && !badPawnRow(board[b], a);

// Squares a player can pick for a targeted item or ability. `first` is the first Swap pick.
export function chaosTargets(st, color, name, first = null) {
  const out = [];
  if (!st.chaos) return out;
  for (const sq of range64) {
    const piece = st.board[sq];
    if (name === 'banana') {
      if (!piece && !st.chaos.banana.some((b) => b.sq === sq)) out.push(sq);
    } else if (!piece || isPart(piece) || isShadow(piece)) {
      continue;
    } else if (name === 'laser') {
      if (piece.c !== color && piece.t !== 'k' && laserShooter(st.board, color, sq) !== null) out.push(sq);
    } else if (name === 'shield') {
      if (piece.c === color && piece.t !== 'k' && !st.chaos.shields.some((s) => s.id === piece.id)) out.push(sq);
    } else if (name === 'swap') {
      if (piece.c === color && chaosMovable(piece) && sq !== first && (first === null || swappable(st.board, first, sq))) out.push(sq);
    } else if (name === 'gamble') {
      if (piece.c === color && chaosMovable(piece)) out.push(sq);
    }
  }
  return out;
}

const UNSAFE = { error: 'That would put a King in danger, so it is not allowed.' };

// An ability that uses up the turn (Gamble): hand the move to the opponent the same way a normal move does.
function passTurn(st, color) {
  const other = opponent(color);
  const pendingKingBonus = { ...(st.pendingKingBonus || { w: false, b: false }) };
  let bonusTurn = null;
  if (pendingKingBonus[other]) {
    bonusTurn = { remaining: 2, requireKing: true };
    pendingKingBonus[other] = false;
  }
  return {
    ...st,
    turn: other,
    turnCount: { ...st.turnCount, [color]: (st.turnCount[color] ?? 0) + 1 },
    pendingKingBonus,
    bonusTurn,
    ep: null,
    halfmove: 0,
    fullmove: color === 'b' ? st.fullmove + 1 : st.fullmove,
    last: null,
  };
}

const USE = {
  laser(st, color, a) {
    const target = Number.isInteger(a.to) ? rootSquare(st.board, a.to) : -1;
    const piece = st.board[target];
    if (!piece || isShadow(piece) || piece.c === color || piece.t === 'k') return { error: 'The Laser needs an enemy piece (not the King).' };
    const from = laserShooter(st.board, color, target);
    if (from === null) return { error: 'None of your pieces has a straight, clear line to that piece.' };
    const next = attempt(st, (n) => {
      if (blocked(n.chaos, piece, 'laser')) {
        note(n.chaos, `🔦 ${sideName(color)}'s Laser was blocked!`, { kind: 'laser', from, to: target, squares: [target] });
        return true;
      }
      const deaths = [];
      removePiece(n.board, target, deaths);
      evolveHulks(n.board, deaths, []);
      note(n.chaos, `🔦 ${sideName(color)} fired the Laser and destroyed a ${PIECE_NAMES[piece.t]} on ${sqName(target)}!`, { kind: 'laser', from, to: target, squares: [target] });
      return true;
    });
    return next ? { state: next } : UNSAFE;
  },

  banana(st, color, a) {
    if (!chaosTargets(st, color, 'banana').includes(a.sq)) return { error: 'Place the Banana Peel on an empty square.' };
    const next = attempt(st, (n) => {
      n.chaos.banana.push({ sq: a.sq, owner: color });
      note(n.chaos, `🍌 ${sideName(color)} dropped a Banana Peel on ${sqName(a.sq)}.`, { kind: 'banana', squares: [a.sq] });
    });
    return next ? { state: next } : UNSAFE;
  },

  shield(st, color, a) {
    if (!chaosTargets(st, color, 'shield').includes(a.sq)) return { error: 'Shield one of your own pieces (not the King).' };
    const next = attempt(st, (n) => {
      n.chaos.shields.push({ id: n.board[a.sq].id, owner: color, left: SHIELD_TURNS });
      note(n.chaos, `🛡️ ${sideName(color)} shielded the piece on ${sqName(a.sq)}.`, { kind: 'shield', squares: [a.sq] });
    });
    return next ? { state: next } : UNSAFE;
  },

  potion(st, color, a, rng) {
    const damaged = (p) => p && !isPart(p) && !isShadow(p) && p.c === color && p.hp < maxHpFor(p.t);
    const kind = pick(rng, st.board.some(damaged) ? ['heal', 'ward', 'thaw'] : ['ward', 'thaw']);
    const next = attempt(st, (n) => {
      const ch = n.chaos;
      let squares = [];
      let text;
      if (kind === 'heal') {
        n.board.forEach((p, i) => {
          if (!damaged(p)) return;
          n.board[i] = { ...p, hp: Math.min(maxHpFor(p.t), p.hp + 1) };
          squares.push(i);
        });
        text = 'Heal: +1 HP for each damaged piece.';
      } else if (kind === 'ward') {
        ch.potions.push({ owner: color, kind: 'ward', left: 3 });
        text = 'Ward: immune to special effects for 3 turns.';
      } else {
        ch.frozen = ch.frozen.filter((f) => f.owner !== color);
        ch.potions.push({ owner: color, kind: 'thaw', left: 2 });
        text = 'Thaw: unfrozen and freeze-proof for 2 turns.';
      }
      note(ch, `🧪 ${sideName(color)} drank a potion. ${text}`, { kind: 'potion', squares });
    });
    return next ? { state: next } : UNSAFE;
  },

  freezePawns(st, color, a, rng) {
    const enemy = opponent(color);
    const pawns = range64.filter((sq) => st.board[sq]?.t === 'p' && st.board[sq].c === enemy && !st.board[sq].demon);
    if (!pawns.length) return { error: 'The enemy has no Pawns to freeze.' };
    const chosen = shuffle(rng, pawns).slice(0, 3);
    let frozen = 0;
    const next = attempt(st, (n) => {
      for (const sq of chosen) {
        const piece = n.board[sq];
        if (blocked(n.chaos, piece, 'freeze')) continue;
        const existing = n.chaos.frozen.find((f) => f.id === piece.id);
        if (existing) existing.left = Math.max(existing.left, 2);
        else n.chaos.frozen.push({ id: piece.id, owner: enemy, left: 2 });
        frozen++;
      }
      note(n.chaos, `🥶 ${sideName(color)} froze ${plural(frozen, 'enemy Pawn')} for 2 turns.`, { kind: 'ice', squares: chosen, by: 'freezePawns' });
    });
    return next ? { state: next } : UNSAFE;
  },

  // Bet any of your non-King pieces on RED or BLACK (an exact 50/50). Win: one extra copy of every bet piece
  // spawns on a random empty square. Lose: the bet pieces are removed. Either way the gamble uses your turn.
  // Copies never go where they would give check, and a bet that would endanger your own King is refused
  // before the wheel spins (it is checked as if you had lost).
  gamble(st, color, a, rng) {
    if (st.bonusTurn) return { error: 'You cannot gamble during a bonus turn.' };
    if (inCheck(st.board, color)) return { error: 'You cannot gamble while your King is in check.' };
    const colorPick = a.pick === 'red' || a.pick === 'black' ? a.pick : null;
    if (!colorPick) return { error: 'Choose RED or BLACK.' };
    const bet = [...new Set((Array.isArray(a.bet) ? a.bet : []).map(Number))];
    if (!bet.length) return { error: 'Select at least one piece to bet.' };
    if (bet.some((sq) => !Number.isInteger(sq) || sq < 0 || sq > 63 || st.board[sq]?.c !== color || !chaosMovable(st.board[sq]))) {
      return { error: 'You can only bet your own pieces, and never the King.' };
    }
    const stake = bet.map((sq) => ({ sq, t: st.board[sq].t }));
    const foe = opponent(color);

    // The losing outcome must be safe, whatever the wheel says.
    const lossState = attempt(st, (n) => {
      const deaths = [];
      for (const sq of bet) removePiece(n.board, sq, deaths);
      evolveHulks(n.board, deaths, []);
    });
    if (!lossState || legalMoves(passTurn(lossState, color)).length === 0) return UNSAFE;

    const win = rng() < 0.5;
    const result = win ? colorPick : colorPick === 'red' ? 'black' : 'red';
    const spawned = [];
    let next = lossState;
    if (win) {
      next = attempt(st, (n) => {
        for (const { t } of stake) {
          const pawnLike = t === 'p' || t === 'd' || t === 'm';
          for (const sq of shuffle(rng, range64.filter((s) => !n.board[s]))) {
            if (pawnLike && (rowOf(sq) === 0 || rowOf(sq) === 7)) continue;
            n.board[sq] = { id: n.chaos.nextId++, t, c: color, hp: maxHpFor(t) };
            // A copy may not give check, and the opponent must still have a move.
            if (!inCheck(n.board, foe) && !inCheck(n.board, color) && legalMoves({ ...n, turn: foe, bonusTurn: null }).length > 0) {
              spawned.push({ sq, t });
              break;
            }
            n.board[sq] = null;
          }
        }
      });
      if (!next) return UNSAFE;
    }

    const count = (list) => Object.entries(list.reduce((m, { t }) => ({ ...m, [t]: (m[t] ?? 0) + 1 }), {}))
      .map(([t, n]) => plural(n, PIECE_NAMES[t])).join(', ');
    const ch = next.chaos;
    const missing = win ? stake.length - spawned.length : 0;
    ch.wheel = { color, pick: colorPick, result, win, bet: stake, spawned: win ? spawned : [], lost: win ? [] : stake };
    note(
      ch,
      `🎡 ${sideName(color)} bet ${count(stake)} on ${colorPick.toUpperCase()}. The wheel landed on ${result.toUpperCase()}: `
        + (win ? `won ${spawned.length ? `+${count(spawned)}` : 'nothing (no safe room)'}${missing && spawned.length ? ` (${missing} had no safe square)` : ''}!` : `lost ${count(stake)}.`),
      { kind: 'wheel', squares: (win ? spawned : stake).map((s) => s.sq) },
    );
    ch.wheel.id = ch.fx.id;
    return { state: passTurn(next, color), endsTurn: true };
  },

  swap(st, color, a) {
    const ok = (sq) => Number.isInteger(sq) && st.board[sq]?.c === color && chaosMovable(st.board[sq]);
    if (!ok(a.a) || !ok(a.b) || a.a === a.b) return { error: 'Pick two different non-King pieces of yours.' };
    if (!swappable(st.board, a.a, a.b)) return { error: 'A Pawn cannot be swapped onto the first or last row.' };
    const next = attempt(st, (n) => {
      [n.board[a.a], n.board[a.b]] = [n.board[a.b], n.board[a.a]];
      note(n.chaos, `🔀 ${sideName(color)} swapped the pieces on ${sqName(a.a)} and ${sqName(a.b)}.`, { kind: 'swap', squares: [a.a, a.b] });
    });
    return next ? { state: next } : UNSAFE;
  },

  doubleMove(st, color) {
    if (st.bonusTurn) return { error: 'You already have bonus actions this turn.' };
    const next = attempt(st, (n) => {
      n.bonusTurn = { remaining: 2, requireKing: false };
      n.chaos.doubleActive = color;
      note(n.chaos, `⏩ ${sideName(color)} activated Double Move: two moves this turn!`, { kind: 'double', squares: [] });
    });
    return next ? { state: next } : UNSAFE;
  },
};

// action = { kind: 'item' | 'ability', name, ...targets }. Returns { state } or { error }.
export function useChaos(st, color, action, rng = Math.random) {
  if (!st.chaos) return { error: 'Chaos Mode is off.' };
  if (st.turn !== color) return { error: 'Not your turn.' };
  if (st.bonusTurn?.requireKing) return { error: 'Finish your bonus King move first.' };
  const listName = action?.kind === 'item' ? 'items' : action?.kind === 'ability' ? 'abilities' : null;
  const info = CHAOS_INFO[action?.name];
  if (!listName || !info || info.kind !== action.kind) return { error: 'Unknown item or ability.' };
  if (!st.chaos.inv[color][listName].includes(action.name)) return { error: `You do not have ${info.name}.` };
  const clean = { ...action };
  for (const key of ['to', 'sq', 'a', 'b']) if (key in clean) clean[key] = Number(clean[key]);
  const result = USE[action.name](st, color, clean, rng);
  if (result.error) return result;
  const list = result.state.chaos.inv[color][listName];
  list.splice(list.indexOf(action.name), 1);
  // Abilities that use the turn go through the same end-of-turn chaos (timers, events, banana) as a move.
  if (result.endsTurn) result.state = chaosAfterMove(st, result.state, { gamble: true }, rng);
  return { state: result.state, endsTurn: Boolean(result.endsTurn) };
}

// A simple use of items and abilities for the bot. Returns an action for useChaos() or null.
export function chooseBotChaosAction(st, rng = Math.random) {
  const color = st.turn;
  const inv = st.chaos?.inv[color];
  if (!inv || st.bonusTurn || rng() < 0.4) return null;
  const heaviest = (squares) => squares.sort((x, y) => VALUE[st.board[y].t] - VALUE[st.board[x].t])[0];
  if (inv.items.includes('laser')) {
    const target = heaviest(chaosTargets(st, color, 'laser'));
    if (target !== undefined) return { kind: 'item', name: 'laser', to: target };
  }
  if (inv.items.includes('shield')) {
    const own = heaviest(chaosTargets(st, color, 'shield'));
    if (own !== undefined) return { kind: 'item', name: 'shield', sq: own };
  }
  if (inv.items.includes('potion')) return { kind: 'item', name: 'potion' };
  if (inv.items.includes('banana')) {
    const spots = chaosTargets(st, color, 'banana');
    if (spots.length) return { kind: 'item', name: 'banana', sq: pick(rng, spots) };
  }
  if (inv.abilities.includes('freezePawns')) return { kind: 'ability', name: 'freezePawns' };
  // Gamble uses the whole turn, so the bot only does it now and then, with a small bet of its cheapest pieces.
  if (inv.abilities.includes('gamble') && rng() < 0.3 && !inCheck(st.board, color)) {
    const cheap = chaosTargets(st, color, 'gamble').sort((x, y) => VALUE[st.board[x].t] - VALUE[st.board[y].t]).slice(0, 1 + rnd(rng, 2));
    if (cheap.length) return { kind: 'ability', name: 'gamble', bet: cheap, pick: rng() < 0.5 ? 'red' : 'black' };
  }
  return null;
}

// ----- bot -----

// Material values used only by the bot's evaluation (independent of lobby point costs).
const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0, h: 300, c: 800, e: 350, a: 350, j: 150, t: 400, d: 280, m: 300, u: 400 };
const SEARCH_DEPTH = { medium: 2, hard: 3 };

function materialScore(st, me) {
  let score = 0;
  for (const p of st.board) {
    if (p && !isShadow(p) && !isPart(p)) score += (p.c === me ? 1 : -1) * VALUE[p.t] * ((p.hp ?? maxHpFor(p.t)) / maxHpFor(p.t));
  }
  return score;
}

function search(st, depth, alpha, beta, me) {
  if (depth === 0) {
    const score = materialScore(st, me);
    if (!inCheck(st.board, st.turn)) return score;
    if (legalMoves(st).length === 0) return st.turn === me ? -100000 : 100000;
    return score;
  }

  const moves = legalMoves(st);
  if (moves.length === 0) {
    if (!inCheck(st.board, st.turn)) return 0;
    return st.turn === me ? -100000 : 100000;
  }

  const maximizing = st.turn === me;
  let best = maximizing ? -Infinity : Infinity;
  for (const m of moves) {
    const v = search(applyMove(st, m), depth - 1, alpha, beta, me);
    if (maximizing) {
      best = Math.max(best, v);
      alpha = Math.max(alpha, v);
    } else {
      best = Math.min(best, v);
      beta = Math.min(beta, v);
    }
    if (beta <= alpha) break;
  }
  return best;
}

// mode: 'easy' (random legal move), 'medium' (2-move search), 'hard' (3-move search).
export function chooseBotMove(st, mode) {
  const moves = legalMoves(st);
  if (moves.length === 0) return null;
  if (mode === 'easy') return moves[Math.floor(Math.random() * moves.length)];

  const depth = SEARCH_DEPTH[mode] || SEARCH_DEPTH.medium;
  const me = st.turn;
  let best = null;
  let bestScore = -Infinity;
  let alpha = -Infinity;
  // Random order first, so equally good moves are not always picked in the same order.
  for (const m of moves.sort(() => Math.random() - 0.5)) {
    const score = search(applyMove(st, m), depth - 1, alpha, Infinity, me);
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
    alpha = Math.max(alpha, bestScore);
  }
  return best;
}

// A random legal army for the bot: Queen first, then random pieces while it fits the budget.
export function randomArmy() {
  const army = ['q'];
  const pool = ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p', 'n', 'n', 'b', 'b', 'r', 'r', 'h', 'c', 'e', 'a', 'j', 't', 'd', 'm', 'u'];
  for (const t of pool.sort(() => Math.random() - 0.5)) {
    const candidate = [...army, t];
    if (validateArmy(candidate) === null) army.push(t);
  }
  return army;
}
