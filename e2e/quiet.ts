// テスト用のブラウザから、実際に音を出さない（画面を出さない起動でも、効果音はスピーカーから鳴ってしまう）。
// 出口（destination）へのつなぎだけを外すので、アプリから見た動きは変わらない
import type { BrowserContext } from '@playwright/test';

export const quiet = (ctx: BrowserContext) =>
  ctx.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (...a: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
      if (a[0] instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        (window as unknown as { __muted: number }).__muted = ((window as unknown as { __muted?: number }).__muted ?? 0) + 1;
        return a[0];
      }
      return connect.apply(this, a);
    } as typeof AudioNode.prototype.connect;
  });
