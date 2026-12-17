// One player for the three sources of a game's music: an uploaded file and a link to an audio file (an <audio> element), a YouTube video (the IFrame
// Player API in a hidden 1 px frame). Loops, fades by about 600 ms when the sound changes, ducks, mutes. A sound that cannot play reports it and keeps quiet:
// it never stops a game. Script: https://www.youtube.com/iframe_api (the CSP of the API lets only this host in; see apps/api/src/http/csp.ts).
import { youtubeProblem } from "./music";

export type Source = { key: string; kind: "audio"; url: string } | { key: string; kind: "youtube"; video_id: string; start?: number };

export interface PlayerEvents {
  /** The browser refused to start the sound without a click (true), or it started (false). */
  onBlocked?: (blocked: boolean) => void;
  /** A message for the person who is listening to a preview; a game in play ignores it. */
  onError?: (message: string, key: string) => void;
  /** The link of an uploaded file stopped working (it expires): the owner asks for a new one. */
  onStale?: (key: string) => void;
  /** The sound is really playing (not only asked to). */
  onPlaying?: (key: string) => void;
}

interface Backend {
  setVolume(v: number): void;
  /** Called after a click when the browser had refused the sound. */
  retry(): void;
  destroy(): void;
}

export const FADE_MS = 600;
const STEP_MS = 40;

// ---- YouTube ---------------------------------------------------------------------------------------------------------------

interface YtPlayer {
  playVideo(): void;
  seekTo(s: number, allow: boolean): void;
  setVolume(v: number): void;
  getPlayerState(): number;
  destroy(): void;
}
interface YtApi {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YtPlayer;
}
let ytLoading: Promise<YtApi> | null = null;
function loadYoutube(): Promise<YtApi> {
  const w = window as unknown as { YT?: YtApi & { Player?: unknown }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve(w.YT);
  ytLoading ??= new Promise<YtApi>((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(w.YT!);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => {
      ytLoading = null;
      reject(new Error("youtube script"));
    };
    document.head.appendChild(s);
  });
  return ytLoading;
}

function youtubeBackend(src: Extract<Source, { kind: "youtube" }>, ev: PlayerEvents, vol: number): Backend {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden";
  const slot = document.createElement("div");
  host.appendChild(slot);
  document.body.appendChild(host);
  let player: YtPlayer | null = null;
  let dead = false;
  let level = vol;
  let check: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    clearTimeout(check);
    check = setTimeout(() => {
      if (dead || !player) return;
      const st = player.getPlayerState();
      if (st !== 1 && st !== 3) ev.onBlocked?.(true);
    }, 2000);
  };
  loadYoutube()
    .then((YT) => {
      if (dead) return;
      player = new YT.Player(slot, {
        width: 1,
        height: 1,
        videoId: src.video_id,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, modestbranding: 1, start: src.start ?? 0, origin: location.origin },
        events: {
          onReady: () => {
            if (dead || !player) return;
            player.setVolume(Math.round(level * 100));
            player.playVideo();
            watch();
          },
          onStateChange: (e: { data: number }) => {
            if (dead || !player) return;
            if (e.data === 1) {
              ev.onBlocked?.(false);
              ev.onPlaying?.(src.key);
            } else if (e.data === 0) {
              player.seekTo(src.start ?? 0, true);
              player.playVideo();
            }
          },
          onAutoplayBlocked: () => ev.onBlocked?.(true),
          onError: (e: { data: number }) => ev.onError?.(youtubeProblem(e.data), src.key),
        },
      });
    })
    .catch(() => ev.onError?.("Không tải được trình phát YouTube.", src.key));
  return {
    setVolume(v) {
      level = v;
      try {
        player?.setVolume(Math.round(v * 100));
      } catch {
        /* the frame is not ready */
      }
    },
    retry() {
      try {
        player?.playVideo();
        watch();
      } catch {
        /* ignore */
      }
    },
    destroy() {
      dead = true;
      clearTimeout(check);
      try {
        player?.destroy();
      } catch {
        /* ignore */
      }
      host.remove();
    },
  };
}

