import { useQuery } from "@tanstack/react-query";
import { formatDateTime } from "@soe/shared";
import { History } from "lucide-react";
import { useState } from "react";
import { lineDiff } from "@/components/rich-editor/anchors";
import { Button, Modal } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { ApiError, api, qs } from "@/lib/api";
import { cn } from "@/lib/utils";
import { RichView } from "@/pages/library/common";
import { post, useAct } from "./api";

interface VersionHead { id: string; version: number; saved_by_name: string | null; saved_at: string; restored_from: string | null }
interface VersionFull extends VersionHead { content: unknown; text: string }

export interface VersionTarget { objectType: "task" | "list"; objectId: string; region: "description" | "result" | "note" }

function VersionDialog({ target, editable, currentText, getVersion, onRestored, onClose }: { target: VersionTarget; editable: boolean; currentText: () => string; getVersion: () => number; onRestored: () => void; onClose: () => void }) {
  const act = useAct();
  const list = useQuery({ queryKey: ["ws", "content-versions", target.objectType, target.objectId, target.region], queryFn: () => api<{ items: VersionHead[] }>("GET", `/workspace/content-versions${qs({ object_type: target.objectType, object_id: target.objectId, region: target.region })}`) });
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "diff">("view");
  const items = list.data?.items ?? [];
  const id = picked ?? items[0]?.id ?? null;
  const one = useQuery({ queryKey: ["ws", "content-version", id], enabled: !!id, queryFn: () => api<VersionFull>("GET", `/workspace/content-versions/${id}`) });
  const restore = async () => {
    if (!id) return;
    const r = await act(() => post(`/workspace/content-versions/${id}/restore`, { version: getVersion() }), (e) => {
      if (e instanceof ApiError && e.code === "conflict") { notify.error("Nội dung vừa được người khác sửa. Đóng rồi mở lại lịch sử để thấy bản mới."); return true; }
      return false;
    });
    if (r) { notify.ok("Đã khôi phục."); onRestored(); }
  };
  return (
    <Modal title="Lịch sử phiên bản" open onClose={onClose} wide>
      <div className="grid gap-3 md:grid-cols-[14rem_minmax(0,1fr)]" data-testid="version-history">
        <ul className="max-h-[50vh] overflow-y-auto rounded-[10px] border border-border-soft" aria-label="Các phiên bản">
          {list.isLoading && <li className="p-3 text-sm text-muted-foreground">Đang tải…</li>}
          {!list.isLoading && items.length === 0 && <li className="p-3 text-sm text-muted-foreground">Chưa có phiên bản nào.</li>}
          {items.map((v, i) => (
            <li key={v.id}>
              <button type="button" onClick={() => setPicked(v.id)} aria-current={v.id === id} data-testid="version-item" className={cn("flex min-h-11 w-full flex-col items-start justify-center border-b border-border-soft px-3 py-1.5 text-left text-sm last:border-b-0 hover:bg-primary-soft", v.id === id && "bg-primary-soft")}>
                <span className="font-medium">{v.saved_by_name ?? "Một người"}{i === 0 ? " · hiện tại" : ""}{v.restored_from ? " · khôi phục" : ""}</span>
                <span className="text-xs text-muted-foreground">{formatDateTime(v.saved_at)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1" role="group" aria-label="Cách xem">
              <Button variant={mode === "view" ? "secondary" : "ghost"} aria-pressed={mode === "view"} onClick={() => setMode("view")}>Bản này</Button>
              <Button variant={mode === "diff" ? "secondary" : "ghost"} aria-pressed={mode === "diff"} onClick={() => setMode("diff")}>So với hiện tại</Button>
            </div>
            {editable && id && id !== items[0]?.id && <Button onClick={() => void restore()} data-testid="version-restore">Khôi phục bản này</Button>}
          </div>
          <div className="max-h-[50vh] min-h-24 overflow-y-auto rounded-[10px] border border-border bg-muted/30 p-3" data-testid="version-preview">
            {one.isLoading && <p className="text-sm text-muted-foreground">Đang tải…</p>}
            {one.data && mode === "view" && <RichView doc={(one.data.content as never) ?? null} />}
            {one.data && mode === "diff" && (
              <pre className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                {lineDiff(one.data.text, currentText()).map((l, i) => <div key={i} className={cn(l.kind === "add" && "bg-ok-bg text-ok", l.kind === "del" && "bg-bad-bg text-bad line-through")}>{l.kind === "add" ? "+ " : l.kind === "del" ? "- " : "  "}{l.text || " "}</div>)}
              </pre>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** "Lịch sử phiên bản" of a content (design 3.8): who saved when, the old text read only, a comparison with now, and restore (a restore is a new version). */
export function VersionHistoryButton({ target, editable, flush, currentText, getVersion, onRestored }: { target: VersionTarget; editable: boolean; flush: () => Promise<unknown>; currentText: () => string; getVersion: () => number; onRestored: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" className="!min-h-8 !px-2 text-muted-foreground" aria-label="Lịch sử phiên bản" title="Lịch sử phiên bản" data-testid={`versions-${target.region}`} onClick={() => void flush().then(() => setOpen(true))}><History size={15} aria-hidden /></Button>
      {open && <VersionDialog target={target} editable={editable} currentText={currentText} getVersion={getVersion} onRestored={() => { setOpen(false); onRestored(); }} onClose={() => setOpen(false)} />}
    </>
  );
}
