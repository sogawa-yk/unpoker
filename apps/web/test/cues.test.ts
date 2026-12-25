import { describe, expect, it } from 'vitest';
import { apply, evaluate, newGame, pendingSeats, seededRng, viewFor, type GameAction, type GameState, type GameView } from '@unpoker/core';
import { countdownTicks, phoneCues, phoneSnap, tableCues, tableSnap, type TableSnap } from '../src/cues.ts';
import { bestFive, matchHighlights, winningCards } from '../src/game.ts';
import type { RoomView } from '../src/net.ts';
import type { Cue } from '../src/sound.ts';

const room = (gameNo: number) => ({ gameNo }) as RoomView;
const start = (n: number, seed: number) => newGame({ players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, chips: 1000 })), bet: 100, dealer: 0 }, seededRng(seed));

/** 最下位が宣言し、全員が乗って、結果まで進める。1 手ごとに state を渡す */
function playThrough(g: GameState, seed: number, each: (g: GameState) => void) {
  const rng = seededRng(seed);
  each(g);
  for (let i = 0; g.phase !== 'result' && i < 300; i++) {
    const pend = pendingSeats(g);
    const seat = pend[0]!;
    let a: GameAction = pend.length ? { type: 'timeout' } : { type: 'advance' };
    if (g.phase === 'declare') a = { type: 'declare', seat, yes: true };
    if (g.phase === 'join') a = { type: 'join', seat, yes: true };
    g = apply(g, a, rng);
    each(g);
  }
  return g;
}

function tableRun(n: number, seed: number) {
  let prev: TableSnap | null = null;
  const log: { phase: string; cues: Cue[] }[] = [];
  const end = playThrough(start(n, seed), seed, (g) => {
    const v = viewFor(g, { kind: 'table' });
    const cur = tableSnap(room(1), v);
    log.push({ phase: v.phase, cues: tableCues(prev, cur, v) });
    prev = cur;
  });
  return { log, end, all: log.flatMap((x) => x.cues) };
}

describe('テーブルの音', () => {
  it('場札の公開では、人数に関係なく、伏せてあった 4 枚ぶんのめくる音が鳴る', () => {
    for (const n of [2, 3, 4]) {
      const { log } = tableRun(n, 7);
      const flips = log.find((x) => x.phase === 'boardReveal')!.cues.filter((c) => c.name === 'flip');
      expect(flips, `${n} 人`).toHaveLength(4);
      expect(new Set(flips.map((c) => c.delay)).size).toBe(4);
    }
  });

  it('1 ゲーム目でも配る音が鳴り、途中から開いたときは鳴らさない', () => {
    const { log } = tableRun(4, 3);
    expect(log[0]!.cues.map((c) => c.name)).toContain('deal');
    const mid = log.length > 3 ? apply(start(4, 3), { type: 'peek', seat: 0, index: 0 }, seededRng(1)) : start(4, 3);
    const v = viewFor(mid, { kind: 'table' });
    expect(tableCues(null, tableSnap(room(1), v), v)).toEqual([]);
  });

  it('仮順位は最下位から順に押し、1 位だけ強い。結果は勝ちの音と小判が 1 度ずつ', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { log, end } = tableRun(4, seed);
      const stamps = log.find((x) => x.phase === 'ranking')!.cues.filter((c) => c.name === 'stamp').sort((a, b) => a.delay! - b.delay!);
      expect(stamps).toHaveLength(4);
      expect(stamps.at(-1)!.n).toBe(3);
      const last = log.at(-1)!.cues;
      expect(last.filter((c) => c.name === 'win')).toHaveLength(1);
      expect(last.filter((c) => c.name === 'coins')).toHaveLength(end.result!.winners.length);
      expect(last.some((c) => c.name === 'nut')).toBe(end.result!.nut);
    }
  });

  it('公開中に役が上がったら、上がった先の役の高さで知らせる。宣言の太鼓は 1 回だけ', () => {
    let rises = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { all, end } = tableRun(3, seed);
      for (const c of all.filter((x) => x.name === 'rise')) {
        rises++;
        expect(c.n).toBeGreaterThanOrEqual(1);
      }
      expect(all.filter((c) => c.name === 'challenge')).toHaveLength(end.challenge ? 1 : 0);
    }
    expect(rises).toBeGreaterThan(20);
  });
});

