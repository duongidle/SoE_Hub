import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragOverEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GripVertical, Plus, X } from "lucide-react";
import { useState } from "react";
import { ROLE_LABELS, type Role } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ErrorText, Field, Input, PageTitle, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { notify } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { listTeams } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { CreateButton, ManageFrame, ManageList, NoManage, SearchAdd, newKey, useLeaveGuard, useManageGate } from "../library/manage";

interface PathArticle { id: string; title: string | null; live: boolean }
interface PathAudience { kind: "all" | "role" | "team"; roles: string[]; tree_ids: string[] }
interface PathRow { id: string; name: string; description: string; enabled: boolean; position: number; version: number; audience: PathAudience; stages: { name: string; articles: PathArticle[] }[] }
const KEY = ["knowledge", "paths", "manage"] as const;
const ROLES = ["admin", "manager", "leader", "user", "guest"] as const;
const STAGES_MAX = 10;
const PER_STAGE_MAX = 30;
const TOTAL_MAX = 100;

const countOf = (p: PathRow) => p.stages.reduce((n, s) => n + s.articles.length, 0);

/** Menu Knowledge, "Lộ trình đọc": the list of reading paths. */
export function PathsPage() {
  const gate = useManageGate("article");
  const teams = useQuery({ queryKey: ["people-teams"], queryFn: listTeams, staleTime: 60_000, enabled: gate.allowed });
  if (gate.loading) return null;
  if (!gate.allowed) return <NoManage what="lộ trình đọc" />;
  const who = (a: PathAudience) =>
    a.kind === "all" ? "Mọi người"
    : a.kind === "role" ? a.roles.map((r) => ROLE_LABELS[r as Role] ?? r).join(", ")
    : a.tree_ids.map((id) => `Team ${teams.data?.find((t) => t.id === id)?.name ?? "…"}`).join(", ");
  return (
    <ManageFrame>
      <PageTitle actions={<CreateButton to="/knowledge/lo-trinh/moi" label="Tạo lộ trình" />}>Lộ trình đọc</PageTitle>
      <ManageList
        queryKey={KEY} listPath="/knowledge/paths" reorderPath="/knowledge/paths/reorder" deletePath="/knowledge/paths" savePath="/knowledge/paths"
        editTo={(id) => `/knowledge/lo-trinh/${id}`} noun="lộ trình" testid="paths"
        empty={{ title: "Chưa có lộ trình nào", hint: "Tạo lộ trình đầu tiên để người đọc có thứ tự bài." }}
        toRows={(d) => (d.items as PathRow[]).map((p) => ({ id: p.id, name: p.name, sub: who(p.audience), count: `${countOf(p)} bài`, enabled: p.enabled }))}
      />
    </ManageFrame>
  );
}

interface Stage { key: string; name: string; ids: string[] }
interface Form { name: string; description: string; enabled: boolean; audience: PathAudience; stages: Stage[] }
const blank = (): Form => ({ name: "", description: "", enabled: true, audience: { kind: "all", roles: [], tree_ids: [] }, stages: [{ key: newKey(), name: "Chặng 1", ids: [] }] });
const toForm = (p: PathRow): Form => ({ name: p.name, description: p.description, enabled: p.enabled, audience: p.audience, stages: p.stages.map((s) => ({ key: newKey(), name: s.name, ids: s.articles.map((a) => a.id) })) });

/** Create (`moi`) or edit one reading path. */
export function PathEditPage() {
  const gate = useManageGate("article");
  const { id } = useParams({ strict: false }) as { id: string };
  const isNew = id === "moi";
  const q = useQuery({ queryKey: KEY, queryFn: () => api<{ items: PathRow[] }>("GET", "/knowledge/paths"), enabled: gate.allowed });
  if (gate.loading) return null;
  if (!gate.allowed) return <NoManage what="lộ trình đọc" />;
  const found = isNew ? undefined : q.data?.items.find((p) => p.id === id);
  if (!isNew && !q.data) return <ManageFrame><ErrorText error={q.error} /></ManageFrame>;
  if (!isNew && !found) return <ManageFrame><ErrorText error={new Error("Không tìm thấy lộ trình.")} /></ManageFrame>;
  return <PathForm key={found?.id ?? "moi"} row={found ?? null} />;
}

