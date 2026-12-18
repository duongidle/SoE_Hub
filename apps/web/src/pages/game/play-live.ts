// The live side of the player's phone: the signal stream, the state, the clock, the person's own numbers and the answer (design module14 6, 7).
// The state is the host's reducer: same `seq` rules, same clock. The phone differs in what it asks for: `game.player.me` after a reveal.
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { clockSample, type GameSignal, hostReducer, type HostView, initialModel, type PublicState } from "./host-model";
import { isKicked, jitterMs, type MeView, needsMe, reasonOf } from "./play-model";

const SIGNALS = ["state", "kick", "reload"] as const;
/** What the phone is told about the answer it sent. */
export interface Sent { index: number; answer: string | string[] }

/** `csrf` is the token of a player without an account; `playerId` is who the kick signal is about. */
export function usePlayerRoom(roomId: string, userId: string | null, first: { state: PublicState; t0: number; t1: number; csrf: string | null; playerId: string }) {
  const [model, dispatch] = useReducer(hostReducer, initialModel, (m) => hostReducer(m, { type: "view", view: { state: first.state }, clock: clockSample(first.state.server_now, first.t0, first.t1) }));
  const [fatal, setFatal] = useState<ApiError | null>(null);
  const [kicked, setKicked] = useState(false);
  const [tick, setTick] = useState(0);
  const loading = useRef(false);
  const dead = useRef(false);
  useEffect(() => {
    dead.current = false;
    return () => {
      dead.current = true;
    };
  }, []);

  // The state, asked for again when a signal was lost, the stream came back, or a reveal says so.
  useEffect(() => {
    if (!model.needsReload || fatal || kicked || loading.current) return;
    loading.current = true;
    const run = async () => {
      let again = 0;
      try {
        const t0 = Date.now();
        const view = await api<HostView>("GET", `/game/rooms/${roomId}/state`);
        dispatch({ type: "view", view, clock: clockSample(view.state.server_now, t0, Date.now()) });
        again = 20;
      } catch (e) {
        if (isKicked(e)) setKicked(true);
        else if (e instanceof ApiError && e.status < 500) setFatal(e);
        else again = 3000;
      } finally {
        loading.current = false;
      }
      if (again && !dead.current) setTimeout(() => setTick((t) => t + 1), again);
    };
    void run();
  }, [model.needsReload, tick, fatal, kicked, roomId]);

  // The stream. The server closes it for a person who was sent out.
  useEffect(() => {
    if (kicked) return;
    const es = new EventSource(`/api/v1/game/rooms/${roomId}/stream`);
    es.onopen = () => dispatch({ type: "stream", online: true });
    es.onerror = () => dispatch({ type: "stream", online: es.readyState === EventSource.OPEN });
    for (const kind of SIGNALS) {
      es.addEventListener(kind, (ev) => {
        try {
          const sig = JSON.parse((ev as MessageEvent<string>).data) as Partial<GameSignal>;
          // A kick names the player: only that phone asks the server, which answers "kicked" (the others do not all reload at once).
          if (kind === "kick") {
            const who = (sig.data as { player_id?: unknown } | undefined)?.player_id;
            if (typeof who !== "string" || who === first.playerId) dispatch({ type: "reload" });
            return;
          }
          dispatch({ type: "signal", signal: { room_id: roomId, seq: typeof sig.seq === "number" ? sig.seq : 0, kind, audience: "all", data: sig.data } });
        } catch {
          dispatch({ type: "reload" });
        }
      });
    }
    return () => es.close();
  }, [roomId, userId, kicked, first.playerId]);

  useEffect(() => {
    if (model.online || kicked) return;
    const t = setInterval(() => dispatch({ type: "reload" }), 4000);
    return () => clearInterval(t);
  }, [model.online, kicked]);

  // The person's own numbers: at once the first time, then spread over 300 ms after each reveal.
  const [me, setMe] = useState<MeView | null>(null);
  const [meTick, setMeTick] = useState(0);
  const asked = useRef(-1);
  const s = model.state;
  useEffect(() => {
    if (!s || fatal || kicked || !needsMe(s, me) || asked.current === s.seq) return;
    asked.current = s.seq;
    const wait = me ? jitterMs() : 0;
    setTimeout(async () => {
      if (dead.current) return;
      try {
        setMe(await api<MeView>("GET", `/game/rooms/${roomId}/me`));
      } catch (e) {
        if (isKicked(e)) setKicked(true);
        else if (e instanceof ApiError && e.status < 500) setFatal(e);
        else {
          asked.current = -1;
          setTimeout(() => !dead.current && setMeTick((t) => t + 1), 2000);
        }
      }
    }, wait);
  }, [s, me, fatal, kicked, roomId, meTick]);

  // The answer.
  const [sent, setSent] = useState<Sent | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const submit = useCallback(
    async (index: number, answer: string | string[]) => {
      setSending(true);
      setProblem(null);
      try {
        await api("POST", `/game/rooms/${roomId}/answers`, { question_index: index, answer }, first.csrf ? { "x-csrf-token": first.csrf } : undefined);
        setSent({ index, answer });
      } catch (e) {
        if (reasonOf(e) === "question_closed") setClosedAt(index);
        else if (isKicked(e)) setKicked(true);
        else setProblem(e instanceof Error ? e.message : "Chưa gửi được.");
      } finally {
        setSending(false);
      }
    },
    [roomId, first.csrf],
  );

  return { model, me, fatal, kicked, sent, sending, problem, closedAt, submit };
}
