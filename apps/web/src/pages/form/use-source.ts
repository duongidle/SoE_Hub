// Runs the data sources of a form for the page that fills it (internal or public) and for the editor's preview (design module7 2.5, 7S-3).
// One state per source (many blocks of one source cost one call); the call waits 0,4 s after the person stops typing; a newer call cancels the older one and an
// answer that comes back late is dropped (lookupReducer); the same parameters are never asked twice; at the limit of 30 a minute it says so and tries again.
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { api, ApiError } from "@/lib/api";
import { type FormConfig, type Question, visibleIds } from "./model";
import { IDLE, type LookupEvent, type LookupResult, lookupReducer, missingRequired, paramSignature, questionList, resultBlocks, type SourceState, sourcesOf } from "./source-model";

export type LookupMode = { kind: "internal"; code: string } | { kind: "public"; code: string; token: string } | { kind: "preview"; formId: string; before?: () => Promise<void> };
export const DEBOUNCE_MS = 400;
export const RETRY_MS = 12_000;

type States = Record<string, SourceState>;
type Act = { sid: string; e: LookupEvent };
const reduce = (m: States, a: Act): States => ({ ...m, [a.sid]: lookupReducer(m[a.sid] ?? IDLE, a.e) });

/** The ids of the sources something on the form shows: a result block or a choice question. */
export function usedSourceIds(cfg: FormConfig): Set<string> {
  const ids = new Set(resultBlocks(cfg).map((b) => b.source_id));
  for (const q of questionList(cfg)) if (q.options_from) ids.add(q.options_from.source_id);
  return ids;
}
/** A source shown only as the choices of a question has no "Tra cứu" button: it runs by itself. */
export const runsByButton = (cfg: FormConfig, sid: string): boolean => sourcesOf(cfg).find((s) => s.id === sid)?.run === "button" && resultBlocks(cfg).some((b) => b.source_id === sid);

export interface SourceRunner {
  states: States;
  /** "Tra cứu": run now. */
  run: (sid: string) => void;
  /** "Xem thêm": the next page. */
  more: (sid: string) => void;
  /** "Thử lại". */
  retry: (sid: string) => void;
}

