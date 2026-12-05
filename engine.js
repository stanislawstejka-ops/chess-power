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
  m: { move: 'Moves like a Pawn and does not promote.', ability: 'Possesses enemy non-King pieces from anywhere, copying their active abilities. Entering, leaving or switching consumes a turn.' },
  u: { move: 'In forms 0 and 1, moves like a King. In form 2, the entire 2×2 piece moves along rows and files.', ability: 'Evolves after every two allied piece deaths. In final form, smashes nearby enemies or jumps at distant enemies, and attacks surrounding pieces.' },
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
  effects.push({ type: 'damage', square, amount });
  if (hp <= 0) removePiece(board, square, deaths);
  else board[square] = { ...piece, hp };
}

function hulkArea(board, anchor, effects, deaths) {
  const hulk = board[anchor];
  if (!hulk || hulk.t !== 'u' || hulk.form !== 2) return;
  const r = rowOf(anchor);
  const f = colOf(anchor);
  const roots = new Set();
  for (let dr = -1; dr <= 2; dr++) {
    for (let df = -1; df <= 2; df++) {
      if ((dr === 0 || dr === 1) && (df === 0 || df === 1)) continue;
      if (inside(r + dr, f + df)) {
        const sq = (r + dr) * 8 + f + df;
        if (board[sq] && board[sq].id !== hulk.id && !isShadow(board[sq])) roots.add(rootSquare(board, sq));
      }
    }
  }
  const kings = [];
  for (const sq of roots) {
    if (board[sq]?.t === 'k') kings.push(sq);
    else if (board[sq]) {
      effects.push({ type: 'destroy', square: sq });
      removePiece(board, sq, deaths);
    }
  }
  const reserved = new Set(hulkSquares(anchor));
  for (const sq of kings) {
    const dr = Math.sign(rowOf(sq) - (r + 0.5));
    const df = Math.sign(colOf(sq) - (f + 0.5));
    tryPush(board, sq, dr, df, reserved, effects);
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
  const row = rowOf(from);
  const col = colOf(from);
  const sides = [];
  for (const dr of [0, 1]) {
    for (const df of [-1, 2]) {
      if (inside(row + dr, col + df)) sides.push({ sq: (row + dr) * 8 + col + df, dir: Math.sign(df) });
    }
  }
  const handled = new Set();
  for (const { sq, dir } of sides) {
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
  if (p.t === 'm' || (p.demon && p.t !== 'u')) return dr === (p.c === 'w' ? -1 : 1) && Math.abs(df) === 1;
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

    if (p.t === 'p' || p.t === 'd' || p.t === 'm' || (p.demon && p.t !== 'u')) {
      const addPawnMove = (to) => {
        if (p.t === 'p' && !p.demon && rowOf(to) === lastRow) {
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
      if (p.demon && p.t === 't' && !st.teleported[color]) {
        for (let to = 0; to < 64; to++) {
          if (!board[to]) moves.push({ from, to, tele: true });
        }
      }
      if (p.demon && p.t === 'a') {
        for (const [dr, df] of ROOK_D) {
          const to = stepTo(2 * dr, 2 * df);
          const target = to >= 0 ? pieceAt(board, to) : null;
          if (target && target.c === enemy && target.t !== 'k' && !isShadow(target)) {
            moves.push({ from, to, shot: true });
          }
        }
      }
      if (!p.demon || p.t !== 'j') continue;
    }

    if (!p.demon && (p.t === 'k' || p.t === 'n' || p.t === 'e' || p.t === 'c')) {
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
      if (!p.demon) {
        for (const [dr, df] of KING_D) {
          const to = stepTo(dr, df);
          if (to >= 0 && canLand(to)) moves.push({ from, to });
        }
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

    if ((p.t === 'p' || p.t === 'm' || p.demon) && m.to === st.ep && !captured) {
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

  if (p.t === 'u' && p.form === 2 && !m.possess && !m.leave) {
    const anchor = board.findIndex((piece) => piece?.t === 'u' && piece.id === p.id);
    if (anchor >= 0) hulkArea(board, anchor, effects, deaths);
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
    && (p.t === 'p' || p.t === 'm' || p.demon) && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : null;
  const resetsHalfmove = p.t === 'p' || p.t === 'd' || Boolean(captured) || Boolean(m.shot) || Boolean(m.hp) || Boolean(m.jump) || deaths.length > 0;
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
  };
}

export function legalMoves(st) {
  const us = st.turn;
  const legal = pseudoMoves(st, us).filter((m) => {
    const next = applyMove(st, m);
    return next && !inCheck(next.board, us);
  });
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
