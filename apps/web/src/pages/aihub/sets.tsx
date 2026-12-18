import { useNavigate, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ErrorText, Field, Input, PageTitle, Textarea } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Grip, SortableItem, SortableRoot } from "../datahub/sortable";
import { CreateButton, ManageFrame, ManageList, NoManage, SearchAdd, useLeaveGuard, useManageGate } from "../library/manage";
import { SKILL_ICON, SkillIcon } from "./skill-icon";

type Tone = "accent" | "ok" | "warn" | "info";
interface SetItem { id: string; name: string | null; live: boolean }
interface SetRow { id: string; name: string; description: string; tone: Tone; icons: string[]; enabled: boolean; position: number; version: number; skill_count: number; items: SetItem[] }
const KEY = ["aihub", "sets", "manage"] as const;
const SKILLS_MAX = 12;
const ICONS_MAX = 3;
const TONES: { value: Tone; label: string; swatch: string }[] = [
  { value: "accent", label: "Tím", swatch: "bg-primary" },
  { value: "ok", label: "Xanh lá", swatch: "bg-ok" },
  { value: "warn", label: "Cam", swatch: "bg-warn" },
  { value: "info", label: "Xanh dương", swatch: "bg-info" },
];

/** Menu AI Hub, "Bộ skill": the list of skill sets. */
export function SetsPage() {
  const gate = useManageGate("skill");
  if (gate.loading) return null;
  if (!gate.allowed) return <NoManage what="bộ skill" />;
  return (
    <ManageFrame>
      <PageTitle actions={<CreateButton to="/ai-hub/bo-skill/moi" label="Tạo bộ skill" />}>Bộ skill</PageTitle>
      <ManageList
        queryKey={KEY} listPath="/aihub/sets?manage=true" reorderPath="/aihub/sets/reorder" deletePath="/aihub/sets" savePath="/aihub/sets"
        editTo={(id) => `/ai-hub/bo-skill/${id}`} noun="bộ skill" testid="sets"
        empty={{ title: "Chưa có bộ skill nào", hint: "Tạo bộ đầu tiên để gom skill theo vai trò." }}
        toRows={(d) => (d.items as SetRow[]).map((s) => ({ id: s.id, name: s.name, sub: s.description, count: `${s.items.length} skill`, enabled: s.enabled }))}
      />
    </ManageFrame>
  );
}

interface Form { name: string; description: string; tone: Tone; icons: string[]; ids: string[] }
const toForm = (s: SetRow | null): Form => ({ name: s?.name ?? "", description: s?.description ?? "", tone: s?.tone ?? "accent", icons: s?.icons ?? [], ids: s?.items.map((i) => i.id) ?? [] });

/** Create (`moi`) or edit one skill set. */
export function SetEditPage() {
  const gate = useManageGate("skill");
  const { id } = useParams({ strict: false }) as { id: string };
  const isNew = id === "moi";
  const q = useQuery({ queryKey: KEY, queryFn: () => api<{ items: SetRow[] }>("GET", "/aihub/sets?manage=true"), enabled: gate.allowed });
  if (gate.loading) return null;
  if (!gate.allowed) return <NoManage what="bộ skill" />;
  const found = isNew ? null : q.data?.items.find((s) => s.id === id) ?? null;
  if (!isNew && !q.data) return <ManageFrame><ErrorText error={q.error} /></ManageFrame>;
  if (!isNew && !found) return <ManageFrame><ErrorText error={new Error("Không tìm thấy bộ skill.")} /></ManageFrame>;
  return <SetForm key={found?.id ?? "moi"} row={found} />;
}

