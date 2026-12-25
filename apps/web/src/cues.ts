// どの場面で何を鳴らすか。前と今の状態を比べて決める（音は出さないので、テストで確かめられる）
import { categoryOf, type GameView } from '@unpoker/core';
import { visibleBest } from './game.ts';
import type { RoomView } from './net.ts';
import type { Cue } from './sound.ts';

/** 席の並び（テーブルの画面と同じ）。音の左右もこれで決める */
export const SIDES: Record<number, ('bottom' | 'left' | 'top' | 'right')[]> = {
  2: ['bottom', 'top'],
  3: ['bottom', 'left', 'right'],
  4: ['bottom', 'left', 'top', 'right'],
};
export const seatPan = (seat: number, n: number): number => {
  const s = (SIDES[n] ?? SIDES[4]!)[seat];
  return s === 'left' ? -1 : s === 'right' ? 1 : 0;
};

/** 場札公開で k 枚目の伏せ札がめくれるまでの秒数（画面と音で同じ値を使う） */
export const boardFlipDelay = (k: number) => 0.4 + k * 1.1;

/** 仮順位は最下位から順に押印し、1 位は最後（ux.md 3 章） */
export function stampDelay(g: GameView, seat: number): number {
  const p = g.provisional!;
  const order = [...p.scores.keys()].sort((a, b) => p.scores[a]! - p.scores[b]!);
  return 0.3 + order.indexOf(seat) * 0.9;
}

/** 結果の画面で、小判がポットから勝者へ動き始めるまでの秒数 */
export const PAYOUT_DELAY = 1.1;

// ---------------------------------------------------------------- テーブル

export interface TableSnap {
  gameNo: number;
  phase: GameView['phase'];
  /** 席ごとの、公開フェーズでめくれた枚数 */
  revealed: number[];
  placed: boolean[];
  /** 席ごとの、今見えている札で作れる役の種類（公開フェーズだけ。ほかは null） */
  cats: (number | null)[];
  /** 席ごとに払った参加費と、追加の料金 */
  fees: number[];
  extras: number[];
  challenged: boolean;
  specials: number;
}

export const tableSnap = (s: RoomView, g: GameView): TableSnap => ({
  gameNo: s.gameNo,
  phase: g.phase,
  revealed: g.seats.map((x) => x.revealed.length),
  placed: g.seats.map((x) => x.placed),
  cats: g.seats.map((x) => {
    const v = g.phase === 'reveal' ? visibleBest(x, g.board) : null;
    return v ? categoryOf(v.score) : null;
  }),
  fees: g.seats.map((x) => x.challengeFee),
  extras: g.seats.map((x) => x.peekFee + x.adviceFee),
  challenged: g.challenge !== null,
  specials: g.special?.used.length ?? 0,
});

/** テーブルの音。開いた直後（prev が無い）は、途中から見ているだけなので鳴らさない */
export function tableCues(prev: TableSnap | null, cur: TableSnap, g: GameView): Cue[] {
  // 対局の 1 ゲーム目は、クレジットを買う画面から切り替わるので prev が無い。配ったばかりなら配る音を鳴らす
  const fresh = cur.phase === 'placement' && g.seats.every((x) => x.peekedCount === 0);
  if (!prev && !fresh) return [];
  const n = g.seats.length;
  const pan = (i: number) => seatPan(i, n);
  if (!prev || prev.gameNo !== cur.gameNo) {
    // 配る: 席を順に回る。賭け金が中央へ集まる
    const out: Cue[] = Array.from({ length: n * 2 }, (_, i) => ({ name: 'deal', delay: i * 0.085, pan: pan(i % n) }));
    return [...out, { name: 'coins', delay: 0.75, n: n * 2 }];
  }
  const out: Cue[] = [];
  if (cur.phase !== prev.phase) {
    if (cur.phase === 'boardReveal') {
      const hidden = g.boardOwners.filter((o) => o !== null).length;
      for (let k = 0; k < hidden; k++) out.push({ name: 'flip', delay: boardFlipDelay(k) });
    }
    if (cur.phase === 'ranking') {
      const top = Math.max(...g.provisional!.scores);
      g.seats.forEach((_, i) => out.push({ name: 'stamp', delay: stampDelay(g, i), pan: pan(i), n: g.provisional!.scores[i] === top ? 3 : 1 }));
    }
    if (cur.phase === 'result' && g.result) {
      const r = g.result;
      const w = r.winners[0]!;
      out.push({ name: 'win', delay: 0.2, n: categoryOf(r.scores[w]!) });
      if (r.nut) out.push({ name: 'nut', delay: 1 });
      for (const i of r.winners) out.push({ name: 'coins', delay: PAYOUT_DELAY + (r.nut ? 0.5 : 0), pan: pan(i), n: 8 });
      r.stacks.forEach((v, i) => {
        if (v === 0) out.push({ name: 'bust', delay: 2.4, pan: pan(i) });
      });
    }
  }
  for (let i = 0; i < n; i++) {
    if (cur.phase === 'placement' && cur.placed[i] && !prev.placed[i]) out.push({ name: 'place', pan: pan(i) });
    if (cur.revealed[i]! > (prev.revealed[i] ?? 0)) {
      out.push({ name: 'flip', pan: pan(i) });
      const a = prev.cats[i];
      const b = cur.cats[i];
      if (a != null && b != null && b > a) out.push({ name: 'rise', delay: 0.4, pan: pan(i), n: b });
    }
    if (cur.extras[i]! > (prev.extras[i] ?? 0)) out.push({ name: 'coin', pan: pan(i) });
    if (cur.fees[i]! > (prev.fees[i] ?? 0)) out.push({ name: 'coins', delay: 0.9, pan: pan(i), n: 4 });
  }
  if (cur.challenged && !prev.challenged) out.push({ name: 'challenge' });
  if (cur.specials > prev.specials) out.push({ name: 'special' });
  return out;
}

