// The sound of the host screen (design module14, "nhạc và theme"): the background music of the room (three slots, picked by the phase), the short effects
// (Web Audio), one mute switch kept in localStorage. Music and effects only play on the host screen; the phone is silent.
// A sound that cannot play stays quiet: the game goes on.
import { useQuery } from "@tanstack/react-query";
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { Phase } from "./host-model";
import { type Music, type MusicSlot, trackKey } from "./music";
import { MusicPlayer, type Source } from "./music-player";
import { createSfx, type Sfx } from "./sfx";

export interface Sound {
  muted: boolean;
  /** The browser refused to start the music without a click. */
  blocked: boolean;
  toggle: () => void;
  resume: () => void;
}
export const SoundContext = createContext<Sound | null>(null);

const MUTE_KEY = "soe-play-muted";
const readMuted = (): boolean => {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

/** What the room plays in a phase: the lobby music, the question music (also under the reveal and the ranking, but quieter), the podium music. */
export function slotOf(phase: Phase | null): MusicSlot | null {
  if (phase === "lobby") return "lobby";
  if (phase === "intro" || phase === "question" || phase === "reveal" || phase === "leaderboard") return "question";
  if (phase === "ended") return "podium";
  return null;
}
/** The music sits under the reveal and the ranking (Kahoot lets it fall away there). */
export const levelOf = (phase: Phase | null): number => (phase === "reveal" || phase === "leaderboard" ? 0.2 : 1);

export type RoomAudio = { theme: string; slots: Partial<Record<MusicSlot, (Music & { url?: string }) | null>>; expires_at: string | null };

/** The source a slot gives (null for an empty slot). A file brings a link that expires. */
export function sourceOf(m: (Music & { url?: string }) | null | undefined): Source | null {
  if (!m) return null;
  if (m.kind === "youtube") return { key: trackKey(m), kind: "youtube", video_id: m.video_id, start: m.start };
  if (m.kind === "file") return m.url ? { key: trackKey(m), kind: "audio", url: m.url } : null;
  return { key: trackKey(m), kind: "audio", url: m.url };
}

interface Args {
  roomId: string;
  phase: Phase | null;
  /** Whole seconds left of the open question (null when no question is open). */
  secLeft: number | null;
  /** People in the room. */
  joined: number;
}

export function useHostSound({ roomId, phase, secLeft, joined }: Args): Sound & { audio: RoomAudio | undefined } {
  const [muted, setMuted] = useState(readMuted);
  const [blocked, setBlocked] = useState(false);
  const player = useRef<MusicPlayer | null>(null);
  const sfx = useRef<Sfx | null>(null);
  const stale = useRef<string | null>(null);
  const audio = useQuery({
    queryKey: ["game-audio", roomId],
    queryFn: () => api<RoomAudio>("GET", `/game/rooms/${roomId}/audio`),
    staleTime: 240_000,
    refetchInterval: 240_000,
    retry: false,
  });

  useEffect(() => {
    player.current = new MusicPlayer({ onBlocked: setBlocked, onStale: (k) => { stale.current = k; void audio.refetch(); } });
    sfx.current = createSfx();
    return () => {
      player.current?.destroy();
      sfx.current?.close();
      player.current = null;
      sfx.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const slot = slotOf(phase);
  const source = useMemo(() => sourceOf(slot ? audio.data?.slots[slot] : null), [audio.data, slot]);
  useEffect(() => {
    player.current?.setSource(source);
    if (source && stale.current === source.key) {
      stale.current = null;
      player.current?.refreshUrl(source);
    }
  }, [source]);

  const level = levelOf(phase);
  useEffect(() => player.current?.setLevel(level), [level]);
  useEffect(() => {
    player.current?.setMuted(muted);
    sfx.current?.setMuted(muted);
  }, [muted]);

  // A browser keeps the sound closed until the page gets a click: the next click anywhere wakes it.
  const resume = useCallback(() => {
    sfx.current?.resume();
    player.current?.retry();
  }, []);
  useEffect(() => {
    if (!blocked) return;
    document.addEventListener("pointerdown", resume);
    return () => document.removeEventListener("pointerdown", resume);
  }, [blocked, resume]);

  const toggle = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      try {
        localStorage.setItem(MUTE_KEY, next ? "1" : "0");
      } catch {
        /* a private window may not keep it */
      }
      return next;
    });
    resume();
  }, [resume]);

  // Effects. Nothing plays for the first state the page sees (a reload in the middle of a game stays quiet).
  const prevPhase = useRef<Phase | null | undefined>(undefined);
  useEffect(() => {
    const was = prevPhase.current;
    prevPhase.current = phase;
    if (was === undefined || was === phase) return;
    if (phase === "reveal") sfx.current?.play("reveal");
    else if (phase === "ended") sfx.current?.play("podium");
  }, [phase]);
  const prevJoined = useRef<number | undefined>(undefined);
  useEffect(() => {
    const was = prevJoined.current;
    prevJoined.current = joined;
    if (was !== undefined && joined > was && phase === "lobby") sfx.current?.play("join");
  }, [joined, phase]);
  const prevSec = useRef<number | null>(null);
  useEffect(() => {
    const was = prevSec.current;
    prevSec.current = secLeft;
    if (secLeft === null || was === null || secLeft === was || phase !== "question") return;
    if (secLeft >= 1 && secLeft <= 5) sfx.current?.play("tick");
    else if (secLeft === 0) sfx.current?.play("lock");
  }, [secLeft, phase]);

  return { muted, blocked: blocked && !muted, toggle, resume, audio: audio.data };
}
