import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, ErrorText, Input } from "@/components/ui/form";
import { SettingsRow, Toggle } from "@/components/ui/settings-rows";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { QUIET_DAYS } from "./quiet-model";

export interface DigestSchedule { morning_digest_at: string; morning_digest_days: number[] }

const AT = /^([01]\d|2[0-3]):(00|15|30|45)$/;
/** A message when the schedule cannot be saved, else null (the server checks the same). */
export const checkDigest = (d: DigestSchedule): string | null =>
  !AT.test(d.morning_digest_at) ? "Chọn giờ theo bước 15 phút (vd 07:45)." : d.morning_digest_days.length === 0 ? "Chọn ít nhất một ngày." : null;

/**
 * The morning digest lines of the card "Cách nhận" (design module6 5.5): on/off saves at once (`toggle`, the page's save); when on, the time (15-minute step,
 * Vietnam time) and the weekdays, saved with their own button and request like the quiet hours, so the button only spins for its own save.
 */
export function DigestRows({ data, toggle }: { data: { morning_digest: boolean } & DigestSchedule; toggle: (on: boolean) => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<DigestSchedule | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const daysRef = useRef<HTMLDivElement>(null);
  const save = useMutation({
    mutationFn: (v: DigestSchedule) => api<DigestSchedule & { morning_digest: boolean }>("PUT", "/notifications/settings", v),
    onSuccess: (r) => {
      // The answer goes into the page's cache before the draft is dropped, so the old values never show for a moment; the refetch then brings the rest.
      qc.setQueryData(["notification-settings"], (old: object | undefined) => (old ? { ...old, morning_digest: r.morning_digest, morning_digest_at: r.morning_digest_at, morning_digest_days: r.morning_digest_days } : old));
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["notification-settings"] });
      notify.ok("Đã lưu lịch bản tin");
    },
  });
  const v = draft ?? { morning_digest_at: data.morning_digest_at, morning_digest_days: data.morning_digest_days };
  // Editing again clears the last answer (an old error under the button, or an old success) as well as the problem found here.
  const set = (p: Partial<DigestSchedule>) => { setDraft({ ...v, ...p }); setProblem(null); save.reset(); };
  const timeBad = problem !== null && !AT.test(v.morning_digest_at);
  const submit = () => {
    const p = checkDigest(v);
    setProblem(p);
    if (!p) return save.mutate(v);
    // Focus goes to the first field that is wrong: the time, else the first weekday box.
    if (!AT.test(v.morning_digest_at)) timeRef.current?.focus();
    else daysRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  };
  // Turning the digest off drops what was being edited: the lines are hidden, a draft left behind would come back later as if saved.
  const onToggle = (on: boolean) => { if (!on) { setDraft(null); setProblem(null); save.reset(); } toggle(on); };
  return (
    <>
      <SettingsRow label="Bản tin buổi sáng" hint="Tóm tắt việc hôm nay, nhắc hẹn và deal cần xử lý, gửi vào giờ và các ngày bạn chọn">
        {data.morning_digest && <Input ref={timeRef} type="time" step={900} value={v.morning_digest_at} aria-invalid={timeBad || undefined} onChange={(e) => set({ morning_digest_at: e.target.value })} aria-label="Giờ gửi bản tin" className="!w-28" data-testid="digest-time" />}
        <Toggle label="Bản tin buổi sáng" checked={data.morning_digest} onChange={onToggle} testid="digest-toggle" />
      </SettingsRow>
      {data.morning_digest && (
        <SettingsRow label="Ngày nhận bản tin" hint="Những ngày trong tuần có bản tin" stack>
          <div ref={daysRef} className="flex flex-wrap items-center gap-x-3 gap-y-1" role="group" aria-label="Ngày nhận bản tin">
            {QUIET_DAYS.map((d) => <label key={d.day} className="flex min-h-9 items-center gap-1.5"><input type="checkbox" checked={v.morning_digest_days.includes(d.day)} onChange={(e) => set({ morning_digest_days: e.target.checked ? [...v.morning_digest_days, d.day] : v.morning_digest_days.filter((x) => x !== d.day) })} data-testid={`digest-day-${d.day}`} />{d.label}</label>)}
          </div>
        </SettingsRow>
      )}
      {data.morning_digest && (draft !== null || problem || save.error) && (
        <div className="flex flex-wrap items-center justify-end gap-3 px-[18px] py-3">
          <ErrorText error={problem ?? save.error} />
          <Button variant="secondary" disabled={draft === null} loading={save.isPending} onClick={submit} data-testid="digest-save">Lưu lịch bản tin</Button>
        </div>
      )}
    </>
  );
}
