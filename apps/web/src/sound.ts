// 効果音。音源ファイルは使わず、Web Audio で合成する（外部依存なし・軽い）。
// 和の卓に合わせて、札は紙と布、判子は鈍い打音、チャレンジは太鼓、手番と勝ちは琴、ナッツは鈴、お金は小判。
//
// - どの場面で何を鳴らすかは cues.ts（音を出さずにテストできる）。ここは鳴らし方だけを持つ
// - 出口にリミッターを置き、音が重なっても割れないようにする
// - iOS は利用者の操作の後でないと音が出ず、画面を裏に回すと止まる。操作のたびに、止まっていれば起こす

export type Volume = 'big' | 'small' | 'off';
const VOLUMES: Volume[] = ['big', 'small', 'off'];
const LEVEL: Record<Volume, number> = { big: 0.9, small: 0.35, off: 0 };
const PREF_KEY = 'unpoker:sound';

export type SfxName =
  | 'flip' | 'deal' | 'place' | 'pick' | 'stamp' | 'challenge' | 'don' | 'drumroll' | 'beat' | 'kan' | 'tick' | 'burn'
  | 'turn' | 'count' | 'rise' | 'win' | 'lose' | 'nut' | 'coin' | 'coins' | 'join' | 'special' | 'bust' | 'final' | 'charge' | 'commit' | 'tap';

export interface Cue {
  name: SfxName;
  /** 鳴らし始めるまでの秒数 */
  delay?: number;
  /** 左右の位置（-1 左 〜 1 右）。席の方向から聞こえるようにする */
  pan?: number;
  /** 強さや高さの段階（音ごとに意味が違う。役の種類、枚数、残り秒数など） */
  n?: number;
  /** 長さ（秒）。連打と溜めの音だけが使う */
  dur?: number;
}

// ---------------------------------------------------------------- 音色

/** 1 音を鳴らす先。dry はそのまま、wet は部屋の響きへ */
interface Voice {
  c: BaseAudioContext;
  dry: AudioNode;
  wet: AudioNode;
}

/** 都節（みやこぶし）に近い 5 音。レ ミ♭ ソ ラ シ♭ */
const SCALE = [293.66, 311.13, 392, 440, 466.16];
const note = (i: number) => SCALE[((i % 5) + 5) % 5]! * 2 ** Math.floor(i / 5);

const noiseBufs = new WeakMap<BaseAudioContext, AudioBuffer>();
function noiseBuf(c: BaseAudioContext) {
  let b = noiseBufs.get(c);
  if (!b) {
    b = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseBufs.set(c, b);
  }
  return b;
}

function envelope(c: BaseAudioContext, at: number, attack: number, dur: number, vol: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  return g;
}

/** wet は響きへ送る量（0〜1） */
function out(v: Voice, node: AudioNode, wet: number) {
  node.connect(v.dry);
  if (wet > 0) {
    const s = v.c.createGain();
    s.gain.value = wet;
    node.connect(s).connect(v.wet);
  }
}

/** 帯域を絞ったノイズ（紙の擦れ、皮のはじける音、炎） */
function noise(v: Voice, at: number, dur: number, freq: number, q: number, vol: number, o: { to?: number; wet?: number; attack?: number } = {}) {
  const src = v.c.createBufferSource();
  src.buffer = noiseBuf(v.c);
  src.loop = true;
  const bp = v.c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(freq, at);
  if (o.to) bp.frequency.exponentialRampToValueAtTime(o.to, at + dur);
  bp.Q.value = q;
  const g = envelope(v.c, at, o.attack ?? Math.min(0.008, dur / 4), dur, vol);
  src.connect(bp).connect(g);
  out(v, g, o.wet ?? 0.1);
  src.start(at, Math.random() * 0.8);
  src.stop(at + dur + 0.02);
}

/** 減衰する 1 つの波（打音の胴、金物の倍音） */
function tone(v: Voice, at: number, freq: number, dur: number, vol: number, o: { type?: OscillatorType; to?: number; wet?: number; attack?: number } = {}) {
  const osc = v.c.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, at);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + dur * 0.5);
  const g = envelope(v.c, at, o.attack ?? 0.004, dur, vol);
  osc.connect(g);
  out(v, g, o.wet ?? 0.15);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