function PathForm({ row }: { row: PathRow | null }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => (row ? toForm(row) : blank()));
  const [initial] = useState(() => JSON.stringify(form, (k, v) => (k === "key" ? undefined : v)));
  const [info, setInfo] = useState<Record<string, PathArticle>>(() => Object.fromEntries((row?.stages ?? []).flatMap((s) => s.articles.map((a) => [a.id, a]))));
  const [adding, setAdding] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const teams = useQuery({ queryKey: ["people-teams"], queryFn: listTeams, staleTime: 60_000 });
  const dirty = !saved && JSON.stringify(form, (k, v) => (k === "key" ? undefined : v)) !== initial;
  const guard = useLeaveGuard(dirty);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const total = form.stages.reduce((n, s) => n + s.ids.length, 0);
  const a = form.audience;
  const problem = !form.name.trim() ? "Nhập tên lộ trình."
    : form.stages.some((s) => !s.name.trim()) ? "Mỗi chặng cần tên."
    : a.kind === "role" && !a.roles.length ? "Chọn ít nhất một vai trò."
    : a.kind === "team" && !a.tree_ids.length ? "Chọn ít nhất một team." : null;
  const save = useMutation({
    mutationFn: () => api("POST", "/knowledge/paths", {
      ...(row ? { id: row.id, version: row.version } : {}),
      name: form.name.trim(), description: form.description.trim(), enabled: form.enabled,
      audience: a.kind === "all" ? { kind: "all" } : a.kind === "role" ? { kind: "role", roles: a.roles } : { kind: "team", tree_ids: a.tree_ids },
      stages: form.stages.map((s) => ({ name: s.name.trim(), article_ids: s.ids })),
    }),
    onSuccess: () => { setSaved(true); void qc.invalidateQueries({ queryKey: KEY }); void qc.invalidateQueries({ queryKey: ["knowledge", "path"] }); notify.ok("Đã lưu"); setTimeout(() => void nav({ to: "/knowledge/lo-trinh" }), 0); },
    onError: (e) => { if (e instanceof ApiError && e.code === "conflict") setConflict(true); else notify.error(e instanceof Error ? e.message : "Không lưu được"); },
  });
  const reload = () => { void qc.invalidateQueries({ queryKey: KEY }).then(() => { setSaved(true); void nav({ to: "/knowledge/lo-trinh" }); }); };
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const used = new Set(form.stages.flatMap((s) => s.ids));
  return (
    <ManageFrame>
      <PageTitle actions={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!!problem || !dirty} disabledReason={problem ?? undefined} data-testid="path-save">Lưu</Button>}>{row ? row.name : "Lộ trình mới"}</PageTitle>
      {guard}
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn-border bg-warn-bg p-3 text-sm" data-testid="path-conflict">
          <span>Lộ trình vừa được người khác sửa. Chưa ghi đè.</span>
          <Button variant="secondary" onClick={reload}>Tải lại</Button>
        </div>
      )}
      <div className="flex flex-col gap-4 rounded-card bg-card p-4 shadow-surface">
        <Field label="Tên" required><Input value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} data-testid="path-name" /></Field>
        <Field label="Mô tả"><Textarea value={form.description} maxLength={300} rows={2} onChange={(e) => set({ description: e.target.value })} data-testid="path-desc" /></Field>
        <Field label="Người đọc" group>
          <Segmented label="Người đọc" value={a.kind} onChange={(kind) => set({ audience: { ...a, kind } })} items={[{ value: "all", label: "Mọi người", testid: "aud-all" }, { value: "role", label: "Vai trò", testid: "aud-role" }, { value: "team", label: "Team", testid: "aud-team" }]} />
          {a.kind === "role" && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ROLES.map((r) => <Chip key={r} on={a.roles.includes(r)} onClick={() => set({ audience: { ...a, roles: toggleIn(a.roles, r) } })}>{ROLE_LABELS[r]}</Chip>)}
            </div>
          )}
          {a.kind === "team" && (
            <div className="mt-2 flex flex-wrap gap-1.5" data-testid="aud-teams">
              {(teams.data ?? []).map((t) => <Chip key={t.id} on={a.tree_ids.includes(t.id)} onClick={() => set({ audience: { ...a, tree_ids: toggleIn(a.tree_ids, t.id) } })}>Team {t.name}</Chip>)}
              {teams.data?.length === 0 && <span className="text-sm text-muted-foreground">Chưa có team nào.</span>}
            </div>
          )}
        </Field>
      </div>
      <StagesEditor stages={form.stages} setStages={(fn) => setForm((f) => ({ ...f, stages: fn(f.stages) }))} info={info} total={total} adding={adding} setAdding={setAdding} used={used} onAdd={(sk, art) => { setInfo((m) => ({ ...m, [art.id]: art })); setForm((f) => ({ ...f, stages: f.stages.map((s) => (s.key === sk ? { ...s, ids: [...s.ids, art.id] } : s)) })); }} />
      {form.stages.length < STAGES_MAX && (
        <Button variant="secondary" className="self-start" onClick={() => setForm((f) => ({ ...f, stages: [...f.stages, { key: newKey(), name: `Chặng ${f.stages.length + 1}`, ids: [] }] }))} data-testid="stage-add"><Plus size={14} aria-hidden />Thêm chặng</Button>
      )}
    </ManageFrame>
  );
}

