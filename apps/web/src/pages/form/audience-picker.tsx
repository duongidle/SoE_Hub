// One box to add who may fill a form: people, a whole team, a role or a Guest preset (design module7 3.1, 12H-23).
import { useQuery } from "@tanstack/react-query";
import { KeyRound, ShieldCheck, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "@/components/ui/person";
import { listTeams, lookupPeople } from "@/lib/datahub/api";
import { disambiguate, type PersonInfo } from "@/lib/people";
import { cn } from "@/lib/utils";
import type { FormDetail } from "./model";

type Audience = FormDetail["audience"];
type Kind = "user" | "team" | "role" | "guest";
interface Opt { kind: Kind; id: string; title: string; sub: string; email?: string | null }

const ROLES = [["manager", "Mọi Manager"], ["leader", "Mọi Leader"], ["user", "Mọi nhân viên"]] as const;
const GUESTS = [["sale", "Mọi Guest mẫu Sale"], ["data", "Mọi Guest mẫu Data"]] as const;
const SUB: Record<Kind, string> = { user: "", team: "Cả team", role: "Vai trò", guest: "Guest" };

const Icon = ({ kind, name }: { kind: Kind; name: string }) => {
  if (kind === "user") return <Avatar name={name} />;
  const I = kind === "team" ? Users : kind === "role" ? ShieldCheck : KeyRound;
  return <span aria-hidden className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><I size={12} /></span>;
};

/** The people of one team, under its row: one line of names (a team is one row of the list; this is for checking who is in it). */
function TeamMembers({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["people-team", id], queryFn: () => lookupPeople({ teamId: id }) });
  return <p className="basis-full pb-1 pl-8 text-xs text-muted-foreground" data-testid="team-member-list">{q.isLoading ? "Đang tải…" : q.error ? "Không tải được team này." : (q.data ?? []).map((p) => p.full_name).join(", ") || "Team chưa có ai."}</p>;
}

