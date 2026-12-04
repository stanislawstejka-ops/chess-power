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
  h: 'Hopper', c: 'Chancellor', e: 'Ranger', a: 'Catapult', j: 'Gojo', t: 'Teleporter', d: 'DID',
};
// How each piece moves, and its ability if it has one (null = movement only).
export const PIECE_INFO = {
  k: { move: 'Moves 1 square in any direction. Checkmate ends the game.', ability: null },
  q: { move: 'Slides any number of squares straight or diagonally.', ability: null },
  r: { move: 'Slides any number of squares along a row or file.', ability: null },
  b: { move: 'Slides any number of squares diagonally.', ability: null },
  n: { move: 'Jumps in an L shape: 2 squares one way and 1 square sideways. Jumps over other pieces.', ability: null },
  p: { move: 'Moves 1 square forward (2 from its starting row). Captures 1 square diagonally forward. Promotes on the last row.', ability: 'While you have a DID on the board, each of your pawns can use JUMP to damage one enemy piece anywhere on the board. Each pawn has its own cooldown.' },
  h: { move: 'Steps 1 square diagonally to an empty square. Captures by jumping over exactly one piece diagonally to an enemy 2 squares away.', ability: null },
  c: { move: 'Moves like a Rook and a Knight combined.', ability: null },
  e: { move: 'Moves like a Knight, or 1 square up, down, left or right.', ability: null },
  a: { move: 'Moves 1 or 2 squares up, down, left or right to empty squares.', ability: 'Can shoot a non-King enemy exactly 2 squares away in a straight line without moving. A shot deals 1 damage.' },
  j: { move: 'Moves 1 square in any direction, to an empty square or capturing an enemy.', ability: 'Max one Gojo per army. After Gojo makes 2 moves, each turn you choose: a normal move (1 square) or the Hollow Purple ability. Hollow Purple: red and blue orbs merge in front of Gojo and fire along any queen line; Gojo stays where he is and every piece on the line up to the target square is destroyed, including your own. It cannot destroy a King and can be used any number of times.' },
  t: { move: 'Slides any number of squares diagonally, like a Bishop.', ability: 'Once per game, instead of moving, it can teleport to any empty square.' },
  d: { move: 'Moves like a pawn: 1 square forward, or 2 from its starting row; captures 1 square diagonally forward. DID does not promote.', ability: 'While DID is on the board, all of its owner’s Pawns gain JUMP. DID has 3 HP.' },
};