const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={onClick} className={cn("inline-flex min-h-8 cursor-pointer items-center rounded-full px-3 text-sm font-medium transition-colors", on ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground hover:text-foreground")}>{children}</button>
);

const SID = (k: string) => `stage:${k}`;
const DID = (k: string) => `drop:${k}`;

/** The stages: drag a stage by its grip, an article by its row, in a stage or to another one. */
function StagesEditor({ stages, setStages, info, total, adding, setAdding, used, onAdd }: {
  stages: Stage[];
  setStages: (fn: (s: Stage[]) => Stage[]) => void;
  info: Record<string, PathArticle>;
  total: number;
  adding: string | null;
  setAdding: (k: string | null) => void;
  used: ReadonlySet<string>;
  onAdd: (stageKey: string, a: PathArticle) => void;
}) {
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  // A stage only meets stages; an article meets articles and the empty-stage drop areas.
  const collide: CollisionDetection = (args) => {
    const stage = String(args.active.id).startsWith("stage:");
    return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => String(c.id).startsWith("stage:") === stage) });
  };
  const ownerOf = (list: Stage[], id: string) => list.find((s) => s.ids.includes(id) || SID(s.key) === id || DID(s.key) === id);
  const over = (e: DragOverEvent) => {
    const act = String(e.active.id);
    if (act.startsWith("stage:") || !e.over) return;
    const ov = String(e.over.id);
    setStages((list) => {
      const from = ownerOf(list, act);
      const to = ownerOf(list, ov);
      if (!from || !to || from.key === to.key) return list;
      const at = to.ids.indexOf(ov);
      const rect = e.active.rect.current.translated;
      const below = !!rect && at >= 0 && rect.top > e.over!.rect.top + e.over!.rect.height / 2;
      return list.map((s) => {
        if (s.key === from.key) return { ...s, ids: s.ids.filter((x) => x !== act) };
        if (s.key !== to.key) return s;
        const ids = [...s.ids];
        ids.splice(at < 0 ? ids.length : at + (below ? 1 : 0), 0, act);
        return { ...s, ids };
      });
    });
  };
  const end = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const act = String(e.active.id);
    const ov = String(e.over.id);
    setStages((list) => {
      if (act.startsWith("stage:")) {
        const from = list.findIndex((s) => SID(s.key) === act);
        const to = list.findIndex((s) => SID(s.key) === ov);
        return from >= 0 && to >= 0 ? arrayMove(list, from, to) : list;
      }
      const st = list.find((s) => s.ids.includes(act));
      if (!st || !st.ids.includes(ov)) return list;
      return list.map((s) => (s.key === st.key ? { ...s, ids: arrayMove(s.ids, s.ids.indexOf(act), s.ids.indexOf(ov)) } : s));
    });
  };
  return (
    <DndContext sensors={sensors} collisionDetection={collide} onDragOver={over} onDragEnd={end}>
      <SortableContext items={stages.map((s) => SID(s.key))} strategy={verticalListSortingStrategy}>
        <div className="flex flex-col gap-3" data-testid="stages">
          {stages.map((s) => (
            <StageBox key={s.key} stage={s} info={info} canRemove={stages.length > 1}
              onName={(name) => setStages((l) => l.map((x) => (x.key === s.key ? { ...x, name } : x)))}
              onRemove={() => setStages((l) => l.filter((x) => x.key !== s.key))}
              onRemoveArticle={(aid) => setStages((l) => l.map((x) => (x.key === s.key ? { ...x, ids: x.ids.filter((i) => i !== aid) } : x)))}
              adding={adding === s.key} setAdding={(on) => setAdding(on ? s.key : null)}
              full={s.ids.length >= PER_STAGE_MAX || total >= TOTAL_MAX} used={used} onAdd={(a) => onAdd(s.key, a)} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function StageBox({ stage, info, canRemove, onName, onRemove, onRemoveArticle, adding, setAdding, full, used, onAdd }: {
  stage: Stage; info: Record<string, PathArticle>; canRemove: boolean; onName: (n: string) => void; onRemove: () => void; onRemoveArticle: (id: string) => void;
  adding: boolean; setAdding: (on: boolean) => void; full: boolean; used: ReadonlySet<string>; onAdd: (a: PathArticle) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: SID(stage.key) });
  const { setNodeRef: dropRef, isOver } = useDroppable({ id: DID(stage.key), disabled: stage.ids.length > 0 });
  return (
    <section ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform ? { ...transform, x: 0 } : null), transition, ...(isDragging ? { position: "relative", zIndex: 20 } : null) }}
      className={cn("flex flex-col gap-2 rounded-card bg-card p-3 shadow-surface", isDragging && "opacity-90 shadow-md")} data-testid="stage">
      <div className="flex items-center gap-1.5">
        <button type="button" ref={setActivatorNodeRef} aria-label={`Kéo chặng ${stage.name}`} title="Kéo để đổi chỗ" className="flex min-h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-faint hover:text-foreground active:cursor-grabbing" {...attributes} {...listeners}><GripVertical size={16} aria-hidden /></button>
        <Input value={stage.name} maxLength={60} aria-label="Tên chặng" onChange={(e) => onName(e.target.value)} data-testid="stage-name" />
        <Button variant="ghost" className="!px-2" disabled={!canRemove} onClick={onRemove} aria-label={`Xoá chặng ${stage.name}`} data-testid="stage-remove"><X size={16} aria-hidden /></Button>
      </div>
      <SortableContext items={stage.ids} strategy={verticalListSortingStrategy}>
        <ul ref={dropRef} className={cn("flex min-h-10 flex-col gap-1.5 rounded-lg", stage.ids.length === 0 && "border border-dashed border-border-soft", isOver && "bg-primary-soft/50")} data-testid="stage-articles">
          {stage.ids.map((aid) => <ArticleRow key={aid} id={aid} a={info[aid]} onRemove={() => onRemoveArticle(aid)} />)}
        </ul>
      </SortableContext>
      {adding ? (
        <SearchAdd<{ id: string; title: string }> placeholder="Tìm bài để thêm" path="/knowledge/search?sort=updated_desc" label={(x) => x.title} disabled={full} excluded={used} testid="path-search"
          onPick={(x) => onAdd({ id: x.id, title: x.title, live: true })} onClose={() => setAdding(false)} />
      ) : (
        <Button variant="ghost" className="self-start" disabled={full} onClick={() => setAdding(true)} data-testid="article-add"><Plus size={14} aria-hidden />Thêm bài</Button>
      )}
    </section>
  );
}

function ArticleRow({ id, a, onRemove }: { id: string; a: PathArticle | undefined; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition, ...(isDragging ? { position: "relative", zIndex: 20 } : null) }} {...attributes} {...listeners}
      className={cn("flex cursor-grab touch-none items-center gap-2 rounded-lg border border-border-soft bg-background px-2 py-1.5 text-sm active:cursor-grabbing", isDragging && "opacity-90 shadow-md")} data-testid="path-article">
      <GripVertical size={14} aria-hidden className="shrink-0 text-faint" />
      <span className="min-w-0 flex-1 truncate">{a?.title ?? "Bài đã xoá"}</span>
      {a && !a.live && <Badge tone="warn" data-testid="not-live">Chưa xuất bản</Badge>}
      <Button variant="ghost" className="!px-2" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} onClick={onRemove} aria-label={`Gỡ ${a?.title ?? "bài"}`} data-testid="article-remove"><X size={14} aria-hidden /></Button>
    </li>
  );
}
