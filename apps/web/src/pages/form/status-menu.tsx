// The response state of a form on the editor top bar, on every step (V1.2-F, design module7 3.2): a chip that opens a menu
// Đang nhận / Tạm dừng / Đã đóng (POST /forms/:id/status). A form never published shows "Nháp", locked.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Lock } from "lucide-react";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { errorMessage } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, STATUS_TONE } from "./list";
import type { FormDetail } from "./model";

type Status = "open" | "paused" | "closed";
const ITEMS: [Status, string, string][] = [
  ["open", "Đang nhận", "Người có quyền điền được ngay"],
  ["paused", "Tạm dừng", "Tạm không nhận, mở lại lúc nào cũng được"],
  ["closed", "Đã đóng", "Người mở form thấy câu báo đã đóng"],
];
const CHIP: Record<string, string> = { ok: "bg-ok-bg text-ok", warn: "bg-warn-bg text-warn", info: "bg-info-bg text-info", muted: "bg-muted text-muted-foreground" };
const DOT: Record<string, string> = { ok: "bg-ok-dot", warn: "bg-warn-dot", info: "bg-info-dot", muted: "bg-faint" };
const chipClass = "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium sm:min-h-8";

/** `onChanged` re-reads the form after the state changed. The chip shows what a filler meets now (`state`: also "Chưa mở" before the open time); the tick in the menu is the owner's choice (`status`). */
export function StatusMenu({ form, onChanged }: { form: FormDetail; onChanged: () => void }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (s: Status) => api("POST", `/forms/${form.id}/status`, { status: s }),
    onSuccess: (_r, s) => { notify.ok(`Đã chuyển sang ${STATUS_LABEL[s]}`); onChanged(); void qc.invalidateQueries({ queryKey: ["forms"] }); void qc.invalidateQueries({ queryKey: ["form-audience", form.id] }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const tone = STATUS_TONE[form.state] ?? "muted";
  const label = STATUS_LABEL[form.state] ?? form.state;
  if (form.published_version === 0) {
    return (
      <Tip label="Chưa xuất bản. Xuất bản form để bắt đầu nhận phản hồi.">
        <span tabIndex={0} className={cn(chipClass, CHIP.muted, "cursor-not-allowed")} data-testid="form-state" aria-label={`Trạng thái: ${label}, chưa xuất bản nên chưa đổi được`}>
          <Lock size={12} aria-hidden />{label}
        </span>
      </Tip>
    );
  }
  // The state the filler meets differs from the owner's choice (not open yet, or paused because the table was deleted): say why.
  const why = form.state !== form.status && form.state_reason ? form.state_reason : null;
  return (
    <Menu align="end" trigger={
      <button type="button" disabled={set.isPending} className={cn(chipClass, CHIP[tone], "cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-wait disabled:opacity-60")} data-testid="form-state" aria-label={`Trạng thái nhận phản hồi: ${label}. Bấm để đổi`}>
        <span aria-hidden className={cn("size-1.5 rounded-full", DOT[tone])} />{label}<ChevronDown size={14} aria-hidden />
      </button>
    }>
      <div className="w-[260px] max-w-full">
        {ITEMS.map(([v, t, h]) => (
          <MenuItem key={v} role="menuitemradio" aria-checked={form.status === v} onSelect={() => { if (form.status !== v) set.mutate(v); }} data-testid={`status-menu-${v}`} className="items-start py-2">
            <span className="min-w-0 flex-1"><span className="block font-medium">{t}</span><span className="block text-xs text-muted-foreground">{h}</span></span>
            {form.status === v && <Check size={14} aria-hidden className="mt-0.5 shrink-0 text-primary" />}
          </MenuItem>
        ))}
        <MenuSeparator />
        {why && <p className="px-3 pt-1 text-xs text-warn" data-testid="status-reason">{why}</p>}
        <p className="px-3 py-1.5 text-xs text-muted-foreground">Lịch tự mở và tự đóng đặt ở bước Thiết lập.</p>
      </div>
    </Menu>
  );
}
