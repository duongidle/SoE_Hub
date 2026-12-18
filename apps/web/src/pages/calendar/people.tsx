import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { Input, Modal } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/utils";
import { vnDateOf, vnTime } from "../workhub/model";
import { CAL, CALENDAR_POLL_MS, usePeopleSearch } from "./api";
import { isEmail } from "./event-model";
import type { Timed } from "./layout";

/** Other people's calendars laid over mine (design module10 8.3, "Xem lịch người khác"). Who is laid over is kept in the pref `calendar.overlay`; what each person shows depends on what they share with me. */

export interface Overlaid { email: string; name?: string | null }
export type Access = "details" | "busy" | "none";
export interface PersonItem { id: string | null; title: string | null; start: string; end: string; all_day: boolean; busy: boolean; visibility: string | null }
export interface PersonEvents { email: string; access: Access; items: PersonItem[]; error: string | null }

const MAX_PEOPLE = 10;
/** One colour per person, in the order they were added (none of them is the blue of my own calendar). */
export const PEOPLE_COLORS = ["#d81b60", "#8e24aa", "#00897b", "#f4511e", "#6d4c41", "#039be5", "#7cb342", "#e67c73", "#5e35b1", "#c0ca33"];
export const colorOfPerson = (people: Overlaid[], email: string): string => PEOPLE_COLORS[Math.max(0, people.findIndex((p) => p.email === email)) % PEOPLE_COLORS.length]!;

const KEY = [CAL, "overlay"] as const;

/** The people laid over (saved), the ones switched off for now (this screen only), and their events for the days in view. */
export function useOverlay(from: string, to: string) {
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: KEY, staleTime: 5 * 60_000, queryFn: async () => ((await api<{ value: Overlaid[] | null }>("GET", "/me/prefs/calendar.overlay")).value ?? []) });
  const people = saved.data ?? NONE;
  const save = useMutation({
    mutationFn: (v: Overlaid[]) => api("PUT", "/me/prefs/calendar.overlay", { value: v }),
    onMutate: (v) => { qc.setQueryData(KEY, v); },
    onError: () => { void qc.invalidateQueries({ queryKey: KEY }); notify.error("Không lưu được danh sách người đang xem."); },
  });
  const [off, setOff] = useState<string[]>([]);
  const emails = people.map((p) => p.email);
  /** The list as saved right now (two quick adds must not start from the same old list). */
  const latest = (): Overlaid[] => qc.getQueryData<Overlaid[]>(KEY) ?? people;
  const events = useQuery({
    queryKey: [CAL, "people-events", emails.join(","), from, to], enabled: emails.length > 0, staleTime: 20_000, refetchInterval: CALENDAR_POLL_MS,
    queryFn: () => api<{ people: PersonEvents[] }>("GET", `/calendar/people/events${qs({ emails: emails.join(","), from, to })}`),
  });
  const access = useMemo(() => new Map((events.data?.people ?? []).map((p) => [p.email, p])), [events.data]);
  /** The events to paint: only people switched on and that I can see. */
  const shown = useMemo(() => people.filter((p) => !off.includes(p.email)).flatMap((p) => (access.get(p.email)?.items ?? []).map((item) => ({ person: p, color: colorOfPerson(people, p.email), item }))), [people, off, access]);
  return {
    people, off, access, loading: events.isLoading,
    add: (p: Overlaid) => {
      const email = p.email.trim().toLowerCase();
      const now = latest();
      if (now.some((x) => x.email === email)) return;
      if (now.length >= MAX_PEOPLE) { notify.error(`Xem được tối đa ${MAX_PEOPLE} người cùng lúc.`); return; }
      save.mutate([...now, { email, name: p.name ?? null }]);
    },
    remove: (email: string) => { save.mutate(latest().filter((p) => p.email !== email)); setOff((o) => o.filter((e) => e !== email)); },
    toggle: (email: string) => setOff((o) => (o.includes(email) ? o.filter((e) => e !== email) : [...o, email])),
    shown,
  };
}
const NONE: Overlaid[] = [];