const plucks = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>();
/** 琴の 1 音（弦をはじく物理モデル: Karplus-Strong）。同じ高さは作り置きを使う */
function pluck(v: Voice, at: number, freq: number, vol: number, wet = 0.35) {
  let m = plucks.get(v.c);
  if (!m) plucks.set(v.c, (m = new Map()));
  const key = Math.round(freq);
  let b = m.get(key);
  if (!b) {
    const sr = v.c.sampleRate;
    const len = Math.floor(sr * 1.8);
    b = v.c.createBuffer(1, len, sr);
    const d = b.getChannelData(0);
    const period = Math.round(sr / freq);
    // 爪で弾いた音にするため、初めの揺れを少しなめらかにしておく
    let last = 0;
    for (let i = 0; i < period; i++) d[i] = last = last * 0.35 + (Math.random() * 2 - 1) * 0.65;
    const decay = 0.997 - Math.min(0.006, freq / 250_000);
    for (let i = period; i < len; i++) d[i] = decay * 0.5 * (d[i - period]! + d[i - period + 1]!);
    // 高さによる音量の差をならし、終わりを 0 にする（ぷつっと切れないように）
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]!));
    for (let i = 0; i < len; i++) d[i] = (d[i]! / (peak || 1)) * Math.min(1, (len - i) / (sr * 0.2));
    m.set(key, b);
  }
  const src = v.c.createBufferSource();
  src.buffer = b;
  // 弦の長さは標本の整数個になるので、ずれた分の高さを再生の速さで直す（平均を取る分、半標本だけ短い）
  src.playbackRate.value = freq / (v.c.sampleRate / (Math.round(v.c.sampleRate / freq) - 0.5));
  const g = v.c.createGain();
  g.gain.value = vol;
  src.connect(g);
  out(v, g, wet);
  src.start(at);
}

/** 太鼓の一打。power 0〜1 */
function taiko(v: Voice, at: number, power: number, pitch = 100, wet = 0.4) {
  tone(v, at, pitch * 1.5, 0.35 + 0.55 * power, 0.85 * power, { to: pitch * 0.5, wet });
  tone(v, at, pitch * 2.4, 0.16, 0.22 * power, { type: 'triangle', to: pitch * 1.1, wet });
  noise(v, at, 0.05 + 0.05 * power, 420, 0.6, 0.4 * power, { wet });
}

/** 拍子木 */
function wood(v: Voice, at: number, vol: number, freq = 1700) {
  tone(v, at, freq, 0.08, vol, { type: 'triangle', wet: 0.3 });
  tone(v, at, freq * 1.52, 0.045, vol * 0.4, { wet: 0.3 });
  noise(v, at, 0.02, freq * 2, 1.4, vol * 0.6, { wet: 0.3 });
}

/** 小判（整数倍でない倍音を重ねると金物になる） */
function koban(v: Voice, at: number, vol: number, base = 2100) {
  for (const [r, a, d] of [[1, 1, 0.3], [1.51, 0.6, 0.22], [2.34, 0.4, 0.14]] as const) tone(v, at, base * r, d, vol * a, { wet: 0.2, attack: 0.002 });
}

/** 鈴 */
function bell(v: Voice, at: number, vol: number, base = 1568) {
  for (const [r, a, d] of [[1, 1, 1.8], [2.01, 0.45, 1.2], [2.98, 0.25, 0.8], [4.2, 0.12, 0.4]] as const) tone(v, at, base * r, d, vol * a, { wet: 0.5, attack: 0.002 });
}

