// A block of results on the form sheet of the editor: what it will show (source, kind, fields), drawn but without data.
import { useContext } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { type Block, type ResultBlock } from "./model";
import { SourceDefsContext } from "./result-block";

const KIND = { table: "Bảng", cards: "Thẻ", list: "Danh sách" } as const;

export function ResultFace({ b }: { b: Block }) {
  const r = b as ResultBlock;
  const defs = useContext(SourceDefsContext);
  const source = defs.find((s) => s.id === r.source_id);
  const label = (key: string) => r.fields?.find((f) => f.key === key)?.label || source?.fields.find((f) => f.key === key)?.label || key;
  const fields = r.fields ?? [];
  const kind = r.mode === "single" ? "Một kết quả" : KIND[r.display ?? "list"];
  return (
    <div className="flex flex-col gap-2" data-testid="result-face">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="font-medium text-muted-foreground">Khối kết quả</span>
        <Badge tone={source ? "ai" : "bad"} data-testid="block-title">{source?.name ?? "Nguồn đã xoá"}</Badge>
        <span className="text-muted-foreground">{kind}</span>
        {r.select && <span className="text-muted-foreground">· cho chọn</span>}
      </div>
      <div className={cn("flex flex-wrap gap-1.5 rounded-lg border border-dashed border-border bg-card p-2.5")}>
        {fields.length === 0 ? <span className="text-sm text-faint">Chưa có trường. Kéo trường từ tab Nguồn vào đây.</span> : fields.map((f) => <span key={f.key} className="inline-flex max-w-full items-center rounded-md bg-muted px-2 py-1 text-xs font-medium [overflow-wrap:anywhere]" data-testid="result-face-field">{label(f.key)}</span>)}
      </div>
    </div>
  );
}