describe('スマホの音', () => {
  const phoneRun = (withTable: boolean, seed: number) => {
    let prev: ReturnType<typeof phoneSnap> | null = null;
    const cues: Cue[] = [];
    const turns: string[] = [];
    const end = playThrough(start(3, seed), seed, (g) => {
      const v = viewFor(g, { kind: 'seat', seat: 1 });
      const cur = phoneSnap(1, v);
      if (cur.turn && cur.turn !== prev?.turn) turns.push(cur.turn);
      cues.push(...phoneCues(prev, cur, v, withTable));
      prev = cur;
    });
    return { cues, turns, end };
  };

  it('公開フェーズでは、自分の番が来るたびに知らせる', () => {
    const { cues, turns } = phoneRun(true, 5);
    expect(turns.filter((t) => t === 'reveal')).toHaveLength(6);
    // 開いた直後の配置だけは知らせない
    expect(cues.filter((c) => c.name === 'turn')).toHaveLength(turns.length - 1);
  });

  it('負けの音は、テーブルが無いときだけ手元で鳴る', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const lost = !phoneRun(false, seed).end.result!.winners.includes(1);
      expect(phoneRun(false, seed).cues.some((c) => c.name === 'lose')).toBe(lost);
      expect(phoneRun(true, seed).cues.some((c) => c.name === 'lose')).toBe(false);
    }
  });

  it('残り時間の合図は 5 秒前から。短い持ち時間や、もう過ぎた分は鳴らさない', () => {
    expect(countdownTicks(10_000, 10_000).map((x) => x.inMs)).toEqual([5000, 6000, 7000, 8000, 9000]);
    expect(countdownTicks(2_500, 10_000).map((x) => x.n)).toEqual([2, 1]);
    expect(countdownTicks(5_000, 5_000)).toEqual([]);
  });
});

describe('結果の強調と、対局の見どころ', () => {
  it('光らせる 5 枚だけで、勝った役と同じ強さになる', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { end } = tableRun(4, seed);
      const v: GameView = viewFor(end, { kind: 'table' });
      const r = v.result!;
      const lit = winningCards(v);
      for (const w of r.winners) {
        const sv = v.seats[w]!;
        const five = bestFive(r.board, sv.sets![r.bestSet[w]!]!.map((k) => sv.cards[k]!));
        expect(five).toHaveLength(5);
        expect(evaluate(five)).toBe(r.scores[w]);
        five.forEach((c) => expect(lit.has(c)).toBe(true));
      }
    }
  });

  it('勝ち数、一番大きな勝ち、一番強い役を履歴から拾う', () => {
    const d = (id: string, cat: number, declarers: string[] = []) => ({ detail: { category: { [id]: cat }, declarers } }) as never;
    const h = [
      { gameNo: 1, seatIds: ['a', 'b'], delta: { a: 300, b: -300 }, winners: ['a'], nut: false, challenged: false, ...(d('a', 2) as object) },
      { gameNo: 2, seatIds: ['a', 'b'], delta: { a: -500, b: 500 }, winners: ['b'], nut: false, challenged: true, ...(d('b', 6) as object) },
      { gameNo: 3, seatIds: ['a', 'b'], delta: { a: -100, b: 100 }, winners: ['b'], nut: false, challenged: true, ...(d('b', 1, ['b']) as object) },
    ];
    const x = matchHighlights(h as never);
    expect(x.wins).toEqual({ a: 1, b: 2 });
    expect(x.biggest).toEqual({ id: 'b', delta: 500, gameNo: 2 });
    expect(x.bestHand!.gameNo).toBe(2);
    expect(x.comeback).toEqual({ id: 'b', count: 1 });
    expect(matchHighlights([])).toEqual({ wins: {}, biggest: null, bestHand: null, comeback: null });
  });
});