const SOUNDS: Record<SfxName, (v: Voice, t: number, c: Cue) => void> = {
  /** 札をめくる */
  flip(v, t) {
    noise(v, t, 0.06, 2400, 0.8, 0.5, { to: 4200 });
    noise(v, t + 0.05, 0.035, 5200, 1.1, 0.3);
    tone(v, t + 0.055, 210, 0.07, 0.22, { to: 120 });
  },
  /** 札を配る（すべる音） */
  deal(v, t) {
    noise(v, t, 0.1, 1500, 0.7, 0.34, { to: 3800, attack: 0.03 });
    tone(v, t + 0.08, 170, 0.05, 0.14, { to: 110 });
  },
  /** 札を卓に置く */
  place(v, t) {
    tone(v, t, 190, 0.1, 0.45, { to: 90 });
    noise(v, t, 0.04, 1300, 0.7, 0.3);
  },
  /** 札を持ち上げる・選ぶ */
  pick(v, t) {
    noise(v, t, 0.035, 3600, 1, 0.22);
  },
  /** 判子。n が大きいほど強い（0〜3。1 位は 3） */
  stamp(v, t, { n = 1 }) {
    tone(v, t, 165, 0.17, 0.5 + 0.12 * n, { to: 68, wet: 0.15 + 0.08 * n });
    noise(v, t, 0.045, 900, 0.7, 0.32, { wet: 0.15 });
    if (n >= 3) taiko(v, t, 0.6, 88);
  },
  /** チャレンジの宣言（太鼓を 2 打） */
  challenge(v, t) {
    taiko(v, t, 0.8, 104);
    taiko(v, t + 0.24, 1, 92, 0.55);
  },
  /** 太鼓の大きな一打（場札が燃える瞬間） */
  don(v, t) {
    taiko(v, t, 1, 84, 0.7);
  },
  /** 太鼓の連打（だんだん速く、強く） */
  drumroll(v, t, { dur = 2.5 }) {
    let x = 0;
    let gap = 0.26;
    while (x < dur) {
      const k = x / dur;
      taiko(v, t + x, 0.22 + 0.4 * k, 116 - 16 * k, 0.2);
      x += gap;
      gap = Math.max(0.07, gap * 0.93);
    }
  },
  /** 太鼓の軽い一打（回っている間の拍） */
  beat(v, t) {
    taiko(v, t, 0.42, 100, 0.25);
  },
  /** 拍子木 2 打（新しい札が出た） */
  kan(v, t) {
    wood(v, t, 0.5);
    wood(v, t + 0.17, 0.6);
  },
  /** ルーレットが 1 つ進む */
  tick(v, t) {
    tone(v, t, 1250, 0.04, 0.24, { type: 'triangle', wet: 0.1 });
  },
  /** 場札が燃える */
  burn(v, t) {
    noise(v, t, 0.85, 300, 0.7, 0.55, { to: 3000, attack: 0.08, wet: 0.3 });
    for (let i = 0; i < 6; i++) noise(v, t + 0.12 + i * 0.1, 0.02, 3000 + i * 400, 2, 0.16);
  },
  /** 自分の番（琴 2 音。静かで、でも気づく） */
  turn(v, t) {
    pluck(v, t, note(5), 0.42);
    pluck(v, t + 0.13, note(8), 0.5);
  },
  /** 残り時間（n は残り秒数。3 秒からは 2 打） */
  count(v, t, { n = 5 }) {
    wood(v, t, n <= 3 ? 0.42 : 0.24, n <= 3 ? 1150 : 950);
    if (n <= 3) wood(v, t + 0.12, 0.28, 1150);
  },
  /** 公開中に役が上がった（n は役の種類。強い役ほど高く、音が多い） */
  rise(v, t, { n = 1 }) {
    const steps = Math.min(6, 1 + n);
    for (let i = 0; i < steps; i++) pluck(v, t + i * 0.075, note(3 + i + Math.floor(n / 2)), 0.3 + 0.025 * i);
    if (n >= 6) bell(v, t + steps * 0.075, 0.12);
  },
  /** 勝者が決まった（n は役の種類。強い役ほど長い） */
  win(v, t, { n = 1 }) {
    taiko(v, t, 0.55, 92, 0.5);
    const seq = [0, 2, 3, 5, 7, 8, 10, 12, 13].slice(0, 5 + Math.min(4, Math.floor(n / 2)));
    seq.forEach((k, i) => pluck(v, t + 0.12 + i * 0.085, note(k), 0.38));
    const end = t + 0.12 + seq.length * 0.085 + 0.08;
    for (const k of [0, 5, 8]) pluck(v, end, note(k), 0.34, 0.5);
  },
  /** 負けた（自分のスマホだけ。沈む 2 音） */
  lose(v, t) {
    pluck(v, t, note(3), 0.34);
    pluck(v, t + 0.2, note(1), 0.3);
  },
  /** ナッツ（鈴を 3 度） */
  nut(v, t) {
    for (let i = 0; i < 3; i++) bell(v, t + i * 0.18, 0.2 + 0.03 * i, 1568 * (i === 2 ? 1.335 : 1));
  },
  /** お金を払う */
  coin(v, t) {
    koban(v, t, 0.2);
    koban(v, t + 0.075, 0.16, 2500);
  },
  /** 小判がまとまって動く（n は枚数の目安） */
  coins(v, t, { n = 5 }) {
    const k = Math.max(2, Math.min(12, Math.round(n)));
    for (let i = 0; i < k; i++) koban(v, t + i * 0.055 + Math.random() * 0.02, 0.13, 1900 + Math.random() * 900);
  },
  /** 卓についた（n 人目。人数で高さが上がる） */
  join(v, t, { n = 1 }) {
    pluck(v, t, note(1 + n * 2), 0.45);
    wood(v, t, 0.12, 1300);
  },
  /** 特殊効果カード */
  special(v, t) {
    [5, 7, 9, 11].forEach((k, i) => tone(v, t + i * 0.07, note(k) * 2, 0.7, 0.12, { type: 'triangle', wet: 0.7 }));
    noise(v, t, 0.6, 2000, 0.8, 0.16, { to: 7000, attack: 0.2, wet: 0.5 });
    taiko(v, t + 0.3, 0.6, 96, 0.5);
  },
  /** 持ち点がなくなった */
  bust(v, t) {
    pluck(v, t, note(2), 0.4);
    pluck(v, t + 0.18, note(0), 0.4);
    taiko(v, t + 0.4, 0.7, 66, 0.7);
  },
  /** 対局の優勝者 */
  final(v, t) {
    taiko(v, t, 0.8, 96, 0.5);
    taiko(v, t + 0.22, 1, 84, 0.7);
    [0, 2, 3, 5, 7, 8, 10, 12, 13, 15].forEach((k, i) => pluck(v, t + 0.5 + i * 0.075, note(k), 0.36));
    for (const k of [0, 5, 8, 10]) pluck(v, t + 1.35, note(k), 0.34, 0.6);
    bell(v, t + 1.4, 0.2);
    bell(v, t + 1.75, 0.16, 2093);
  },
  /** 長押しを溜めている間（dur 秒で満ちる） */
  charge(v, t, { dur = 0.5 }) {
    tone(v, t, 180, dur * 2, 0.13, { type: 'triangle', to: 520, attack: dur * 0.8, wet: 0.1 });
  },
  /** 決めた */
  commit(v, t) {
    taiko(v, t, 0.45, 120, 0.25);
    wood(v, t, 0.28, 1500);
  },
  /** ボタンや枠に触れた */
  tap(v, t) {
    tone(v, t, 620, 0.04, 0.16, { type: 'triangle', wet: 0 });
  },
};

