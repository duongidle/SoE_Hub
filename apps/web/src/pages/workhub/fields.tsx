import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Input } from "@/components/ui/form";
import { Avatar, PersonChip, PersonOption } from "@/components/ui/person";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { lookupPeople } from "@/lib/datahub/api";
import type { PersonInfo } from "@/lib/people";
import { cn } from "@/lib/utils";
import { addDays, isoWeekday, PRIORITY_LABEL, vnToday } from "./model";

/** Chooses ONE person of the tree (type to search). `trigger` is the button that opens it; `onPick(null)` clears. */
export function PersonSelect({ trigger, onPick, label, excludeIds, allowClear, meId }: { trigger: React.ReactNode; onPick: (p: PersonInfo | null) => void; label: string; excludeIds?: string[]; allowClear?: boolean; meId?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const found = useQuery({ queryKey: ["ws-people", term], queryFn: () => lookupPeople({ q: term }), enabled: open && term.length > 0 });
  const hide = new Set(excludeIds ?? []);
  const list = (found.data ?? []).filter((p) => !hide.has(p.id));
  const pick = (p: PersonInfo | null) => { setOpen(false); setQ(""); onPick(p); };
  return (
    <Popover label={label} open={open} onOpenChange={setOpen} trigger={trigger} width="w-[20rem]" modal>
      <div className="flex flex-col gap-2">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gõ tên hoặc email" aria-label="Tìm người" className="pl-8" />
        </div>
        {allowClear && <Button variant="ghost" className="justify-start" onClick={() => pick(null)}>Bỏ chọn</Button>}
        {meId && !hide.has(meId) && term === "" && <Button variant="ghost" className="justify-start" onClick={() => pick({ id: meId, full_name: "Tôi" })}>Tôi</Button>}
        {term && found.isLoading && <Skeleton className="h-10 w-full" />}
        {term && !found.isLoading && list.length === 0 && <p className="px-1 text-sm text-muted-foreground">Không thấy ai tên như vậy trong cây của bạn.</p>}
        <ul className="flex flex-col">
          {list.map((p) => (
            <li key={p.id}><button type="button" onClick={() => pick(p)} className="flex min-h-11 w-full items-center rounded-lg px-2 text-left hover:bg-primary-soft sm:min-h-9"><PersonOption person={p} /></button></li>
          ))}
        </ul>
      </div>
    </Popover>
  );
}

/** A person (or "Chưa có") in a field row. `plain` draws no button, for use inside the trigger button of a PersonSelect. */
export function PersonValue({ id, name, empty = "Chưa có", plain }: { id: string | null; name: string | null | undefined; empty?: string; plain?: boolean }) {
  if (!id || !name) return <span className="text-muted-foreground">{empty}</span>;
  return plain ? <span className="inline-flex items-center gap-1.5"><Avatar name={name} /><span>{name}</span></span> : <PersonChip person={{ id, full_name: name }} />;
}

/** Quick days for a deadline: today, tomorrow, next Monday. */
export function quickDays(today = vnToday()): { label: string; date: string }[] {
  return [
    { label: "Hôm nay", date: today },
    { label: "Ngày mai", date: addDays(today, 1) },
    { label: "Thứ 2 tuần sau", date: addDays(today, 8 - isoWeekday(today)) },
  ];
}

/** A date (and an optional time) in a popover: three quick days, a date box, a time box. `onApply(null, null)` clears the deadline. */
export function DuePicker({ trigger, date, time, onApply, label, clearable = true }: { trigger: React.ReactNode; date: string | null; time: string | null; onApply: (date: string | null, time: string | null) => void; label: string; clearable?: boolean }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState(date ?? "");
  const [t, setT] = useState(time ?? "");
  const apply = (dd: string | null, tt: string | null) => { setOpen(false); onApply(dd, tt); };
  return (
    <Popover label={label} open={open} onOpenChange={(o) => { if (o) { setD(date ?? ""); setT(time ?? ""); } setOpen(o); }} trigger={trigger} width="w-[19rem]" modal>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5">
          {quickDays().map((q) => <Button key={q.label} variant="secondary" className="!min-h-9 !px-2.5 text-xs" onClick={() => apply(q.date, t || null)}>{q.label}</Button>)}
        </div>
        <label className="flex flex-col gap-1 text-xs font-medium">Ngày<Input type="date" value={d} onChange={(e) => setD(e.target.value)} aria-label="Ngày" /></label>
        <label className="flex flex-col gap-1 text-xs font-medium">Giờ (không bắt buộc, trống là cả ngày)<Input type="time" value={t} onChange={(e) => setT(e.target.value)} aria-label="Giờ" /></label>
        <div className="flex justify-between gap-2">
          {clearable ? <Button variant="ghost" onClick={() => apply(null, null)}>Bỏ hạn</Button> : <span />}
          <Button disabled={!d} onClick={() => apply(d, t || null)}>Đặt</Button>
        </div>
      </div>
    </Popover>
  );
}

const PRI_ITEMS = (["high", "medium", "low"] as const).map((p) => ({ value: p, label: PRIORITY_LABEL[p] }));
/** Priority: three values, or none; picking the same value again clears it. */
export function PriorityPicker({ value, onChange, disabled, size = "sm", className }: { value: string | null; onChange: (v: "high" | "medium" | "low" | null) => void; disabled?: boolean; size?: "sm" | "md"; className?: string }) {
  return (
    <div className={cn(disabled && "pointer-events-none opacity-60", className)}>
      <Segmented
        label="Ưu tiên"
        role="pressed"
        size={size}
        items={PRI_ITEMS}
        value={value as "high" | "medium" | "low" | null}
        onChange={(v) => onChange(v === value ? null : v)}
      />
    </div>
  );
}