/** The add box with its suggestions, and under it the list of everything chosen. Writes the same four lists as before. */
export function AudiencePicker({ value, onChange }: { value: Audience; onChange: (p: Partial<Audience>) => void }) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [openTeam, setOpenTeam] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);
  const teams = useQuery({ queryKey: ["people-teams"], queryFn: listTeams, staleTime: 60_000 });
  const found = useQuery({ queryKey: ["people-picker", term, ""], queryFn: () => lookupPeople({ q: term }), enabled: term.length > 0 });
  const ids = [...value.user_ids, ...value.team_ids];
  const names = useQuery({ queryKey: ["people-ids", ids.join(",")], queryFn: () => (ids.length ? lookupPeople({ ids }) : Promise.resolve([] as PersonInfo[])), placeholderData: (prev) => prev });
  const nameOf = (id: string) => names.data?.find((p) => p.id === id);
  const shown = disambiguate([...value.user_ids, ...value.team_ids].map((id) => nameOf(id)).filter((p): p is PersonInfo => !!p));

  const options = useMemo<Opt[]>(() => {
    const low = term.toLowerCase();
    const hit = (s: string) => !low || s.toLowerCase().includes(low);
    const out: Opt[] = [];
    if (term) for (const p of found.data ?? []) if (!value.user_ids.includes(p.id)) out.push({ kind: "user", id: p.id, title: p.full_name, sub: p.email ?? "", email: p.email });
    for (const t of teams.data ?? []) if (!value.team_ids.includes(t.id) && hit(`Team của ${t.name}`)) out.push({ kind: "team", id: t.id, title: `Team của ${t.name}`, sub: `Cả team · ${t.member_count} người` });
    for (const [r, l] of ROLES) if (!value.roles.includes(r) && hit(l)) out.push({ kind: "role", id: r, title: l, sub: SUB.role });
    for (const [g, l] of GUESTS) if (!value.guest_presets.includes(g) && hit(l)) out.push({ kind: "guest", id: g, title: l, sub: SUB.guest });
    return out;
  }, [term, found.data, teams.data, value]);

  const add = (o: Opt) => {
    if (o.kind === "user") onChange({ user_ids: [...value.user_ids, o.id] });
    else if (o.kind === "team") onChange({ team_ids: [...value.team_ids, o.id] });
    else if (o.kind === "role") onChange({ roles: [...value.roles, o.id] });
    else onChange({ guest_presets: [...value.guest_presets, o.id] });
    setQ(""); setTerm(""); setActive(0);
  };
  const remove = (kind: Kind, id: string) => {
    if (kind === "user") onChange({ user_ids: value.user_ids.filter((x) => x !== id) });
    else if (kind === "team") onChange({ team_ids: value.team_ids.filter((x) => x !== id) });
    else if (kind === "role") onChange({ roles: value.roles.filter((x) => x !== id) });
    else onChange({ guest_presets: value.guest_presets.filter((x) => x !== id) });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { setOpen(true); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter" && open && options[active]) add(options[active]!);
    else if (e.key === "Escape") setOpen(false);
    else return;
    e.preventDefault();
  };

  const sameName = (id: string) => { const n = nameOf(id)?.full_name; return !!n && value.user_ids.filter((x) => nameOf(x)?.full_name === n).length > 1; };
  const rows: { kind: Kind; id: string; title: string; sub: string }[] = [
    ...value.user_ids.map((id) => ({ kind: "user" as const, id, title: shown.get(id) ?? nameOf(id)?.full_name ?? (names.isLoading ? "…" : id.slice(0, 6)), sub: sameName(id) ? (nameOf(id)?.email ?? "") : SUB.user })),
    ...value.team_ids.map((id) => ({ kind: "team" as const, id, title: `Team của ${nameOf(id)?.full_name ?? (names.isLoading ? "…" : id.slice(0, 6))}`, sub: teams.data?.find((t) => t.id === id) ? `${teams.data.find((t) => t.id === id)!.member_count} người` : SUB.team })),
    ...value.roles.map((r) => ({ kind: "role" as const, id: r, title: ROLES.find(([x]) => x === r)?.[1] ?? r, sub: SUB.role })),
    ...value.guest_presets.map((g) => ({ kind: "guest" as const, id: g, title: GUESTS.find(([x]) => x === g)?.[1] ?? g, sub: SUB.guest })),
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="audience">
      <div ref={box} className="relative">
        <input
          role="combobox" aria-expanded={open} aria-controls="audience-options" aria-label="Thêm người, team hoặc nhóm" data-testid="audience-input"
          value={q} placeholder="Thêm người, team hoặc nhóm" autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
          className="min-h-11 w-full rounded-[9px] border border-border bg-card px-3 py-1.5 text-base outline-none transition-colors placeholder:text-faint hover:border-primary-border focus:border-primary sm:min-h-9 sm:text-sm"
        />
        {open && (
          <ul id="audience-options" role="listbox" className="contain-scroll-y absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-pop bg-card p-1 shadow-pop">
            {options.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">{found.isLoading ? "Đang tìm…" : term ? "Không tìm thấy ai." : "Đã chọn hết các lựa chọn có sẵn."}</li>}
            {options.map((o, i) => (
              <li key={`${o.kind}:${o.id}`} role="option" aria-selected={i === active}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(o)} onMouseMove={() => setActive(i)}
                  className={cn("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left sm:min-h-9", i === active && "bg-muted")}>
                  <Icon kind={o.kind} name={o.title} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-sm">{o.title}</span>
                  {o.sub && <span className="shrink-0 text-xs text-muted-foreground">{o.sub}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-[9px] border border-dashed border-border px-3 py-3 text-center text-xs text-muted-foreground" data-testid="audience-empty">Chưa có ai. Chỉ chủ form điền được.</p>
      ) : (
        <ul aria-label="Đã chọn" className="contain-scroll-y max-h-64 divide-y divide-border-soft overflow-y-auto rounded-[9px] border border-border">
          {rows.map((r) => (
            <li key={`${r.kind}:${r.id}`} className="flex flex-wrap items-center gap-x-2.5 px-3 py-1.5 min-h-10">
              <Icon kind={r.kind} name={r.title} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-sm">{r.title}</span>
              {r.sub && <span className="shrink-0 text-xs text-muted-foreground">{r.sub}</span>}
              {r.kind === "team" && <button type="button" aria-expanded={!!openTeam[r.id]} onClick={() => setOpenTeam((o) => ({ ...o, [r.id]: !o[r.id] }))} className="shrink-0 rounded px-1.5 py-1 text-xs text-primary hover:underline" data-testid="team-members">{openTeam[r.id] ? "Ẩn từng người" : "Xem từng người"}</button>}
              <button type="button" aria-label={`Bỏ ${r.title}`} onClick={() => remove(r.kind, r.id)} className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"><X size={14} aria-hidden /></button>
              {r.kind === "team" && openTeam[r.id] && <TeamMembers id={r.id} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