export const SFX_NAMES = Object.keys(SOUNDS) as SfxName[];

// ---------------------------------------------------------------- 出口

/** 音量 → リミッター → 出口。部屋の響きは、作ったインパルス応答をたたみ込む */
function buildOutput(c: BaseAudioContext, level: number) {
  const master = c.createGain();
  master.gain.value = level;
  const limiter = c.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 14;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.18;
  limiter.connect(master).connect(c.destination);

  const room = c.createConvolver();
  const len = Math.floor(c.sampleRate * 1.3);
  const ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    // 板張りの部屋くらいの短い響き。高い音ほど早く消えるよう、後ろをなまらせる
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const a = 0.75 * (1 - k) + 0.06;
      lp += a * ((Math.random() * 2 - 1) * (1 - k) ** 3.2 - lp);
      d[i] = lp;
    }
  }
  room.buffer = ir;
  const wetGain = c.createGain();
  wetGain.gain.value = 0.55;
  room.connect(wetGain).connect(limiter);
  return { master, dry: limiter as AudioNode, wet: room as AudioNode };
}

/** 出口の音量の上限（リミッターを抜けた分の余裕） */
const HEADROOM = 1;

/** 音ごとの大きさの調整。書き出して測った値をもとに、札や小判の細い音を太鼓や琴に負けない大きさへそろえる */
const TRIM: Partial<Record<SfxName, number>> = { flip: 2.2, deal: 2.4, place: 1.7, pick: 2, join: 2.2, coin: 1.4, coins: 1.8, tick: 1.8, burn: 1.5, tap: 1.6, count: 1.3 };

