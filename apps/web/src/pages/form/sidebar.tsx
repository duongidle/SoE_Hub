// The right panel of the Design step (V1.2-F, mockup form-sidebar): underlined tabs "Câu hỏi | Mục lục n | Giao diện", then the
// properties of the chosen block, the outline, or the look of the form. With no block chosen it says how to start and lists what is
// left to do on the form (questions not linked to a column, questions without a title); a click jumps to the question.
import { MousePointerClick } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SlideTabs } from "@/components/ui/slide-tabs";
import { cn } from "@/lib/utils";
import { AppearancePanel } from "./appearance";
import { type FormConfig, type FormDetail, flat, type Question } from "./model";
import { questionTitle } from "./names";
import { Hint } from "./panel-parts";
import { PropsPanel } from "./props";
import { Dot, FormToc, unlinkedIds } from "./toc";
import { SourcesPanel } from "./sources-panel";
import { useFieldTypes } from "./source-api";

export type SideTab = "props" | "toc" | "look" | "sources";

/** What the "Nguồn" tab needs from the editor. */
export interface SourcesActions { owner: boolean; issues: Set<string>; onAdd: () => void; onEdit: (id: string) => void; onRemove: (id: string) => void; onAddField: (sid: string, key: string) => void }

/** What is left to do: one line per question and problem, in the order of the form. */
function TodoList({ cfg, unlinked, onJump }: { cfg: FormConfig; unlinked: Set<string>; onJump: (id: string) => void }) {
  const qs = flat(cfg.blocks).map((f) => f.block).filter((b): b is Question => b.type === "question");
  const items = qs.flatMap((q) => [
    ...(unlinked.has(q.id) ? [{ q, kind: "Chưa nối cột" }] : []),
    ...(!q.label.trim() ? [{ q, kind: "Chưa có tiêu đề" }] : []),
  ]);
  if (items.length === 0) return null;
  return (
    <div className="mx-5 my-2 rounded-xl border border-border-soft" data-testid="form-todo">
      <h3 className="m-0 px-3 pb-1 pt-2.5 text-xs font-semibold">Còn {items.length} việc trên form</h3>
      {items.map(({ q, kind }) => (
        <button key={`${q.id}:${kind}`} type="button" onClick={() => onJump(q.id)} data-testid="todo-item" className="flex min-h-11 w-full cursor-pointer items-center gap-2 border-t border-border-soft px-3 py-2 text-left text-sm hover:bg-muted sm:min-h-9">
          <Dot />
          <span className="min-w-0 flex-1 truncate">{questionTitle(q)}</span>
          <Badge tone="warn" className="shrink-0 text-xs">{kind}</Badge>
        </button>
      ))}
    </div>
  );
}

function NothingChosen(p: { cfg: FormConfig; unlinked: Set<string>; onJump: (id: string) => void }) {
  return (
    <div data-testid="props-empty">
      <div className="px-6 pb-4 pt-10 text-center">
        <span className="mx-auto mb-3 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground"><MousePointerClick size={20} aria-hidden /></span>
        <p className="m-0 text-sm font-semibold">Chưa chọn câu nào</p>
        <p className="m-0 mt-1 text-sm text-muted-foreground">Bấm một câu trên form để sửa tiêu đề, lựa chọn và logic của câu đó.</p>
      </div>
      <TodoList {...p} />
      <Hint className="px-6 py-3 text-center">Xem cả form ở tab Mục lục, đổi màu và ảnh bìa ở tab Giao diện.</Hint>
    </div>
  );
}

export function FormSidebar({ d, cfg, change, side, setSide, selected, count, onJump, flush, reload, sources, className }: {
  d: FormDetail; cfg: FormConfig; change: (c: FormConfig) => void; side: SideTab; setSide: (t: SideTab) => void; selected: string | null;
  count: number; onJump: (id: string) => void; flush: () => Promise<void>; reload: () => Promise<void>; sources: SourcesActions; className?: string;
}) {
  const types = useFieldTypes(cfg);
  const chosen = flat(cfg.blocks).find((f) => f.block.id === selected)?.block ?? null;
  const unlinked = unlinkedIds(cfg, d.table_id, d.disabled_question_ids ?? []);
  return (
    <aside className={cn("flex w-full shrink-0 flex-col border-t border-border bg-card lg:min-h-0 lg:w-[320px] lg:border-l lg:border-t-0 xl:w-[360px]", className)} aria-label="Tuỳ chỉnh" data-testid="props-panel">
      <div className="h-11 shrink-0 border-b border-border-soft px-5">
        <SlideTabs label="Bảng bên phải" value={side} onChange={setSide}
          items={[
            { value: "props", label: "Câu hỏi", testid: "side-props" },
            { value: "toc", label: "Mục lục", count, testid: "side-toc" },
            { value: "look", label: "Giao diện", testid: "side-look" },
            { value: "sources", label: "Nguồn", count: (cfg.sources ?? []).length || undefined, testid: "side-sources" },
          ]} />
      </div>
      <div className="min-h-0 flex-1 lg:overflow-y-auto">
        {side === "sources" ? <SourcesPanel cfg={cfg} types={types} {...sources} />
          : side === "look" ? <AppearancePanel cfg={cfg} change={change} />
          : side === "toc" ? <FormToc cfg={cfg} count={count} selected={selected} unlinked={unlinked} onJump={onJump} />
          : chosen ? <PropsPanel key={chosen.id} cfg={cfg} block={chosen} change={change} formId={d.id} tableId={d.table_id} flush={flush} reload={reload} />
          : <NothingChosen cfg={cfg} unlinked={unlinked} onJump={onJump} />}
      </div>
    </aside>
  );
}
