// テーブルの演出のうち、画面全体にまたがるもの（小判の移動、金箔）と、数字の動き
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { GameView } from '@unpoker/core';
import { PAYOUT_DELAY } from '../cues.ts';
import { Chips } from './bits.tsx';
import './fx.css';

/** 数字を前の値から新しい値へ動かす（小判が着いてから増えて見えるよう、delay 秒待てる） */
export function CountChips({ n, delay = 0, className }: { n: number; delay?: number; className?: string }) {
  const [v, setV] = useState(n);
  const shown = useRef(n);
  const reduce = useReducedMotion();
  useEffect(() => {
    const from = shown.current;
    if (from === n) return;
    if (reduce) {
      shown.current = n;
      setV(n);
      return;
    }
    let raf = 0;
    const t0 = performance.now() + delay * 1000;
    const step = (t: number) => {
      const k = Math.max(0, Math.min(1, (t - t0) / 600));
      shown.current = Math.round(from + (n - from) * (1 - (1 - k) ** 3));
      setV(shown.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Chips n={v} className={className} />;
}

interface Flight {
  id: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
  coins: number;
  delay: number;
}

const FLY_SEC = 0.6;
const centerOf = (sel: string) => {
  const r = document.querySelector(sel)?.getBoundingClientRect();
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
};

/**
 * 小判の移動。賭け金と参加費は席 → ポット、結果ではポット → 勝者（ナッツの増額は敗者 → 勝者）。
 * 行き先は画面の要素（[data-chips="席"] と [data-pot]）の位置から求める。途中から開いたときは動かさない
 */
export function CoinFlights({ g, gameNo }: { g: GameView; gameNo: number }) {
  const reduce = useReducedMotion();
  const [flights, setFlights] = useState<Flight[]>([]);
  const prev = useRef<{ gameNo: number; fees: number[]; phase: string } | null>(null);
  const seq = useRef(0);
  useLayoutEffect(() => {
    const cur = { gameNo, fees: g.seats.map((x) => x.challengeFee), phase: g.phase };
    const p = prev.current;
    prev.current = cur;
    if (reduce) return;
    const pot = centerOf('[data-pot]');
    const seat = (i: number) => centerOf(`[data-chips="${i}"]`);
    const out: Flight[] = [];
    const add = (from: Flight['from'] | null, to: Flight['to'] | null, coins: number, delay: number) => {
      if (from && to) out.push({ id: seq.current++, from, to, coins, delay });
    };
    const fresh = g.phase === 'placement' && g.seats.every((x) => x.peekedCount === 0);
    if ((!p && fresh) || (p && p.gameNo !== gameNo)) g.seats.forEach((_, i) => add(seat(i), pot, 3, 0.5 + i * 0.06));
    else if (p) {
      cur.fees.forEach((f, i) => f > (p.fees[i] ?? 0) && add(seat(i), pot, 3, 0.75));
      if (cur.phase === 'result' && p.phase !== 'result' && g.result) {
        const r = g.result;
        const d = PAYOUT_DELAY + (r.nut ? 0.5 : 0);
        for (const w of r.winners) {
          add(pot, seat(w), 7, d);
          r.nutPaid.forEach((v, i) => v > 0 && add(seat(i), seat(w), 3, d + 0.35));
        }
      }
    }
    if (!out.length) return;
    setFlights((x) => [...x, ...out]);
    const ids = new Set(out.map((x) => x.id));
    // 片付け。次の移動が始まっても取り消さない
    setTimeout(() => setFlights((x) => x.filter((y) => !ids.has(y.id))), 4500);
  });
  return (
    <div className="coin-layer" aria-hidden="true">
      {flights.flatMap((f) =>
        Array.from({ length: f.coins }, (_, k) => {
          const jx = ((k * 37) % 26) - 13;
          const jy = ((k * 53) % 22) - 11;
          return (
            <motion.i
              key={`${f.id}-${k}`}
              className="coin fly"
              initial={{ x: f.from.x + jx, y: f.from.y + jy, opacity: 0, scale: 0.6 }}
              animate={{ x: f.to.x + jx * 0.3, y: f.to.y + jy * 0.3, opacity: [0, 1, 1, 0], scale: [0.6, 1.15, 1, 0.8] }}
              transition={{ delay: f.delay + k * 0.055, duration: FLY_SEC, ease: [0.5, 0, 0.2, 1], opacity: { delay: f.delay + k * 0.055, duration: FLY_SEC, times: [0, 0.12, 0.85, 1] } }}
            />
          );
        }),
      )}
    </div>
  );
}

/** 金箔が舞い落ちる（優勝、ナッツ） */
export function GoldLeaf({ count = 36 }: { count?: number }) {
  const reduce = useReducedMotion();
  const bits = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: (i * 61.8) % 100,
        size: 6 + ((i * 7) % 9),
        fall: 5 + ((i * 13) % 40) / 10,
        wait: ((i * 29) % 50) / 10,
        drift: ((i * 17) % 90) - 45,
      })),
    [count],
  );
  if (reduce) return null;
  return (
    <div className="leaf-layer" aria-hidden="true">
      {bits.map((b, i) => (
        <i
          key={i}
          style={{ left: `${b.left}%`, width: b.size, height: b.size * 0.7, animationDuration: `${b.fall}s`, animationDelay: `${b.wait}s`, ['--drift' as string]: `${b.drift}px` } as CSSProperties}
        />
      ))}
    </div>
  );
}