/** 1 音を組み立てる。返り値は途中で止めるための関数（響きの尾は残す） */
function emit(c: BaseAudioContext, bus: { dry: AudioNode; wet: AudioNode }, cue: Cue, at: number): () => void {
  const trim = c.createGain();
  trim.gain.value = TRIM[cue.name] ?? 1;
  const pan = c.createStereoPanner?.();
  // 端の席でも片耳だけにならないよう、振り切らない
  if (pan) {
    pan.pan.value = Math.max(-1, Math.min(1, cue.pan ?? 0)) * 0.6;
    trim.connect(pan).connect(bus.dry);
  } else trim.connect(bus.dry);
  SOUNDS[cue.name]({ c, dry: trim, wet: bus.wet }, at, cue);
  return () => trim.disconnect();
}

/** 1 音を書き出す（音の大きさの検査と、試聴用） */
export async function renderCue(cue: Cue | Cue[], seconds = 3, level = LEVEL.big): Promise<AudioBuffer> {
  const c = new OfflineAudioContext(2, 44_100 * seconds, 44_100);
  const bus = buildOutput(c, level * HEADROOM);
  for (const q of Array.isArray(cue) ? cue : [cue]) emit(c, bus, q, 0.02 + (q.delay ?? 0));
  return c.startRendering();
}

// ---------------------------------------------------------------- 実際に鳴らす

let ctx: AudioContext | null = null;
let bus: ReturnType<typeof buildOutput> | null = null;
let current: Volume | null = null;
/** 覚えた音量が無いときの既定。テーブルは大、スマホは小（卓の音の邪魔をしない） */
let fallback: Volume = 'big';
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

export function volume(): Volume {
  if (current) return current;
  let v: string | null = null;
  try {
    v = localStorage.getItem(PREF_KEY);
  } catch {
    /* 覚えられない環境では既定のまま */
  }
  if (v === 'on') v = 'big'; // 前の版の設定
  return VOLUMES.includes(v as Volume) ? (v as Volume) : fallback;
}

export function setVolume(v: Volume) {
  current = v;
  try {
    localStorage.setItem(PREF_KEY, v);
  } catch {
    /* noop */
  }
  if (ctx && bus) bus.master.gain.setTargetAtTime(LEVEL[v] * HEADROOM, ctx.currentTime, 0.01);
  changed();
}

export const nextVolume = (v: Volume): Volume => VOLUMES[(VOLUMES.indexOf(v) + 1) % VOLUMES.length]!;

/** この端末の役割に合わせて、音量の既定を決める（本人が選んでいれば、そちらを優先） */
export function setDefaultVolume(v: Volume) {
  if (fallback === v) return;
  fallback = v;
  if (ctx && bus) bus.master.gain.value = LEVEL[volume()] * HEADROOM;
  changed();
}

/** 音量と「まだ音を出せない（画面に触れていない）」が変わったら知らせる */
export function subscribeSound(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export const soundBlocked = () => ctx?.state !== 'running';

function audio(): AudioContext | null {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    bus = buildOutput(ctx, LEVEL[volume()] * HEADROOM);
    ctx.onstatechange = changed;
  }
  return ctx;
}

/**
 * 操作のたびに、音が止まっていれば起こす（main から 1 回呼ぶ）。
 * 指の操作は「離したとき」に初めて許可が下りるので、pointerup と touchend でも試す。
 * iOS は画面を裏に回すと音を止めるので、一度起こした後も外さずに見張る
 */
export function installAudioUnlock() {
  const wake = () => {
    const c = audio();
    if (c && c.state !== 'running') void c.resume().catch(() => {});
  };
  for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const) addEventListener(ev, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') void ctx.resume().catch(() => {});
  });
}

/** 音を鳴らす。鳴らせないとき（音なし、まだ触れていない、裏に回っている）は何もしない。返り値を呼ぶと途中で止まる */
export function play(cue: Cue | SfxName | Cue[]): () => void {
  const c = audio();
  if (!c || !bus || c.state !== 'running' || volume() === 'off') return () => {};
  const out = bus;
  const stops = (typeof cue === 'string' ? [{ name: cue }] : Array.isArray(cue) ? cue : [cue]).map((q: Cue) => emit(c, out, q, c.currentTime + 0.01 + (q.delay ?? 0)));
  return () => stops.forEach((f) => f());
}