// ---------------------------------------------------------------- スマホ

export interface PhoneSnap {
  gameNo: number;
  phase: string;
  peeked: number;
  revealed: number;
  paid: number;
  /** いま自分が操作する番か（操作の種類ごとの鍵。待つだけなら null） */
  turn: string | null;
}

/** 自分がいま操作する場面なら、その種類。待つだけなら null */
export function myTurn(g: GameView): string | null {
  if (g.you === null) return null;
  const me = g.seats[g.you]!;
  if (g.special?.passing && g.special.passing.myPick === null) return 'pass';
  switch (g.phase) {
    case 'placement':
      return me.arranged ? null : 'placement';
    case 'reveal':
      return g.revealTurn === g.you ? 'reveal' : null;
    case 'declare':
      return g.provisional?.lasts.includes(g.you) && !me.declareDone ? 'declare' : null;
    case 'join':
      return g.challenge?.optional.includes(g.you) && !me.joinDone ? 'join' : null;
    case 'swap':
      return g.challenge?.roller === g.you && g.challenge.roulette !== 'stopped' ? 'roulette' : null;
    default:
      return null;
  }
}

export const phoneSnap = (gameNo: number, g: GameView): PhoneSnap => {
  const me = g.seats[g.you!]!;
  return { gameNo, phase: g.phase, peeked: me.peekedCount, revealed: me.revealed.length, paid: me.peekFee + me.adviceFee, turn: myTurn(g) };
};

/**
 * スマホの音: 自分の操作と、自分の番の知らせだけ（場の音はテーブルから出る）。
 * withTable が false（iPad なしで遊ぶ）なら、勝ち負けも手元で鳴らす
 */
export function phoneCues(prev: PhoneSnap | null, cur: PhoneSnap, g: GameView, withTable: boolean): Cue[] {
  if (!prev) return [];
  const out: Cue[] = [];
  if (cur.turn && cur.turn !== prev.turn) out.push({ name: 'turn', delay: cur.turn === 'placement' ? 0.8 : 0 });
  if (prev.gameNo !== cur.gameNo) return out;
  if (cur.paid > prev.paid) out.push({ name: 'coin' });
  if (cur.peeked > prev.peeked || cur.revealed > prev.revealed) out.push({ name: 'flip' });
  if (cur.phase === 'result' && prev.phase !== 'result' && !withTable && g.result && !g.result.winners.includes(g.you!)) out.push({ name: 'lose', delay: 0.6 });
  return out;
}

/** 残り時間の合図を鳴らす時刻（今からのミリ秒と残り秒数）。短い持ち時間では鳴らさない */
export function countdownTicks(leftMs: number, totalMs: number): { inMs: number; n: number }[] {
  if (totalMs < 8_000) return [];
  return [5, 4, 3, 2, 1].map((n) => ({ inMs: leftMs - n * 1000, n })).filter((x) => x.inMs >= 0);
}
