import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AutomationSettings } from "@soe/shared";
import { Button, ErrorText, Field, Input, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { auKeys, getAutomation, type AutoDetail } from "./api";

/** "Cài đặt" of an automation (design 4): name, description and how it runs. The version of the row changes with every draft save, so it is read fresh before saving. */
export function SettingsTab({ detail, canEdit }: { detail: AutoDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description ?? "");
  const [s, setS] = useState<AutomationSettings>(detail.settings);
  const patch = <K extends keyof AutomationSettings>(k: K, v: AutomationSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: async () => {
      const fresh = await getAutomation(detail.id);
      return api<AutoDetail>("PATCH", `/automations/${detail.id}`, { version: fresh.version, name: name.trim(), description: description.trim() || null, settings: s });
    },
    onSuccess: (d) => {
      qc.setQueryData(auKeys.one(detail.id), (old: AutoDetail | undefined) => (old ? { ...old, name: d.name, description: d.description, settings: d.settings, version: d.version } : d));
      void qc.invalidateQueries({ queryKey: ["automation", "list"] });
      notify.ok("Đã lưu cài đặt");
    },
  });
  const same = name === detail.name && description === (detail.description ?? "") && JSON.stringify(s) === JSON.stringify(detail.settings);
  return (
    <form className="flex max-w-xl flex-col gap-4 overflow-y-auto pb-6" data-testid="settings-tab" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(); }}>
      <Field label="Tên automation" required><Input value={name} maxLength={120} disabled={!canEdit} onChange={(e) => setName(e.target.value)} data-testid="setting-name" /></Field>
      <Field label="Mô tả"><Textarea value={description} rows={3} maxLength={500} disabled={!canEdit} onChange={(e) => setDescription(e.target.value)} /></Field>
      <div className="flex flex-col rounded-card border border-border bg-card px-4 py-1 shadow-card">
        <Switch checked={s.rerun_same_record} onChange={(v) => patch("rerun_same_record", v)} disabled={!canEdit} label="Chạy lại cho cùng bản ghi" hint="Bản ghi đổi lần nữa thì chạy lần nữa." />
        <Switch checked={s.ignore_own_changes} onChange={(v) => patch("ignore_own_changes", v)} disabled={!canEdit} label="Bỏ qua thay đổi do chính automation này gây ra" hint="Tránh chạy vòng." />
        <Switch checked={s.include_bulk_import} onChange={(v) => patch("include_bulk_import", v)} disabled={!canEdit} label="Chạy với dữ liệu nhập hàng loạt" hint="Mặc định tắt: nhập file hàng nghìn dòng sẽ không kích hoạt hàng nghìn lượt." />
      </div>
      <Field label="Trần số lượt chạy mỗi giờ" hint="Vượt trần thì automation tự tạm dừng và báo chủ.">
        <Input type="number" min={1} max={100000} value={s.hourly_cap} disabled={!canEdit} onChange={(e) => patch("hourly_cap", Math.max(1, Math.min(100000, Number(e.target.value) || 1)))} data-testid="setting-cap" />
      </Field>
      <Field label="Báo lỗi">
        <Segmented role="radio" label="Báo lỗi" value={s.notify_on_error} onChange={(v) => patch("notify_on_error", v)} items={[{ value: "immediately", label: "Ngay (tối đa 1 lần mỗi giờ)", disabled: !canEdit }, { value: "off", label: "Không báo", disabled: !canEdit }]} />
      </Field>
      <ErrorText error={save.error} />
      {canEdit && <div><Button type="submit" loading={save.isPending} disabled={same || !name.trim()} data-testid="setting-save">Lưu cài đặt</Button></div>}
    </form>
  );
}
