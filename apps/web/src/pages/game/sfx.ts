// Short sound effects of the host screen, made with Web Audio (no file to ship): somebody joins, the last five seconds, time is up, the reveal, the podium.
// `SFX_PLANS` is plain data (a test reads it); `createSfx` plays it. Errors are swallowed: a sound never stops a game.

export type SfxName = "join" | "tick" | "lock" | "reveal" | "podium";
export interface Note {
  /** Seconds after the start of the effect. */
  at: number;
  freq: number;
  dur: number;
  type: OscillatorType;
  gain: number;
}

export const SFX_PLANS: Record<SfxName, Note[]> = {
  join: [
    { at: 0, freq: 660, dur: 0.12, type: "sine", gain: 0.5 },
    { at: 0.09, freq: 880, dur: 0.18, type: "sine", gain: 0.5 },
  ],
  tick: [{ at: 0, freq: 1100, dur: 0.07, type: "triangle", gain: 0.7 }],
  lock: [
    { at: 0, freq: 520, dur: 0.16, type: "sawtooth", gain: 0.28 },
    { at: 0.14, freq: 330, dur: 0.3, type: "sawtooth", gain: 0.28 },
  ],
  reveal: [
    { at: 0, freq: 523, dur: 0.18, type: "triangle", gain: 0.55 },
    { at: 0.11, freq: 659, dur: 0.18, type: "triangle", gain: 0.55 },
    { at: 0.22, freq: 784, dur: 0.18, type: "triangle", gain: 0.55 },
    { at: 0.36, freq: 1047, dur: 0.5, type: "triangle", gain: 0.55 },
  ],
  podium: [
    { at: 0, freq: 523, dur: 0.16, type: "triangle", gain: 0.55 },
    { at: 0.15, freq: 659, dur: 0.16, type: "triangle", gain: 0.55 },
    { at: 0.3, freq: 784, dur: 0.16, type: "triangle", gain: 0.55 },
    { at: 0.45, freq: 1047, dur: 0.2, type: "triangle", gain: 0.55 },
    { at: 0.7, freq: 523, dur: 1.1, type: "sine", gain: 0.4 },
    { at: 0.7, freq: 659, dur: 1.1, type: "sine", gain: 0.4 },
    { at: 0.7, freq: 784, dur: 1.1, type: "sine", gain: 0.4 },
    { at: 0.7, freq: 1047, dur: 1.1, type: "sine", gain: 0.3 },
  ],
};

const MASTER = 0.35;

export interface Sfx {
  play(name: SfxName): void;
  setMuted(muted: boolean): void;
  /** Wakes the audio context after a click (a browser keeps it asleep until the person touches the page). */
  resume(): void;
  close(): void;
}

export function createSfx(): Sfx {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let muted = false;
  const make = (): AudioContext | null => {
    if (ctx) return ctx;
    try {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return null;
      ctx = new C();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : MASTER;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
    }
    return ctx;
  };
  return {
    play(name) {
      if (muted) return;
      try {
        const c = make();
        if (!c || !master) return;
        if (c.state === "suspended") void c.resume().catch(() => undefined);
        const t0 = c.currentTime + 0.02;
        for (const n of SFX_PLANS[name]) {
          const o = c.createOscillator();
          const g = c.createGain();
          o.type = n.type;
          o.frequency.value = n.freq;
          g.gain.setValueAtTime(0.0001, t0 + n.at);
          g.gain.exponentialRampToValueAtTime(n.gain, t0 + n.at + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
          o.connect(g);
          g.connect(master);
          o.start(t0 + n.at);
          o.stop(t0 + n.at + n.dur + 0.05);
        }
      } catch {
        /* a sound never stops a game */
      }
    },
    setMuted(m) {
      muted = m;
      if (master && ctx) master.gain.setTargetAtTime(m ? 0 : MASTER, ctx.currentTime, 0.02);
    },
    resume() {
      try {
        if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      } catch {
        /* ignore */
      }
    },
    close() {
      try {
        void ctx?.close();
      } catch {
        /* ignore */
      }
      ctx = null;
      master = null;
    },
  };
}
