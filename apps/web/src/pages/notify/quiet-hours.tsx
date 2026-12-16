import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ErrorText } from "@/components/ui/form";
import { SettingsRow } from "@/components/ui/settings-rows";
import { Toggle } from "@/components/ui/settings-rows";
import { TimeSelect } from "@/components/ui/time-select";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { checkQuiet, type Quiet } from "./quiet-model";
import { WeekdayChecks } from "./weekday-checks";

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
        <TimeSelect value={v.from} disabled={!v.enabled} onChange={(t) => set({ from: t })} aria-label="Yên lặng từ" data-testid="quiet-from" />
        <span aria-hidden>đến</span>
        <TimeSelect value={v.to} disabled={!v.enabled} onChange={(t) => set({ to: t })} aria-label="Yên lặng đến" data-testid="quiet-to" />
        <Toggle label="Không đẩy thông báo vào giờ yên lặng" checked={v.enabled} onChange={(on) => set({ enabled: on })} testid="quiet-enabled" />
      </SettingsRow>
      {v.enabled && (
        <SettingsRow label="Cả ngày yên lặng" hint="Những ngày không đẩy gì về máy" stack>
          <WeekdayChecks days={v.days} onChange={(d) => set({ days: d })} label="Cả ngày yên lặng" testid="quiet-day" />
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
