// Chess rules engine shared by the server (move validation) and the browser client.
//
// Board: array of 64 squares, index 0 = a8 (top-left from White's view), index 63 = h1.
// Piece: { t: type, c: 'w' | 'b' }, or null for an empty square.
//
// Piece types:
//   p = Pawn    – classic pawn
//   s = Scout   – NEW: moves like a pawn, and may also step diagonally forward into an empty square
//   l = Lancer  – NEW: moves 1 or 2 squares straight forward from ANY rank, captures diagonally forward
//   n, b, r, q, k – knight, bishop, rook, queen, king (standard)

export const PIECE_NAMES = {
  p: 'Pawn', s: 'Scout', l: 'Lancer', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King',
};

const PAWN_TYPES = ['p', 's', 'l'];
const PROMOTION_TYPES = ['q', 'r', 'b', 'n'];
const KNIGHT_D = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const BISHOP_D = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_D = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export const rowOf = (i) => i >> 3;
export const colOf = (i) => i & 7;
const inside = (r, f) => r >= 0 && r < 8 && f >= 0 && f < 8;
const opponent = (c) => (c === 'w' ? 'b' : 'w');

export const sqName = (i) => 'abcdefgh'[colOf(i)] + (8 - rowOf(i));

export function initialState({ newPawns = true } = {}) {
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  const board = Array(64).fill(null);
  for (let f = 0; f < 8; f++) {
    board[f] = { t: back[f], c: 'b' };
    board[8 + f] = { t: 'p', c: 'b' };
    board[48 + f] = { t: 'p', c: 'w' };
    board[56 + f] = { t: back[f], c: 'w' };
  }
  if (newPawns) {
    // Each side swaps its b-pawn for a Lancer and its g-pawn for a Scout.
    board[9] = { t: 'l', c: 'b' };
    board[14] = { t: 's', c: 'b' };
    board[49] = { t: 'l', c: 'w' };
    board[54] = { t: 's', c: 'w' };
  }
  return {
    board,
    turn: 'w',
    castling: { w: { k: true, q: true }, b: { k: true, q: true } },
    ep: null,
    halfmove: 0,
    fullmove: 1,
    last: null,
  };
}

export function isAttacked(board, sq, by) {
  const r = rowOf(sq);
  const f = colOf(sq);

  // Pawn-like attackers (pawn, scout, lancer) capture one step diagonally forward.
  const attackerRow = r - (by === 'w' ? -1 : 1);
  for (const df of [-1, 1]) {
    if (!inside(attackerRow, f + df)) continue;
    const p = board[attackerRow * 8 + f + df];
    if (p && p.c === by && PAWN_TYPES.includes(p.t)) return true;
  }

  for (const [dr, df] of KNIGHT_D) {
    if (!inside(r + dr, f + df)) continue;
    const p = board[(r + dr) * 8 + f + df];
    if (p && p.c === by && p.t === 'n') return true;
  }

  for (const [dr, df] of KING_D) {
    if (!inside(r + dr, f + df)) continue;
    const p = board[(r + dr) * 8 + f + df];
    if (p && p.c === by && p.t === 'k') return true;
  }

  const rayAttacked = (dirs, sliderTypes) => {
    for (const [dr, df] of dirs) {
      let nr = r + dr;
      let nf = f + df;
      while (inside(nr, nf)) {
        const p = board[nr * 8 + nf];
        if (p) {
          if (p.c === by && sliderTypes.includes(p.t)) return true;
          break;
        }
        nr += dr;
        nf += df;
      }
    }
    return false;
  };
  return rayAttacked(BISHOP_D, ['b', 'q']) || rayAttacked(ROOK_D, ['r', 'q']);
}

export function inCheck(board, color) {
  const king = board.findIndex((p) => p && p.t === 'k' && p.c === color);
  if (king < 0) return false;
  return isAttacked(board, king, opponent(color));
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

    if (PAWN_TYPES.includes(p.t)) {
      const addPawnMove = (to) => {
        if (rowOf(to) === lastRow) {
          for (const promo of PROMOTION_TYPES) moves.push({ from, to, promo });
        } else {
          moves.push({ from, to });
        }
      };

      const r1 = r + fwd;
      if (inside(r1, f) && !board[r1 * 8 + f]) {
        addPawnMove(r1 * 8 + f);
        const r2 = r + 2 * fwd;
        const canDouble = p.t === 'l' || r === homeRow;
        if (canDouble && inside(r2, f) && !board[r2 * 8 + f]) addPawnMove(r2 * 8 + f);
      }

      for (const df of [-1, 1]) {
        if (!inside(r1, f + df)) continue;
        const to = r1 * 8 + f + df;
        const target = board[to];
        if (p.t === 'l') {
          if (target && target.c === enemy) addPawnMove(to);
        } else if (target && target.c === enemy) {
          addPawnMove(to);
        } else if (!target && to === st.ep && p.t === 'p') {
          addPawnMove(to);
        } else if (!target && p.t === 's') {
          // Scout's extra diagonal step (non-capturing).
          addPawnMove(to);
        }
      }
      continue;
    }

    if (p.t === 'n' || p.t === 'k') {
      const deltas = p.t === 'n' ? KNIGHT_D : KING_D;
      for (const [dr, df] of deltas) {
        if (!inside(r + dr, f + df)) continue;
        const to = (r + dr) * 8 + f + df;
        const target = board[to];
        if (!target || target.c === enemy) moves.push({ from, to });
      }
    }

    if (p.t === 'b' || p.t === 'r' || p.t === 'q') {
      const dirs = p.t === 'b' ? BISHOP_D : p.t === 'r' ? ROOK_D : [...BISHOP_D, ...ROOK_D];
      for (const [dr, df] of dirs) {
        let nr = r + dr;
        let nf = f + df;
        while (inside(nr, nf)) {
          const to = nr * 8 + nf;
          const target = board[to];
          if (target) {
            if (target.c === enemy) moves.push({ from, to });
            break;
          }
          moves.push({ from, to });
          nr += dr;
          nf += df;
        }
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
  board[m.from] = null;

  if (p.t === 'p' && m.to === st.ep && !captured) {
    // En passant: the captured pawn sits directly behind the target square.
    board[m.to + (p.c === 'w' ? 8 : -8)] = null;
  }

  board[m.to] = m.promo ? { t: m.promo, c: p.c } : p;

  if (p.t === 'k' && Math.abs(m.to - m.from) === 2) {
    if (m.to > m.from) {
      board[m.from + 1] = board[m.from + 3];
      board[m.from + 3] = null;
    } else {
      board[m.from - 1] = board[m.from - 4];
      board[m.from - 4] = null;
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
  }

  const ep = p.t === 'p' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : null;
  const resetsHalfmove = PAWN_TYPES.includes(p.t) || Boolean(captured);

  return {
    board,
    turn: opponent(st.turn),
    castling,
    ep,
    halfmove: resetsHalfmove ? 0 : st.halfmove + 1,
    fullmove: st.turn === 'b' ? st.fullmove + 1 : st.fullmove,
    last: { from: m.from, to: m.to, promo: m.promo || null },
  };
}

export function legalMoves(st) {
  const us = st.turn;
  return pseudoMoves(st, us).filter((m) => !inCheck(applyMove(st, m).board, us));
}

// Returns the legal move matching from/to (and promotion piece if the move is a promotion).
export function findLegalMove(st, from, to, promo) {
  const candidates = legalMoves(st).filter((m) => m.from === from && m.to === to);
  if (candidates.length === 0) return null;
  if (candidates[0].promo) return candidates.find((m) => m.promo === (promo || 'q')) || null;
  return candidates[0];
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
