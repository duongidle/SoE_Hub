// The live side of the host screen: the signal stream, the state, the clock, and the host commands (design module14 6, 7).
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { clockSample, type GameSignal, hostReducer, type HostView, initialModel, isStaleSeq, serverTime } from "./host-model";

export const prefersReducedMotion = (): boolean => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Local time in ms, refreshed every `ms` while `active` (the countdown). */
export function useNow(active: boolean, ms = 100): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

/** A number that climbs to `value` (the answers counter, the scores); no animation when the person asked for less motion. */
export function useCountUp(value: number, ms = 700, from?: number): number {
  const [shown, setShown] = useState(from ?? value);
  const cur = useRef(shown);
  useEffect(() => {
    cur.current = shown;
  });
  useEffect(() => {
    if (cur.current === value) return;
    const dur = prefersReducedMotion() ? 0 : ms;
    const start = performance.now();
    const base = cur.current;
    let raf = 0;
    const step = (t: number) => {
      const k = dur === 0 ? 1 : Math.min(1, (t - start) / dur);
      setShown(Math.round(base + (value - base) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

const SIGNALS = ["state", "players", "answered", "kick", "reload"] as const;

export type HostCommand = "start" | "reveal" | "next" | "skip" | "lock" | "kick" | "end";

/** What a failed command means: a screen one step behind just asks for the state again; anything else is told. */
const silent = (e: unknown) => isStaleSeq(e) || (e instanceof ApiError && e.code === "conflict" && ["bad_status", "room_closed", "stale_seq"].includes(String(e.details?.reason)));

export function useHostRoom(roomId: string) {
  const [model, dispatch] = useReducer(hostReducer, initialModel);
  const ref = useRef(model);
  useEffect(() => {
    ref.current = model;
  });
  const [fatal, setFatal] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const loading = useRef(false);
  const [pending, setPending] = useState(false);

  // Fetches the state; when the answer is still older than a signal already seen, or the call failed, it asks again by itself.
  useEffect(() => {
    if (!model.needsReload || fatal || loading.current) return;
    loading.current = true;
    const fetchState = async () => {
      let again = 0;
      try {
        const t0 = Date.now();
        const view = await api<HostView>("GET", `/game/rooms/${roomId}/state`);
        dispatch({ type: "view", view, clock: clockSample(view.state.server_now, t0, Date.now()) });
        setFatal(null);
        again = 20;
      } catch (e) {
        // 4xx: the room is gone or not ours (a trial room is deleted at its end); a network error or a 5xx is tried again.
        if (e instanceof ApiError && e.status < 500) setFatal(e);
        else again = 3000;
      } finally {
        loading.current = false;
      }
      if (again) setTimeout(() => setTick((t) => t + 1), again);
    };
    void fetchState();
  }, [model.needsReload, tick, fatal, roomId]);

  // The stream: signals carry the state; a lost one is noticed by `seq` (host-model) and the state is asked for again.
  useEffect(() => {
    const es = new EventSource(`/api/v1/game/rooms/${roomId}/stream`);
    es.onopen = () => dispatch({ type: "stream", online: true });
    es.onerror = () => dispatch({ type: "stream", online: es.readyState === EventSource.OPEN });
    for (const kind of SIGNALS) {
      es.addEventListener(kind, (ev) => {
        try {
          const sig = JSON.parse((ev as MessageEvent<string>).data) as Partial<GameSignal>;
          dispatch({ type: "signal", signal: { room_id: roomId, seq: typeof sig.seq === "number" ? sig.seq : 0, kind, audience: "all", data: sig.data } });
        } catch {
          dispatch({ type: "reload" });
        }
      });
    }
    return () => es.close();
  }, [roomId]);

  // No stream: ask for the state now and then so the screen still moves.
  useEffect(() => {
    if (model.online) return;
    const t = setInterval(() => dispatch({ type: "reload" }), 4000);
    return () => clearInterval(t);
  }, [model.online]);

  const run = useCallback(
    async (command: HostCommand, body: Record<string, unknown> = {}): Promise<HostView | null> => {
      setPending(true);
      try {
        const view = await api<HostView>("POST", `/game/rooms/${roomId}/${command}`, body);
        dispatch({ type: "view", view, clock: null });
        return view;
      } catch (e) {
        if (silent(e)) dispatch({ type: "reload" });
        else notify.error(e instanceof Error ? e.message : "Không thực hiện được.");
        return null;
      } finally {
        setPending(false);
      }
    },
    [roomId],
  );

  const serverNow = (localNow: number) => serverTime(model.clock, localNow);
  return { model, fatal, pending, run, serverNow };
}