export function useSourceRunner(cfg: FormConfig | null, answers: Record<string, unknown>, mode: LookupMode | null): SourceRunner {
  const [states, dispatch] = useReducer(reduce, {} as States);
  const seqs = useRef(new Map<string, number>());
  const aborts = useRef(new Map<string, AbortController>());
  const timers = useRef(new Map<string, number>());
  const done = useRef(new Map<string, string>());
  const live = useRef({ cfg, answers, mode, states });
  const again = useRef<(sid: string, sig: string) => void>(() => undefined);
  useEffect(() => { live.current = { cfg, answers, mode, states }; });
  const visible = useMemo(() => (cfg ? visibleIds(cfg, answers) : new Set<string>()), [cfg, answers]);
  const used = useMemo(() => (cfg ? usedSourceIds(cfg) : new Set<string>()), [cfg]);

  const exec = useCallback(async (sid: string, sig: string, cursor?: string) => {
    const { cfg: c, answers: a, mode: m } = live.current;
    if (!c || !m) return;
    const seq = (seqs.current.get(sid) ?? 0) + 1;
    seqs.current.set(sid, seq);
    aborts.current.get(sid)?.abort();
    const ctl = new AbortController();
    aborts.current.set(sid, ctl);
    dispatch({ sid, e: { type: "start", seq, sig, append: !!cursor } });
    try {
      if (m.kind === "preview") await m.before?.();
      const body = { source_id: sid, answers: a, ...(cursor ? { cursor } : {}) };
      const result = m.kind === "preview" ? await api<LookupResult>("POST", "/forms/" + m.formId + "/sources/preview", body, undefined, ctl.signal)
        : m.kind === "internal" ? await api<LookupResult>("POST", "/fill/" + m.code + "/lookup", body, undefined, ctl.signal)
          : await api<LookupResult>("POST", "/public/forms/" + m.code + "/lookup", { ...body, fill_token: m.token }, undefined, ctl.signal);
      dispatch({ sid, e: { type: "result", seq, result, append: !!cursor } });
    } catch (e) {
      if (ctl.signal.aborted) return;
      const limited = e instanceof ApiError && (e.code === "rate_limited" || e.details?.reason === "ip_rate");
      dispatch({ sid, e: { type: "fail", seq, limited, message: limited ? "Bạn tra cứu hơi nhiều, tự thử lại sau ít giây." : e instanceof ApiError ? e.message : "Không kết nối được máy chủ." } });
      if (limited) {
        window.clearTimeout(timers.current.get(sid));
        timers.current.set(sid, window.setTimeout(() => { if (seqs.current.get(sid) === seq) again.current(sid, sig); }, RETRY_MS));
      }
    }
  }, []);
  useEffect(() => { again.current = (sid, sig) => void exec(sid, sig); }, [exec]);

  // A change of the parameters of a source: ask again after the person stops typing, unless nothing that feeds the source changed.
  const sigs = useMemo(() => {
    const out: Record<string, { sig: string; blocked: boolean; button: boolean }> = {};
    if (!cfg) return out;
    for (const s of sourcesOf(cfg)) {
      if (!used.has(s.id)) continue;
      out[s.id] = { sig: paramSignature(s, answers, visible), blocked: missingRequired(s, answers, visible), button: runsByButton(cfg, s.id) };
    }
    return out;
  }, [cfg, answers, visible, used]);
  const key = JSON.stringify(sigs) + (mode ? "|on" : "|off");
  useEffect(() => {
    if (!live.current.mode) return;
    const first = done.current.size === 0;
    for (const [sid, x] of Object.entries(sigs)) {
      if (done.current.get(sid) === x.sig) continue;
      const hadRun = done.current.has(sid);
      done.current.set(sid, x.sig);
      window.clearTimeout(timers.current.get(sid));
      aborts.current.get(sid)?.abort();
      if (x.blocked || x.button) {
        seqs.current.set(sid, (seqs.current.get(sid) ?? 0) + 1);
        dispatch({ sid, e: { type: "reset", seq: seqs.current.get(sid)!, sig: x.sig } });
        continue;
      }
      // From now on the list on screen is not the answer to these parameters: it is not choosable until the new one arrives.
      const seq = (seqs.current.get(sid) ?? 0) + 1;
      seqs.current.set(sid, seq);
      dispatch({ sid, e: { type: "start", seq, sig: x.sig, append: false } });
      timers.current.set(sid, window.setTimeout(() => void exec(sid, x.sig), hadRun || !first ? DEBOUNCE_MS : 0));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, exec]);
  // The page leaves (or React runs the effects twice in development): nothing stays scheduled, and what was "done" is asked again.
  useEffect(() => () => { for (const t of timers.current.values()) window.clearTimeout(t); for (const c of aborts.current.values()) c.abort(); done.current.clear(); }, []);

  const run = useCallback((sid: string) => { const x = sigs[sid]; if (x && !x.blocked) { window.clearTimeout(timers.current.get(sid)); void exec(sid, x.sig); } }, [sigs, exec]);
  const retry = useCallback((sid: string) => { const x = sigs[sid]; if (x && !x.blocked) { window.clearTimeout(timers.current.get(sid)); void exec(sid, x.sig); } }, [sigs, exec]);
  const more = useCallback((sid: string) => { const s = live.current.states[sid]; if (s?.next) void exec(sid, s.sig, s.next); }, [exec]);
  return { states, run, more, retry };
}

/** The questions of a choice list: the values of a source field, one per result, without repeats. */
export function choiceValues(state: SourceState | undefined, key: string): string[] {
  const out: string[] = [];
  for (const i of state?.items ?? []) {
    const v = i.values[key];
    if (v === null || v === undefined || v === "") continue;
    const t = Array.isArray(v) ? v.join(", ") : String(v);
    if (!out.includes(t)) out.push(t);
  }
  return out;
}
export const isChoiceQuestion = (q: Question): boolean => !!q.options_from;
