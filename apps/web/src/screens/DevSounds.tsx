// 開発用の効果音の試し聴き（/dev/sounds）。場面ごとに並べ、押すと鳴る
import { SoundButton } from '../components/TableBits.tsx';
import { play, type Cue } from '../sound.ts';
import './dev.css';

const GROUPS: { title: string; items: [string, Cue | Cue[]][] }[] = [
  {
    title: '札',
    items: [
      ['配る（4 人）', Array.from({ length: 8 }, (_, i) => ({ name: 'deal', delay: i * 0.085, pan: [0, -1, 0, 1][i % 4] }) as Cue)],
      ['めくる', { name: 'flip' }],
      ['持ち上げる', { name: 'pick' }],
      ['置く', { name: 'place' }],
    ],
  },
  {
    title: '手番と時間',
    items: [
      ['自分の番', { name: 'turn' }],
      ['残り 5 秒から', [5, 4, 3, 2, 1].map((n) => ({ name: 'count', n, delay: 5 - n }) as Cue)],
      ['長押し → 決定', [{ name: 'charge', dur: 0.6 }, { name: 'commit', delay: 0.6 }]],
      ['参加（1〜4 人目）', [1, 2, 3, 4].map((n) => ({ name: 'join', n, delay: (n - 1) * 0.5 }) as Cue)],
    ],
  },
  {
    title: '役が上がった（公開フェーズ）',
    items: [
      ['ワンペア', { name: 'rise', n: 1 }],
      ['スリーカード', { name: 'rise', n: 3 }],
      ['フラッシュ', { name: 'rise', n: 5 }],
      ['フルハウス', { name: 'rise', n: 6 }],
    ],
  },
  {
    title: 'チャレンジ',
    items: [
      ['仮順位（4 位 → 1 位）', [1, 1, 1, 3].map((n, i) => ({ name: 'stamp', n, delay: i * 0.9 }) as Cue)],
      ['宣言', { name: 'challenge' }],
      ['ルーレット', [...Array.from({ length: 15 }, (_, i) => ({ name: 'tick', delay: i * 0.085, pan: ((i % 5) - 2) / 2 }) as Cue), ...[0, 5, 10].map((i) => ({ name: 'beat', delay: i * 0.085 }) as Cue)]],
      ['止まるまで → 燃える → 新しい札', [{ name: 'drumroll', dur: 2.6 }, { name: 'don', delay: 3.1 }, { name: 'burn', delay: 3.15 }, { name: 'flip', delay: 4 }, { name: 'kan', delay: 4.15 }]],
      ['特殊効果カード', { name: 'special' }],
    ],
  },
  {
    title: '結果とお金',
    items: [
      ['勝ち（ワンペア）', { name: 'win', n: 1 }],
      ['勝ち（フルハウス）＋ 小判', [{ name: 'win', n: 6 }, { name: 'coins', n: 8, delay: 1.1 }]],
      ['ナッツ', { name: 'nut' }],
      ['負け（iPad なしのとき）', { name: 'lose' }],
      ['お金を払う', { name: 'coin' }],
      ['持ち点がなくなった', { name: 'bust' }],
      ['優勝', { name: 'final' }],
    ],
  },
];

export function DevSounds() {
  return (
    <main className="dev-sounds felt">
      <header>
        <h1>効果音</h1>
        <SoundButton />
      </header>
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h2>{g.title}</h2>
          <div>
            {g.items.map(([label, cue]) => (
              <button key={label} className="btn" onClick={() => setTimeout(() => play(cue), 40)}>
                {label}
              </button>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
