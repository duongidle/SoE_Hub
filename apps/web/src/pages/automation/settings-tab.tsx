import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AutomationSettings } from "@soe/shared";
import { ErrorText, Input, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Tip } from "@/components/ui/tooltip";
import { SectionTitle } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { auKeys, getAutomation, type AutoDetail } from "./api";

function Row({ label, tip, children }: { label: string; tip?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-6 border-b border-border-soft px-4 py-2 last:border-b-0">
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
        {label}
        {tip && <Tip label={tip}><span tabIndex={0} aria-label={tip} className="inline-flex text-faint"><CircleHelp size={14} aria-hidden /></span></Tip>}
      </span>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <SectionTitle>{title}</SectionTitle>
      <div className="overflow-hidden rounded-card bg-card shadow-surface">{children}</div>
    </section>
  );
}

/** "Cài đặt" of an automation, as the settings list of V1: groups of "name on the left, control on the right"; every change saves by itself a moment later. */
export function SettingsTab({ detail, canEdit }: { detail: AutoDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description ?? "");
  const [s, setS] = useState<AutomationSettings>(detail.settings);
  const saved = useRef(JSON.stringify({ name: detail.name, description: detail.description ?? "", s: detail.settings }));
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const patch = <K extends keyof AutomationSettings>(k: K, v: AutomationSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: async (v: { name: string; description: string; s: AutomationSettings }) => {
      const fresh = await getAutomation(detail.id);
      return api<AutoDetail>("PATCH", `/automations/${detail.id}`, { version: fresh.version, name: v.name, description: v.description || null, settings: v.s });
    },
    onSuccess: (d, v) => {
      saved.current = JSON.stringify({ name: v.name, description: v.description, s: v.s });
      qc.setQueryData(auKeys.one(detail.id), (old: AutoDetail | undefined) => (old ? { ...old, name: d.name, description: d.description, settings: d.settings, version: d.version } : d));
      void qc.invalidateQueries({ queryKey: ["automation", "list"] });
      setState("saved");
    },
    onError: () => setState("idle"),
  });
  const mutate = save.mutate;
  useEffect(() => {
    if (!canEdit || !name.trim()) return;
    const now = JSON.stringify({ name: name.trim(), description: description.trim(), s });
    if (now === saved.current) return;
    const t = setTimeout(() => { setState("saving"); mutate({ name: name.trim(), description: description.trim(), s }); }, 700);
    return () => clearTimeout(t);
  }, [name, description, s, canEdit, mutate]);
  return (
    <div className="flex max-w-2xl flex-col gap-5 overflow-y-auto pb-6" data-testid="settings-tab">
      <Group title="Chung">
        <Row label="Tên automation"><Input value={name} maxLength={120} disabled={!canEdit} onChange={(e) => setName(e.target.value)} data-testid="setting-name" className="!w-72" aria-label="Tên automation" /></Row>
        <Row label="Mô tả"><Textarea value={description} rows={2} maxLength={500} disabled={!canEdit} onChange={(e) => setDescription(e.target.value)} className="!w-72" aria-label="Mô tả" /></Row>
      </Group>
      <Group title="Chạy">
        <Row label="Chạy lại cho cùng dòng" tip="Dòng đổi lần nữa thì chạy lần nữa."><Switch checked={s.rerun_same_record} onChange={(v) => patch("rerun_same_record", v)} disabled={!canEdit} label={<span className="sr-only">Chạy lại cho cùng dòng</span>} className="!min-h-0 !py-0 !gap-0" /></Row>
        <Row label="Bỏ qua thay đổi do chính automation này gây ra" tip="Tránh chạy vòng."><Switch checked={s.ignore_own_changes} onChange={(v) => patch("ignore_own_changes", v)} disabled={!canEdit} label={<span className="sr-only">Bỏ qua thay đổi do chính automation này gây ra</span>} className="!min-h-0 !py-0 !gap-0" /></Row>
        <Row label="Chạy với dữ liệu nhập hàng loạt" tip="Mặc định tắt: nhập file hàng nghìn dòng sẽ không kích hoạt hàng nghìn lượt chạy."><Switch checked={s.include_bulk_import} onChange={(v) => patch("include_bulk_import", v)} disabled={!canEdit} label={<span className="sr-only">Chạy với dữ liệu nhập hàng loạt</span>} className="!min-h-0 !py-0 !gap-0" /></Row>
      </Group>
      <Group title="Giới hạn">
        <Row label="Số lượt chạy tối đa mỗi giờ" tip="Vượt mức này thì automation tự tạm dừng và báo cho chủ.">
          <Input type="number" min={1} max={100000} value={s.hourly_cap} disabled={!canEdit} onChange={(e) => patch("hourly_cap", Math.max(1, Math.min(100000, Number(e.target.value) || 1)))} data-testid="setting-cap" className="!w-32" aria-label="Số lượt chạy tối đa mỗi giờ" />
        </Row>
      </Group>
      <Group title="Báo lỗi">
        <Row label="Khi có lượt lỗi">
          <Segmented role="radio" label="Báo lỗi" value={s.notify_on_error} onChange={(v) => patch("notify_on_error", v)} items={[{ value: "immediately", label: "Báo ngay", disabled: !canEdit }, { value: "off", label: "Không báo", disabled: !canEdit }]} />
        </Row>
      </Group>
      <div className="h-5 text-xs text-muted-foreground" role="status" data-testid="setting-state">{state === "saving" ? "Đang lưu…" : state === "saved" ? "Đã lưu" : ""}</div>
      <ErrorText error={save.error} />
    </div>
  );
}
