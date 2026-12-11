import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoonStar } from "lucide-react";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, ErrorText, Input } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { checkQuiet, QUIET_DAYS, type Quiet } from "./quiet-model";

const KEY = ["prefs", "notify.quiet"] as const;

/**
 * Quiet hours of Web Push (design module10 7, module6 5.2): in this time a notice still reaches the bell but is not pushed to the devices, except the
 * important kinds, reminders and due notices. "21:00 - 07:30" crosses midnight; the whole days listed are quiet all day.
 */
export function QuietHours() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, staleTime: 30_000, queryFn: async () => (await api<{ value: Quiet }>("GET", "/me/prefs/notify.quiet")).value });
  const [draft, setDraft] = useState<Quiet | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (v: Quiet) => api("PUT", "/me/prefs/notify.quiet", { value: v }),
    onSuccess: () => { setDraft(null); void qc.invalidateQueries({ queryKey: KEY }); notify.ok("Đã lưu giờ yên lặng"); },
  });
  const v = draft ?? q.data;
  if (!v) return q.isError ? <ErrorText error={q.error} /> : null;
  const set = (p: Partial<Quiet>) => { setDraft({ ...v, ...p }); setProblem(null); };
  const submit = () => { const p = checkQuiet(v); setProblem(p); if (!p) save.mutate(v); };
  return (
    <Card data-testid="quiet-card">
      <CardHeader className="flex-row items-center gap-2"><MoonStar className="size-4 text-muted-foreground" aria-hidden /><CardTitle>Giờ yên lặng</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <Switch label={<span className="text-[13px] font-medium">Không đẩy thông báo vào giờ yên lặng</span>} hint={<span className="text-xs">Thông báo vẫn vào chuông. Loại quan trọng, nhắc hẹn và nhắc hạn vẫn được đẩy.</span>} checked={v.enabled} onChange={(on) => set({ enabled: on })} testid="quiet-enabled" />
        <fieldset disabled={!v.enabled} className="flex flex-col gap-3 disabled:opacity-60">
          <div className="flex flex-wrap items-center gap-2">
            <Input type="time" value={v.from} onChange={(e) => set({ from: e.target.value })} aria-label="Yên lặng từ" className="!w-28" data-testid="quiet-from" />
            <span aria-hidden>đến</span>
            <Input type="time" value={v.to} onChange={(e) => set({ to: e.target.value })} aria-label="Yên lặng đến" className="!w-28" data-testid="quiet-to" />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1" role="group" aria-label="Cả ngày yên lặng">
            <span className="text-xs text-muted-foreground">Cả ngày yên lặng:</span>
            {QUIET_DAYS.map((d) => <label key={d.day} className="flex min-h-9 items-center gap-1.5"><input type="checkbox" checked={v.days.includes(d.day)} onChange={(e) => set({ days: e.target.checked ? [...v.days, d.day] : v.days.filter((x) => x !== d.day) })} data-testid={`quiet-day-${d.day}`} />{d.label}</label>)}
          </div>
        </fieldset>
        <ErrorText error={problem ?? save.error} />
        <div><Button variant="secondary" disabled={draft === null} loading={save.isPending} onClick={submit} data-testid="quiet-save">Lưu</Button></div>
      </CardContent>
    </Card>
  );
}
