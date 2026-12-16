import { useState } from "react";
import { Button, ErrorText, Input } from "@/components/ui/form";
import { SettingsRow, Toggle } from "@/components/ui/settings-rows";
import { QUIET_DAYS } from "./quiet-model";

export interface DigestSchedule { morning_digest_at: string; morning_digest_days: number[] }
type Save = { mutate: (b: { morning_digest?: boolean } & Partial<DigestSchedule>, o?: { onSuccess?: () => void }) => void; isPending: boolean; error: unknown };

const AT = /^([01]\d|2[0-3]):(00|15|30|45)$/;
/** A message when the schedule cannot be saved, else null (the server checks the same). */
export const checkDigest = (d: DigestSchedule): string | null =>
  !AT.test(d.morning_digest_at) ? "Chọn giờ theo bước 15 phút (vd 07:45)." : d.morning_digest_days.length === 0 ? "Chọn ít nhất một ngày." : null;

/**
 * The morning digest lines of the card "Cách nhận" (design module6 5.5): on/off saves at once; when on, the time (15-minute step, Vietnam time) and the
 * weekdays, saved with their own button like the quiet hours.
 */
export function DigestRows({ data, save }: { data: { morning_digest: boolean } & DigestSchedule; save: Save }) {
  const [draft, setDraft] = useState<DigestSchedule | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const v = draft ?? { morning_digest_at: data.morning_digest_at, morning_digest_days: data.morning_digest_days };
  const set = (p: Partial<DigestSchedule>) => { setDraft({ ...v, ...p }); setProblem(null); };
  const submit = () => { const p = checkDigest(v); setProblem(p); if (!p) save.mutate(v, { onSuccess: () => setDraft(null) }); };
  return (
    <>
      <SettingsRow label="Bản tin buổi sáng" hint="Tóm tắt việc hôm nay, nhắc hẹn và deal cần xử lý, gửi vào giờ và các ngày bạn chọn">
        {data.morning_digest && <Input type="time" step={900} value={v.morning_digest_at} onChange={(e) => set({ morning_digest_at: e.target.value })} aria-label="Giờ gửi bản tin" className="!w-28" data-testid="digest-time" />}
        <Toggle label="Bản tin buổi sáng" checked={data.morning_digest} onChange={(on) => save.mutate({ morning_digest: on })} testid="digest-toggle" />
      </SettingsRow>
      {data.morning_digest && (
        <SettingsRow label="Ngày nhận bản tin" hint="Những ngày trong tuần có bản tin" stack>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1" role="group" aria-label="Ngày nhận bản tin">
            {QUIET_DAYS.map((d) => <label key={d.day} className="flex min-h-9 items-center gap-1.5"><input type="checkbox" checked={v.morning_digest_days.includes(d.day)} onChange={(e) => set({ morning_digest_days: e.target.checked ? [...v.morning_digest_days, d.day] : v.morning_digest_days.filter((x) => x !== d.day) })} data-testid={`digest-day-${d.day}`} />{d.label}</label>)}
          </div>
        </SettingsRow>
      )}
      {data.morning_digest && (draft !== null || problem) && (
        <div className="flex flex-wrap items-center justify-end gap-3 px-[18px] py-3">
          <ErrorText error={problem} />
          <Button variant="secondary" disabled={draft === null} loading={save.isPending} onClick={submit} data-testid="digest-save">Lưu lịch bản tin</Button>
        </div>
      )}
    </>
  );
}