// ---- audio file or link ------------------------------------------------------------------------------------------------------

function audioBackend(src: Extract<Source, { kind: "audio" }>, ev: PlayerEvents, vol: number): Backend {
  const a = new Audio();
  a.loop = true;
  a.preload = "auto";
  a.volume = vol;
  a.src = src.url;
  const start = () => {
    a.play().then(
      () => {
        ev.onBlocked?.(false);
        ev.onPlaying?.(src.key);
      },
      (e: unknown) => {
        if ((e as { name?: string })?.name === "NotAllowedError") ev.onBlocked?.(true);
        else if ((e as { name?: string })?.name !== "AbortError") ev.onError?.("Không phát được tệp này.", src.key);
      },
    );
  };
  a.addEventListener("error", () => {
    ev.onStale?.(src.key);
    ev.onError?.("Không phát được tệp hoặc link này.", src.key);
  });
  start();
  return {
    setVolume(v) {
      a.volume = Math.max(0, Math.min(1, v));
    },
    retry: start,
    destroy() {
      a.pause();
      a.removeAttribute("src");
      a.load();
    },
  };
}

// ---- the player --------------------------------------------------------------------------------------------------------------

export class MusicPlayer {
  private cur: { key: string; backend: Backend; vol: number } | null = null;
  private fading = new Set<{ backend: Backend; vol: number }>();
  private level = 1;
  private muted = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private src: Source | null = null;
  constructor(private ev: PlayerEvents = {}) {}

  private get target(): number {
    return this.muted ? 0 : this.level;
  }

  /** The sound to play (null: silence). The same key keeps playing; another one fades in as the old one fades out. */
  setSource(src: Source | null): void {
    if (src?.key === this.cur?.key) return;
    this.src = src;
    if (this.cur) {
      this.fading.add(this.cur);
      this.cur = null;
    }
    if (src) {
      try {
        const backend = src.kind === "youtube" ? youtubeBackend(src, this.ev, 0) : audioBackend(src, this.ev, 0);
        this.cur = { key: src.key, backend, vol: 0 };
      } catch {
        this.ev.onError?.("Không phát được nhạc.", src.key);
      }
    }
    this.run();
  }

  /** The same sound with a fresh link (the old one expired): continues without a fade. */
  refreshUrl(src: Source): void {
    if (!this.cur || this.cur.key !== src.key) return;
    this.cur.backend.destroy();
    this.cur.backend = src.kind === "youtube" ? youtubeBackend(src, this.ev, this.target) : audioBackend(src, this.ev, this.target);
    this.cur.vol = this.target;
  }

  /** 0 to 1: how loud the music is under the sound effects and the reveal (ducking). */
  setLevel(level: number): void {
    this.level = level;
    this.run();
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.run();
  }
  /** After a click: asks the browser again for the sound it refused. */
  retry(): void {
    this.cur?.backend.retry();
  }
  get source(): Source | null {
    return this.src;
  }
  stop(): void {
    this.setSource(null);
  }
  destroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cur?.backend.destroy();
    for (const f of this.fading) f.backend.destroy();
    this.cur = null;
    this.fading.clear();
  }

  /** One timer moves every sound toward its goal: the current one to the target, the ones that are leaving to 0 (then they are destroyed). */
  private run(): void {
    if (this.timer) return;
    const dt = STEP_MS / FADE_MS;
    this.timer = setInterval(() => {
      let busy = false;
      if (this.cur) {
        const t = this.target;
        if (Math.abs(this.cur.vol - t) > 0.001) {
          this.cur.vol = this.cur.vol < t ? Math.min(t, this.cur.vol + dt) : Math.max(t, this.cur.vol - dt);
          this.cur.backend.setVolume(this.cur.vol);
          busy = true;
        }
      }
      for (const f of this.fading) {
        f.vol = Math.max(0, f.vol - dt);
        f.backend.setVolume(f.vol);
        if (f.vol <= 0) {
          f.backend.destroy();
          this.fading.delete(f);
        } else busy = true;
      }
      if (!busy && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    }, STEP_MS);
  }
}