export const COSTS = { p: 0.5, n: 2, b: 2, r: 2, q: 4, k: 0, h: 3, c: 5, e: 4, a: 4, j: 5, t: 4, d: 3 };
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
  return board.some((piece) => piece && piece.t === 'd' && piece.c === color);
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
    for (const [sq, t] of layouts[c]) board[sq] = { id: nextPieceId++, t, c, hp: maxHpFor(t) };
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
  switch (p.t) {
    case 'p': case 'd': return dr === (p.c === 'w' ? -1 : 1) && Math.abs(df) === 1;
    case 'n': return knight;
    case 'k': return adjacent;
    case 'j': return adjacent;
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
    if (p && p.c === by && attacks(board, i, p, sq)) return true;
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
      const target = board[to];
      if (target) {
        if (target.c === enemy && target.t !== 'k') moves.push({ from, to });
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
    if (!p || p.c !== color) continue;
    const r = rowOf(from);
    const f = colOf(from);
    const canLand = (to) => !board[to] || (board[to].c === enemy && board[to].t !== 'k');
    const stepTo = (dr, df) => (inside(r + dr, f + df) ? (r + dr) * 8 + f + df : -1);

    if (p.t === 'p' || p.t === 'd') {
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
        const target = board[to];
        if ((target && target.c === enemy && target.t !== 'k') || (!target && to === st.ep)) addPawnMove(to);
      }
      if (p.t === 'p' && hasDid(board, color)
        && (p.jumpReadyAt ?? 0) <= (st.turnCount?.[color] ?? 0)) {
        for (let to = 0; to < 64; to++) {
          if (board[to] && board[to].c === enemy && board[to].t !== 'k') moves.push({ from, to, jump: true });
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
      if (st.gojo[color] >= 2) {
        for (const [dr, df] of [...BISHOP_D, ...ROOK_D]) {
          let nr = r + dr;
          let nf = f + df;
          let hit = false; // only lines that destroy at least one piece are useful targets
          while (inside(nr, nf)) {
            const to = nr * 8 + nf;
            // Hollow Purple cannot destroy a King, so the line ends before one.
            if (board[to] && board[to].t === 'k') break;
            if (board[to]) hit = true;
            if (hit) moves.push({ from, to, hp: true });
            nr += dr;
            nf += df;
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
          if (board[one] && board[two] && board[two].c === enemy && board[two].t !== 'k') moves.push({ from, to: two });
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
        if (shot >= 0 && board[shot] && board[shot].c === enemy && board[shot].t !== 'k') moves.push({ from, to: shot, shot: true });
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
  const captured = board[m.to];
  const teleported = { ...st.teleported };
  const turnCount = { ...(st.turnCount || { w: 0, b: 0 }) };

  if (m.jump) {
    const pawn = { ...p, jumpReadyAt: (turnCount[p.c] ?? 0) + 2 };
    board[m.from] = pawn;
    const target = board[m.to];
    if (target) {
      const hp = (target.hp ?? maxHpFor(target.t)) - 1;
      board[m.to] = hp > 0 ? { ...target, hp } : null;
    }
  } else if (m.hp) {
    // Hollow Purple: Gojo stays on his square; every piece on the line up to and including the target square is destroyed.
    const step = Math.sign(rowOf(m.to) - rowOf(m.from)) * 8 + Math.sign(colOf(m.to) - colOf(m.from));
    for (let s = m.from + step; ; s += step) {
      board[s] = null;
      if (s === m.to) break;
    }
  } else if (m.shot) {
    // Catapult shots deal one hit of damage; the Catapult stays on its square.
    const target = board[m.to];
    if (target && target.t !== 'k') {
      const hp = (target.hp ?? maxHpFor(target.t)) - 1;
      board[m.to] = hp > 0 ? { ...target, hp } : null;
    }
  } else {
    board[m.from] = null;

    if (p.t === 'p' && m.to === st.ep && !captured) {
      // En passant: the captured pawn sits directly behind the target square.
      board[m.to + (p.c === 'w' ? 8 : -8)] = null;
    }

    board[m.to] = m.promo ? { ...p, t: m.promo, hp: maxHpFor(m.promo) } : p;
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

  const castling = { w: { ...st.castling.w }, b: { ...st.castling.b } };
  if (p.t === 'k') {
    castling[p.c].k = false;
    castling[p.c].q = false;
  }
  const corners = [[0, 'b', 'q'], [7, 'b', 'k'], [56, 'w', 'q'], [63, 'w', 'k']];
  for (const [sq, owner, side] of corners) {
    if (m.from === sq || m.to === sq) castling[owner][side] = false;
    // A rook destroyed by Hollow Purple also removes the castling right.
    if (!(board[sq] && board[sq].t === 'r' && board[sq].c === owner)) castling[owner][side] = false;
  }

  const gojo = { ...st.gojo };
  if (p.t === 'j') gojo[p.c] += 1;

  const ep = !m.shot && !m.hp && !m.jump && p.t === 'p' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : null;
  const resetsHalfmove = p.t === 'p' || p.t === 'd' || Boolean(captured) || Boolean(m.shot) || Boolean(m.hp) || Boolean(m.jump);
  turnCount[p.c] = (turnCount[p.c] ?? 0) + 1;

  return {
    board,
    turn: opponent(st.turn),
    castling,
    ep,
    halfmove: resetsHalfmove ? 0 : st.halfmove + 1,
    fullmove: st.turn === 'b' ? st.fullmove + 1 : st.fullmove,
    last: { from: m.from, to: m.to, promo: m.promo || null, hp: Boolean(m.hp), jump: Boolean(m.jump), shot: Boolean(m.shot) },
    teleported,
    gojo,
    turnCount,
  };
}

export function legalMoves(st) {
  const us = st.turn;
  return pseudoMoves(st, us).filter((m) => !inCheck(applyMove(st, m).board, us));
}

// Returns the legal move for from/to. Promotion piece, teleport and Hollow Purple choose between candidates.
export function findLegalMove(st, from, to, promo, tele = false, hp = false, jump = false) {
  const candidates = legalMoves(st).filter((m) => m.from === from && m.to === to);
  return candidates.find((m) => Boolean(m.tele) === Boolean(tele)
    && Boolean(m.hp) === Boolean(hp)
    && Boolean(m.jump) === Boolean(jump)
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
const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0, h: 300, c: 800, e: 350, a: 350, j: 150, t: 400, d: 280 };
const SEARCH_DEPTH = { medium: 2, hard: 3 };

function materialScore(st, me) {
  let score = 0;
  for (const p of st.board) {
    if (p) score += (p.c === me ? 1 : -1) * VALUE[p.t] * ((p.hp ?? maxHpFor(p.t)) / maxHpFor(p.t));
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
  const pool = ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p', 'n', 'n', 'b', 'b', 'r', 'r', 'h', 'c', 'e', 'a', 'j', 't', 'd'];
  for (const t of pool.sort(() => Math.random() - 0.5)) {
    const candidate = [...army, t];
    if (validateArmy(candidate) === null) army.push(t);
  }
  return army;
}
