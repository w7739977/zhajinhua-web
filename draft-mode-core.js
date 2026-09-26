'use strict';

// ============================================================
// 传牌轮询玩法（draft pass mode）纯逻辑核心
// 规则：
//   庄家起手持有自己的牌 + 1 张传入牌，选择保留一张、传递另一张；
//   传入牌按座次依次传给下一位玩家，每位玩家结合原手牌与上家传来的牌，
//   保留一张、传递另一张；轮询回到庄家手上后由庄家做最终取舍，
//   最终被舍弃的牌进入废牌区。之后的下注、开牌与经典玩法完全一致。
// ============================================================

/**
 * 构造传牌顺序：庄家在首位，其余玩家按房间座次跟在后面。
 * @param {Array<{openId:string, spectating:boolean}>} roundPlayers
 * @param {string} dealerOpenId
 * @returns {string[]} openId 顺序（庄家在前）
 */
function buildDraftOrder(roundPlayers, dealerOpenId) {
  const active = roundPlayers.filter(p => !p.spectating);
  return [dealerOpenId, ...active.map(p => p.openId).filter(id => id !== dealerOpenId)];
}

/**
 * 判断当前持有者是否处于"最终取舍"（轮询已回到庄家）。
 * @param {{order:string[], turn:number, laps:number}} draft
 * @returns {boolean}
 */
function isFinalDraftChoice(draft) {
  return draft.turn === 0 && draft.laps > 0;
}

/**
 * 纯计算：根据 keep 选择计算保留/传递的牌。
 * @param {string|null} ownCard 当前持有者自己的手牌
 * @param {string} incoming 上家传来的牌
 * @param {'own'|'incoming'} keep 保留哪一张
 * @returns {{keptCard:string, passedCard:string}}
 */
function resolveDraftCards(ownCard, incoming, keep) {
  if (keep === 'incoming') {
    return { keptCard: incoming, passedCard: ownCard };
  }
  return { keptCard: ownCard, passedCard: incoming };
}

module.exports = {
  buildDraftOrder,
  isFinalDraftChoice,
  resolveDraftCards
};
