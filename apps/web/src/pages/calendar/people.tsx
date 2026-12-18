import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Clock, User } from "lucide-react";
import { Input } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/utils";
import { vnDateOf, vnTime } from "../workhub/model";
import { CAL, CALENDAR_POLL_MS, usePeopleSearch } from "./api";
import { blockStyle, freeColor, modernColor, type Answer } from "./color-model";
import { isEmail } from "./event-model";
import type { Timed } from "./layout";
import { PanelFrame, PanelRow, PanelTitle } from "./panel-parts";

/** Other people's calendars laid over mine (design module10 8.3, "Xem lịch người khác"). Who is laid over is kept in the pref `calendar.overlay`; what each person shows depends on what they share with me. */

export interface Overlaid { email: string; name?: string | null }
export type Access = "details" | "busy" | "none";
export interface PersonItem { id: string | null; title: string | null; start: string; end: string; all_day: boolean; busy: boolean; visibility: string | null; /** The answer of the owner of that calendar to the event; null when not a guest or only the busy time is shared. */ response_status?: Answer }
export interface PersonEvents { email: string; access: Access; items: PersonItem[]; error: string | null }

const MAX_PEOPLE = 10;
const KEY = [CAL, "overlay"] as const;

/** The people laid over (saved), the ones switched off for now (this screen only), and their events for the days in view. */
export interface SubCalendar { id: string; summary: string; color: string | null }
const NO_SUBS: readonly SubCalendar[] = [];
/** A row of "Lịch khác": a calendar I subscribed to in Google, or a person I looked up. Ticking a subscribed one saves it in the same pref (read live, never cached). */
export interface OtherRow { email: string; name: string; subscribed: boolean; ticked: boolean; color: string }
/** `taken`: the colours my own calendars already use (the people looked up never take one of them, nor the colour of a subscribed calendar, nor one another's). */
export function useOverlay(from: string, to: string, subs: readonly SubCalendar[] = NO_SUBS, taken: readonly string[] = NO_COLORS) {
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: KEY, staleTime: 5 * 60_000, queryFn: async () => ((await api<{ value: Overlaid[] | null }>("GET", "/me/prefs/calendar.overlay")).value ?? []) });
  const people = saved.data ?? NONE;
  const save = useMutation({
    mutationFn: (v: Overlaid[]) => api("PUT", "/me/prefs/calendar.overlay", { value: v }),
    onMutate: (v) => { qc.setQueryData(KEY, v); },
    onError: () => { void qc.invalidateQueries({ queryKey: KEY }); notify.error("Không lưu được danh sách người đang xem."); },
  });
  const [off, setOff] = useState<string[]>([]);
  const subMap = useMemo(() => new Map(subs.map((s) => [s.id.toLowerCase(), s])), [subs]);
  const emails = people.map((p) => p.email);
  /** The list as saved right now (two quick adds must not start from the same old list). */
  const latest = (): Overlaid[] => qc.getQueryData<Overlaid[]>(KEY) ?? people;
  const events = useQuery({
    queryKey: [CAL, "people-events", emails.join(","), from, to], enabled: emails.length > 0, staleTime: 20_000, refetchInterval: CALENDAR_POLL_MS,
    queryFn: () => api<{ people: PersonEvents[] }>("GET", `/calendar/people/events${qs({ emails: emails.join(","), from, to })}`),
  });
  const add = (p: Overlaid) => {
    const email = p.email.trim().toLowerCase();
    const now = latest();
    if (now.some((x) => x.email === email)) return;
    if (now.length >= MAX_PEOPLE) { notify.error(`Xem được tối đa ${MAX_PEOPLE} lịch của người khác cùng lúc. Bỏ chọn một lịch trước khi thêm.`); return; }
    save.mutate([...now, { email, name: p.name ?? null }]);
  };
  const access = useMemo(() => new Map((events.data?.people ?? []).map((p) => [p.email, p])), [events.data]);
  /** The events to paint: only people switched on and that I can see. */
  const takenKey = taken.join(",");
  const subKey = subs.map((s) => s.color ?? "").join(",");
  // Each person looked up takes the first colour nobody uses yet, in the order they were added.
  const personColors = useMemo(() => {
    const used = [...taken, ...subs.map((s) => modernColor(s.color))];
    const m = new Map<string, string>();
    for (const p of people) { if (subMap.has(p.email)) continue; const c = freeColor(used); used.push(c); m.set(p.email, c); }
    return m;
  }, [people, subMap, takenKey, subKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const colorOf = (email: string): string => { const s = subMap.get(email); return s ? modernColor(s.color) : personColors.get(email) ?? freeColor(taken); };
  const nameOf = (p: Overlaid): string | null => subMap.get(p.email)?.summary ?? p.name ?? null;
  const shown = people.filter((p) => subMap.has(p.email) || !off.includes(p.email)).flatMap((p) => (access.get(p.email)?.items ?? []).map((item) => ({ person: { email: p.email, name: nameOf(p) }, color: colorOf(p.email), item })));
  const rows: OtherRow[] = [
    ...[...subs].sort((a, b) => a.summary.localeCompare(b.summary, "vi")).map((s) => ({ email: s.id.toLowerCase(), name: s.summary, subscribed: true, ticked: people.some((p) => p.email === s.id.toLowerCase()), color: modernColor(s.color) })),
    ...people.filter((p) => !subMap.has(p.email)).map((p) => ({ email: p.email, name: p.name || p.email, subscribed: false, ticked: !off.includes(p.email), color: colorOf(p.email) })),
  ];
  return {
    people, off, access, rows, loading: events.isLoading,
    add,
    remove: (email: string) => { save.mutate(latest().filter((p) => p.email !== email)); setOff((o) => o.filter((e) => e !== email)); },
    toggle: (row: OtherRow) => {
      if (!row.subscribed) { setOff((o) => (o.includes(row.email) ? o.filter((e) => e !== row.email) : [...o, row.email])); return; }
      if (row.ticked) save.mutate(latest().filter((x) => x.email !== row.email));
      else add({ email: row.email, name: row.name });
    },
    shown,
  };
}
const NONE: Overlaid[] = [];
const NO_COLORS: readonly string[] = [];

/** An event of someone else on the grid, as the grid wants it. */
export interface PersonEntry extends Timed { key: string; who: { email: string; name: string; color: string; label: string; busyOnly: boolean; response: Answer } }
export const personEntry = (s: { person: Overlaid; color: string; item: PersonItem }): PersonEntry => ({
  key: `p|${s.person.email}|${s.item.id ?? s.item.start}`, start: s.item.start, end: s.item.end, all_day: s.item.all_day,
  who: { email: s.person.email, name: s.person.name || s.person.email, color: s.color, label: s.item.title || "Bận", busyOnly: !s.item.title, response: s.item.response_status ?? null },
});

/** An event of someone else: read only; a click opens a small card. "Bận" when I may see only that the time is taken. */
export function PersonChip({ entry, onOpen, className, style, children }: { entry: PersonEntry; onOpen: (e: PersonEntry, el: HTMLElement) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const w = entry.who;
  return (
    <button type="button" onClick={(e) => onOpen(entry, e.currentTarget)} data-testid="cal-person-event" data-person-key={entry.key} data-email={w.email} aria-label={`${w.name}: ${w.label}`} title={`${w.name}: ${w.label}`}
      style={{ ...blockStyle(w.color, w.response), ...style }}
      className={cn("flex flex-col items-stretch justify-start overflow-hidden rounded-md text-left text-[11px] leading-[15px] hover:z-[4] focus-visible:z-[4]", w.response === "declined" && "line-through", className)}>
      {children ?? <span className="block truncate">{w.label}</span>}
    </button>
  );
}

export function PersonCard({ entry, anchorEl, onClose }: { entry: PersonEntry; anchorEl?: HTMLElement | null; onClose: () => void }) {
  const w = entry.who;
  const day = (iso: string) => vnDateOf(iso).split("-").reverse().join("/");
  const when = entry.all_day ? `Cả ngày ${day(entry.start)}` : `${day(entry.start)} · ${vnTime(entry.start)} - ${vnTime(entry.end)}`;
  const anchor = () => (anchorEl?.isConnected ? anchorEl : document.querySelector<HTMLElement>(`[data-person-key="${CSS.escape(entry.key)}"]`));
  return (
    <PanelFrame anchor={anchor} label={w.label} onClose={onClose} testid="person-card">
      <PanelTitle color={w.color}>{w.label}</PanelTitle>
      <div className="flex flex-col gap-2.5">
        <PanelRow icon={Clock} label="Thời gian"><span className="tabular-nums">{when}</span></PanelRow>
        <PanelRow icon={User} label="Người"><span className="block">{w.name}</span>{w.name !== w.email && <span className="block text-xs text-muted-foreground">{w.email}</span>}</PanelRow>
      </div>
    </PanelFrame>
  );
}

/** "Tìm người": type a name or an email, pick one (the Google directory suggests); the list below holds the people laid over. */
export function PeopleSearch({ o }: { o: ReturnType<typeof useOverlay> }) {
  const [text, setText] = useState("");
  const found = usePeopleSearch(text);
  const have = new Set(o.people.map((p) => p.email));
  const suggestions = (found.data?.items ?? []).filter((p) => !have.has(p.email.toLowerCase())).slice(0, 6);
  const pick = (email: string, name?: string | null) => { o.add({ email, name }); setText(""); };
  return (
    <section aria-label="Tìm người" className="flex flex-col gap-1" data-testid="people-search">
      <div className="relative">
        <Input value={text} placeholder="Tìm người" aria-label="Tìm người" autoComplete="off" data-testid="people-input"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (isEmail(text)) pick(text.trim(), suggestions.find((p) => p.email.toLowerCase() === text.trim().toLowerCase())?.name); else if (suggestions[0]) pick(suggestions[0].email, suggestions[0].name); } if (e.key === "Escape") setText(""); }} />
        {text.trim().length >= 2 && (suggestions.length > 0 || isEmail(text)) && (
          <ul role="listbox" aria-label="Gợi ý người" className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-card py-1 shadow-lg">
            {suggestions.map((p) => (
              <li key={p.email} role="option" aria-selected={false}>
                <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-primary-soft" onClick={() => pick(p.email, p.name)} data-testid="people-option">
                  {p.photo ? <img src={p.photo} alt="" className="size-6 shrink-0 rounded-full object-cover" /> : <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-medium uppercase text-muted-foreground">{(p.name || p.email).slice(0, 1)}</span>}
                  <span className="flex min-w-0 flex-col"><span className="truncate">{p.name || p.email}</span>{p.name && <span className="truncate text-xs text-muted-foreground">{p.email}</span>}</span>
                </button>
              </li>
            ))}
            {isEmail(text) && !suggestions.some((p) => p.email.toLowerCase() === text.trim().toLowerCase()) && (
              <li role="option" aria-selected={false}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-primary-soft" onClick={() => pick(text.trim())} data-testid="people-option-email">Thêm {text.trim()}</button></li>
            )}
          </ul>
        )}
      </div>
    </section>
  );
}
