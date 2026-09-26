'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildDraftOrder,
  isFinalDraftChoice,
  resolveDraftCards
} = require('../draft-mode-core');

test('buildDraftOrder puts dealer first and skips spectators', () => {
  const players = [
    { openId: 'p1' }, { openId: 'p2', spectating: true },
    { openId: 'p3' }, { openId: 'd1' }
  ];
  assert.deepEqual(buildDraftOrder(players, 'd1'), ['d1', 'p1', 'p3']);
});

test('buildDraftOrder keeps array order for the rest', () => {
  const players = [{ openId: 'a' }, { openId: 'b' }, { openId: 'c' }];
  assert.deepEqual(buildDraftOrder(players, 'b'), ['b', 'a', 'c']);
});

test('isFinalDraftChoice only when back at dealer after a full lap', () => {
  assert.equal(isFinalDraftChoice({ turn: 0, laps: 0 }), false, 'dealer first pick is not final');
  assert.equal(isFinalDraftChoice({ turn: 1, laps: 0 }), false);
  assert.equal(isFinalDraftChoice({ turn: 2, laps: 1 }), false);
  assert.equal(isFinalDraftChoice({ turn: 0, laps: 1 }), true, 'wrapped back to dealer = final');
});

test('resolveDraftCards keep=own passes the incoming card', () => {
  const r = resolveDraftCards('H1', 'IN', 'own');
  assert.equal(r.keptCard, 'H1');
  assert.equal(r.passedCard, 'IN');
});

test('resolveDraftCards keep=incoming passes the original hand', () => {
  const r = resolveDraftCards('H1', 'IN', 'incoming');
  assert.equal(r.keptCard, 'IN');
  assert.equal(r.passedCard, 'H1');
});

// 模拟 3 人房完整轮询：庄家 d，玩家 p1、p2
test('full draft simulation: card visits everyone then dealer discards', () => {
  const order = ['d', 'p1', 'p2'];
  let draft = { order, turn: 0, laps: 0, incoming: 'X', discard: null };
  const cards = { d: 'D0', p1: 'P10', p2: 'P20' };

  const choose = (pid, keep) => {
    const isFinal = isFinalDraftChoice(draft);
    const { keptCard, passedCard } = resolveDraftCards(cards[pid], draft.incoming, keep);
    cards[pid] = keptCard;
    if (isFinal) {
      draft = null;
      return { discarded: passedCard };
    }
    draft.incoming = passedCard;
    draft.turn = (draft.turn + 1) % order.length;
    if (draft.turn === 0) draft.laps += 1;
    return {};
  };

  choose('d', 'own');            // 庄留 D0，传 X 给 p1
  assert.equal(draft.turn, 1);
  choose('p1', 'incoming');      // p1 换上 X，把 P10 传给 p2
  assert.equal(cards.p1, 'X');
  choose('p2', 'own');           // p2 留 P20，把 P10 传回庄家
  assert.equal(draft.turn, 0);
  assert.equal(draft.laps, 1);
  assert.equal(draft.incoming, 'P10');
  const r = choose('d', 'incoming'); // 庄家最终换上 P10，D0 进废牌区
  assert.equal(cards.d, 'P10');
  assert.equal(r.discarded, 'D0');
  assert.equal(draft, null);
});