function SetForm({ row }: { row: SetRow | null }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => toForm(row));
  const [initial] = useState(() => JSON.stringify(form));
  const [info, setInfo] = useState<Record<string, SetItem>>(() => Object.fromEntries((row?.items ?? []).map((i) => [i.id, i])));
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const dirty = !saved && JSON.stringify(form) !== initial;
  const guard = useLeaveGuard(dirty);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const problem = !form.name.trim() ? "Nhập tên bộ skill." : null;
  const save = useMutation({
    mutationFn: () => api("POST", "/aihub/sets", { ...(row ? { id: row.id, version: row.version } : {}), name: form.name.trim(), description: form.description.trim(), tone: form.tone, icons: form.icons, skill_ids: form.ids }),
    onSuccess: () => { setSaved(true); void qc.invalidateQueries({ queryKey: KEY }); void qc.invalidateQueries({ queryKey: ["aihub", "sets"] }); notify.ok("Đã lưu"); setTimeout(() => void nav({ to: "/ai-hub/bo-skill" }), 0); },
    onError: (e) => { if (e instanceof ApiError && e.code === "conflict") setConflict(true); else notify.error(e instanceof Error ? e.message : "Không lưu được"); },
  });
  const reload = () => { void qc.invalidateQueries({ queryKey: KEY }).then(() => { setSaved(true); void nav({ to: "/ai-hub/bo-skill" }); }); };
  const toggleIcon = (i: string) => set({ icons: form.icons.includes(i) ? form.icons.filter((x) => x !== i) : form.icons.length < ICONS_MAX ? [...form.icons, i] : form.icons });
  return (
    <ManageFrame>
      <PageTitle actions={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!!problem || !dirty} disabledReason={problem ?? undefined} data-testid="set-save">Lưu</Button>}>{row ? row.name : "Bộ skill mới"}</PageTitle>
      {guard}
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn-border bg-warn-bg p-3 text-sm" data-testid="set-conflict">
          <span>Bộ skill vừa được người khác sửa. Chưa ghi đè.</span>
          <Button variant="secondary" onClick={reload}>Tải lại</Button>
        </div>
      )}
      <div className="flex flex-col gap-4 rounded-card bg-card p-4 shadow-surface">
        <Field label="Tên" required><Input value={form.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} data-testid="set-name" /></Field>
        <Field label="Mô tả"><Textarea value={form.description} maxLength={200} rows={2} onChange={(e) => set({ description: e.target.value })} data-testid="set-desc" /></Field>
        <Field label="Màu" group>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Màu">
            {TONES.map((t) => (
              <button key={t.value} type="button" role="radio" aria-checked={form.tone === t.value} onClick={() => set({ tone: t.value })} className={cn("inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-medium", form.tone === t.value ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground hover:text-foreground")} data-testid={`tone-${t.value}`}>
                <span aria-hidden className={cn("size-3 rounded-full", t.swatch)} />{t.label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Icon" group>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Icon">
            {Object.entries(SKILL_ICON).map(([k, v]) => (
              <button key={k} type="button" aria-pressed={form.icons.includes(k)} aria-label={v.label} title={v.label} disabled={!form.icons.includes(k) && form.icons.length >= ICONS_MAX} onClick={() => toggleIcon(k)}
                className={cn("flex size-9 cursor-pointer items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-40", form.icons.includes(k) ? "border-primary bg-primary-soft text-primary" : "border-border-soft text-muted-foreground hover:text-foreground")} data-testid={`icon-${k}`}>
                <SkillIcon icon={k} size={28} className="!bg-transparent !text-current" />
              </button>
            ))}
          </div>
        </Field>
      </div>
      <div className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-surface">
        <h2 className="text-sm font-semibold">Skill <span className="num font-normal text-muted-foreground">{form.ids.length}/{SKILLS_MAX}</span></h2>
        <SortableRoot ids={form.ids} axis="y" onReorder={(ids) => set({ ids })}>
          <ul className="flex flex-col gap-1.5" data-testid="set-skills">
            {form.ids.map((sid) => {
              const s = info[sid];
              return (
                <SortableItem key={sid} id={sid} axis="y" render={(box, grip) => (
                  <li {...box} className={cn("flex items-center gap-2 rounded-lg border border-border-soft bg-background px-1.5 py-1 text-sm", box.className)} data-testid="set-skill">
                    <Grip label={`Kéo ${s?.name ?? "skill"}`} props={grip} />
                    <span className="min-w-0 flex-1 truncate">{s?.name ?? "Skill đã xoá"}</span>
                    {s && !s.live && <Badge tone="warn" data-testid="not-live">Chưa xuất bản</Badge>}
                    <Button variant="ghost" className="!px-2" onClick={() => set({ ids: form.ids.filter((x) => x !== sid) })} aria-label={`Gỡ ${s?.name ?? "skill"}`} data-testid="skill-remove"><X size={14} aria-hidden /></Button>
                  </li>
                )} />
              );
            })}
          </ul>
        </SortableRoot>
        {adding ? (
          <SearchAdd<{ id: string; name: string; display_name?: string | null }> placeholder="Tìm skill để thêm" path="/aihub/search?sort=updated_desc" label={(x) => x.display_name || x.name} disabled={form.ids.length >= SKILLS_MAX} excluded={new Set(form.ids)} testid="set-search"
            onPick={(x) => { setInfo((m) => ({ ...m, [x.id]: { id: x.id, name: x.display_name || x.name, live: true } })); set({ ids: [...form.ids, x.id] }); }} onClose={() => setAdding(false)} />
        ) : (
          <Button variant="ghost" className="self-start" disabled={form.ids.length >= SKILLS_MAX} onClick={() => setAdding(true)} data-testid="skill-add"><Plus size={14} aria-hidden />Thêm skill</Button>
        )}
      </div>
    </ManageFrame>
  );
}
