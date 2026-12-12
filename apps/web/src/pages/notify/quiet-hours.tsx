import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ErrorText, Input } from "@/components/ui/form";
import { SettingsRow } from "@/components/ui/settings-rows";
import { Toggle } from "@/components/ui/settings-rows";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { checkQuiet, QUIET_DAYS, type Quiet } from "./quiet-model";

const KEY = ["prefs", "notify.quiet"] as const;

/**
 * Quiet hours of Web Push (design module10 7, module6 5.2), as lines of the card "Cách nhận": in this time a notice still reaches the bell but is not pushed to the
 * devices, except the important kinds, reminders and due notices. "21:00 - 07:30" crosses midnight; the whole days listed are quiet all day.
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
  if (!v) return q.isError ? <div className="px-[18px] py-3"><ErrorText error={q.error} /></div> : null;
  const set = (p: Partial<Quiet>) => { setDraft({ ...v, ...p }); setProblem(null); };
  const submit = () => { const p = checkQuiet(v); setProblem(p); if (!p) save.mutate(v); };
  return (
    <>
      <SettingsRow label="Giờ yên lặng" hint="Không đẩy về máy trong giờ này. Thông báo vẫn vào chuông; loại quan trọng, nhắc hẹn và nhắc hạn vẫn được đẩy." testid="quiet-card">
        <Input type="time" value={v.from} disabled={!v.enabled} onChange={(e) => set({ from: e.target.value })} aria-label="Yên lặng từ" className="!w-28" data-testid="quiet-from" />
        <span aria-hidden>đến</span>
        <Input type="time" value={v.to} disabled={!v.enabled} onChange={(e) => set({ to: e.target.value })} aria-label="Yên lặng đến" className="!w-28" data-testid="quiet-to" />
        <Toggle label="Không đẩy thông báo vào giờ yên lặng" checked={v.enabled} onChange={(on) => set({ enabled: on })} testid="quiet-enabled" />
      </SettingsRow>
      {v.enabled && (
        <SettingsRow label="Cả ngày yên lặng" hint="Những ngày không đẩy gì về máy" stack>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1" role="group" aria-label="Cả ngày yên lặng">
            {QUIET_DAYS.map((d) => <label key={d.day} className="flex min-h-9 items-center gap-1.5"><input type="checkbox" checked={v.days.includes(d.day)} onChange={(e) => set({ days: e.target.checked ? [...v.days, d.day] : v.days.filter((x) => x !== d.day) })} data-testid={`quiet-day-${d.day}`} />{d.label}</label>)}
          </div>
        </SettingsRow>
      )}
      {(draft !== null || problem || save.error) && (
        <div className="flex flex-wrap items-center justify-end gap-3 px-[18px] py-3">
          <ErrorText error={problem ?? save.error} />
          <Button variant="secondary" disabled={draft === null} loading={save.isPending} onClick={submit} data-testid="quiet-save">Lưu giờ yên lặng</Button>
        </div>
      )}
    </>
  );
}