/** An event of someone else on the grid, as the grid wants it. */
export interface PersonEntry extends Timed { key: string; who: { email: string; name: string; color: string; label: string; busyOnly: boolean } }
export const personEntry = (s: { person: Overlaid; color: string; item: PersonItem }): PersonEntry => ({
  key: `p|${s.person.email}|${s.item.id ?? s.item.start}`, start: s.item.start, end: s.item.end, all_day: s.item.all_day,
  who: { email: s.person.email, name: s.person.name || s.person.email, color: s.color, label: s.item.title || "Bận", busyOnly: !s.item.title },
});

/** An event of someone else: read only; a click opens a small card. "Bận" when I may see only that the time is taken. */
export function PersonChip({ entry, onOpen, className, style, children }: { entry: PersonEntry; onOpen: (e: PersonEntry) => void; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const w = entry.who;
  return (
    <button type="button" onClick={() => onOpen(entry)} data-testid="cal-person-event" data-email={w.email} aria-label={`${w.name}: ${w.label}`} title={`${w.name}: ${w.label}`}
      style={{ backgroundColor: `color-mix(in srgb, ${w.color} ${w.busyOnly ? 30 : 14}%, var(--card))`, borderLeft: `3px solid ${w.color}`, ...style }}
      className={cn("overflow-hidden rounded-md text-left text-[11px] leading-[1.35] text-foreground", className)}>
      {children ?? <span className="block truncate">{w.label}</span>}
    </button>
  );
}

export function PersonCard({ entry, onClose }: { entry: PersonEntry; onClose: () => void }) {
  const w = entry.who;
  const day = (iso: string) => vnDateOf(iso).split("-").reverse().join("/");
  const when = entry.all_day ? `Cả ngày ${day(entry.start)}` : `${day(entry.start)} · ${vnTime(entry.start)} - ${vnTime(entry.end)}`;
  return (
    <Modal title={w.label} open onClose={onClose} maxWidth="max-w-sm">
      <div className="flex flex-col gap-2 text-sm" data-testid="person-card">
        <div className="flex items-center gap-2"><span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: w.color }} /><span className="tabular-nums">{when}</span></div>
        <p className="text-xs text-muted-foreground">{w.name}{w.name !== w.email ? ` · ${w.email}` : ""}</p>
      </div>
    </Modal>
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

/** The people whose calendars are laid over mine: a tick shows or hides one, a cross drops it. */
export function PeopleList({ o }: { o: ReturnType<typeof useOverlay> }) {
  return (
    <section aria-label="Lịch của người khác" className="flex flex-col gap-0.5" data-testid="people-list">
      <h3 className="mb-1 px-1 text-[13px] font-semibold">Lịch của người khác</h3>
      {o.people.length > 0 && (
        <ul className="flex flex-col" aria-label="Người đang xem">
          {o.people.map((p) => {
            const a = o.access.get(p.email)?.access;
            const color = colorOfPerson(o.people, p.email);
            return (
              <li key={p.email} className="flex min-h-8 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted" data-testid="people-row" data-email={p.email}>
                <input type="checkbox" checked={!o.off.includes(p.email)} onChange={() => o.toggle(p.email)} aria-label={`Hiện lịch của ${p.name || p.email}`} style={{ accentColor: color }} className="size-4 shrink-0" data-testid="people-tick" />
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate">{p.name || p.email}</span>
                  {a === "none" && <span className="text-xs text-muted-foreground" data-testid="people-none">Không xem được lịch</span>}
                  {a === "busy" && <span className="text-xs text-muted-foreground">Chỉ thấy giờ bận</span>}
                </span>
                <button type="button" aria-label={`Bỏ ${p.name || p.email}`} onClick={() => o.remove(p.email)} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-border hover:text-foreground" data-testid="people-remove"><X size={13} aria-hidden /></button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
