import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMove, armyCost, defaultLayout, findLegalMove, hasDid, inCheck, initialState,
  legalMoves, validateArmy, validateLayout,
} from './engine.js';

test('DID costs 3, fits the pawn row or back rank, and never promotes', () => {
  const army = [...Array(8).fill('p'), 'q', 'd'];
  const layout = defaultLayout('w', army);

  assert.equal(armyCost(['d']), 3);
  assert.equal(validateArmy(army), null);
  assert.equal(validateLayout('w', army, layout), null);
  assert.ok(layout.find(([sq, type]) => type === 'd')[0] >= 56);

  let state = initialState({ w: [[60, 'k'], [56, 'd']], b: [[4, 'k']] });
  assert.ok(legalMoves(state).some((move) => move.from === 56 && move.to === 48));
  assert.ok(!legalMoves(state).some((move) => move.from === 56 && move.to === 40));

  state = initialState({ w: [[60, 'k'], [8, 'd']], b: [[4, 'k']] });
  assert.ok(legalMoves(state).some((move) => move.from === 8 && move.to === 0 && !move.promo));
});

test('JUMP damages an enemy, returns the Pawn, and cools down per Pawn', () => {
  let state = initialState({
    w: [[60, 'k'], [52, 'p'], [53, 'p'], [48, 'd']],
    b: [[4, 'k'], [8, 'r']],
  });
  const firstPawnId = state.board[52].id;

  assert.equal(state.board[52].hp, 2);
  assert.equal(state.board[48].hp, 3);
  assert.equal(findLegalMove(state, 52, 8, undefined, false, false, false), null);
  assert.ok(findLegalMove(state, 52, 4, undefined, false, false, true) === null);

  state = applyMove(state, findLegalMove(state, 52, 8, undefined, false, false, true));
  assert.equal(state.board[52].id, firstPawnId);
  assert.equal(state.board[52].jumpReadyAt, 2);
  assert.equal(state.board[8].hp, 2);

  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(legalMoves(state).some((move) => move.from === 53 && move.to === 8 && move.jump));
  assert.ok(!legalMoves(state).some((move) => move.from === 52 && move.jump));

  state = applyMove(state, findLegalMove(state, 53, 8, undefined, false, false, true));
  assert.equal(state.board[8].hp, 1);
  state = applyMove(state, findLegalMove(state, 5, 4));
  assert.ok(legalMoves(state).some((move) => move.from === 52 && move.to === 8 && move.jump));
  assert.ok(!legalMoves(state).some((move) => move.from === 53 && move.jump));

  state = applyMove(state, findLegalMove(state, 52, 8, undefined, false, false, true));
  assert.equal(state.board[8], null);
  assert.equal(state.board[52].id, firstPawnId);
});

test('losing one DID preserves JUMP; losing the last removes it', () => {
  let state = initialState({
    w: [[60, 'k'], [52, 'p'], [24, 'd'], [25, 'd']],
    b: [[4, 'k'], [8, 'a'], [9, 'a']],
  });
  state.turn = 'b';
  state.board[24].hp = 1;
  state = applyMove(state, findLegalMove(state, 8, 24));

  assert.equal(state.board[24], null);
  assert.ok(hasDid(state.board, 'w'));
  assert.ok(legalMoves(state).some((move) => move.from === 52 && move.jump));

  state.turn = 'b';
  state.board[25].hp = 1;
  state = applyMove(state, findLegalMove(state, 9, 25));
  assert.equal(state.board[25], null);
  assert.ok(!hasDid(state.board, 'w'));
  assert.ok(!legalMoves(state).some((move) => move.from === 52 && move.jump));
});

test('Catapult shots damage but cannot hit a King; ordinary captures remain instant', () => {
  let state = initialState({
    w: [[60, 'k'], [52, 'p'], [24, 'd']],
    b: [[4, 'k'], [8, 'a']],
  });
  state.turn = 'b';
  state = applyMove(state, findLegalMove(state, 8, 24));
  assert.equal(state.board[24].hp, 2);

  const kingTarget = initialState({ w: [[24, 'k']], b: [[4, 'k'], [8, 'a']] });
  kingTarget.turn = 'b';
  assert.equal(findLegalMove(kingTarget, 8, 24), null);
  assert.equal(inCheck(kingTarget.board, 'w'), false);

  const kingCapture = initialState({ w: [[60, 'k'], [0, 'r']], b: [[4, 'k']] });
  assert.equal(findLegalMove(kingCapture, 0, 4), null);

  const capture = initialState({ w: [[60, 'k'], [0, 'r']], b: [[4, 'k'], [8, 'n']] });
  const captureMove = findLegalMove(capture, 0, 8);
  assert.ok(captureMove);
  const capturedState = applyMove(capture, captureMove);
  assert.equal(capturedState.board[8].hp, 3);
  assert.equal(capturedState.board[0], null);
});

test('classic chess opening move counts remain unchanged', () => {
  const army = [...Array(8).fill('p'), 'n', 'n', 'b', 'b', 'r', 'r', 'q'];
  const state = initialState({ w: defaultLayout('w', army), b: defaultLayout('b', army) });
  const perft = (position, depth) => depth === 0 ? 1
    : legalMoves(position).reduce((sum, move) => sum + perft(applyMove(position, move), depth - 1), 0);

  assert.equal(perft(state, 1), 20);
  assert.equal(perft(state, 2), 400);
  assert.equal(perft(state, 3), 8902);
});
