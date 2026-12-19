// The box that says what a public form shows to anyone who opens it (design module7 7S, "An toàn"): every source with its table, columns and conditions.
// The owner confirms; a co-organiser sees that the owner has to.
import { TriangleAlert } from "lucide-react";
import { Button, Modal } from "@/components/ui/form";
import { ApiError } from "@/lib/api";
import { valueText } from "./result-block";
import { OP_LABEL } from "./source-model";

export interface ExposureItem {
  source_id: string; name: string; kind: "datahub" | "internal" | "external"; table: string | null; columns: string[]; sent_questions?: string[];
  conditions: { column: string; op: string; value?: unknown }[]; params: { column: string; op: string; required: boolean }[]; unfiltered: boolean;
}
export interface ExposureDetails { hash: string; owner_only: boolean; exposure: { scope: "draft" | "published"; items: ExposureItem[] }[] }

/** The details of an "exposure_confirm" answer, or null for any other error. */
export function exposureOf(e: unknown): ExposureDetails | null {
  if (!(e instanceof ApiError) || e.details?.reason !== "exposure_confirm") return null;
  return { hash: String(e.details.hash ?? ""), owner_only: e.details.owner_only === true, exposure: (e.details.exposure as ExposureDetails["exposure"]) ?? [] };
}
const valueOf = (v: unknown) => (Array.isArray(v) ? v.map(String).join(", ") : typeof v === "boolean" || typeof v === "number" ? valueText(typeof v === "boolean" ? "checkbox" : "number", v) : String(v ?? ""));
/** A fixed condition as a phrase: "Trạng thái là Đã triển khai". */
const OP_PHRASE: Record<string, string> = { eq: "là", neq: "không phải", gt: "lớn hơn", gte: "từ", lt: "nhỏ hơn", lte: "đến", in: "là một trong", nin: "không nằm trong", contains: "chứa", starts_with: "bắt đầu bằng", between: "trong khoảng", is_empty: "để trống", is_not_empty: "đã điền" };
const condText = (c: ExposureItem["conditions"][number]) => c.column + " " + (OP_PHRASE[c.op] ?? OP_LABEL[c.op] ?? c.op) + (c.op === "is_empty" || c.op === "is_not_empty" ? "" : " " + valueOf(c.value));

export function ExposureDialog({ details, action, busy, onConfirm, onClose }: { details: ExposureDetails; action: string; busy?: boolean; onConfirm: (hash: string) => void; onClose: () => void }) {
  // the draft and the running version often show the same sources: one list, each item once
  const seen = new Set<string>();
  const items = details.exposure.flatMap((g) => g.items).filter((i) => { const k = JSON.stringify(i); if (seen.has(k)) return false; seen.add(k); return true; });
  return (
    <Modal title="Người mở form sẽ xem được" open onClose={onClose} maxWidth="max-w-xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{details.owner_only ? "Đóng" : "Huỷ"}</Button>
          {!details.owner_only && <Button onClick={() => onConfirm(details.hash)} loading={busy} data-testid="exposure-confirm">{action}</Button>}
        </div>
      }>
      <div className="flex flex-col gap-3" data-testid="exposure-dialog">
        {details.owner_only && <p className="m-0 rounded-xl bg-warn-bg px-3 py-2 text-sm font-medium text-warn" data-testid="exposure-wait">Chờ chủ form xác nhận.</p>}
        {items.map((i) => (
          <section key={i.source_id + i.name} className="flex flex-col gap-1.5 rounded-xl border border-border-soft p-3 text-sm" data-testid="exposure-item">
            <h3 className="m-0 text-sm font-semibold">{i.name}{i.table ? " · " + (i.kind === "datahub" ? "bảng " : i.kind === "external" ? "tên miền " : "") + i.table : ""}</h3>
            <p className="m-0"><span className="font-medium">{i.kind === "external" ? "Trường hiện ra:" : "Cột hiện ra:"}</span> <span className="[overflow-wrap:anywhere]">{i.columns.join(", ") || "—"}</span></p>
            {i.conditions.length > 0 && <p className="m-0" data-testid="exposure-fixed"><span className="font-medium">Bộ lọc cố định:</span> chỉ các dòng có {i.conditions.map(condText).join(" và ")}</p>}
            {i.params.length > 0 && <p className="m-0" data-testid="exposure-params"><span className="font-medium">Lọc theo câu trả lời:</span> người điền lọc được theo {[...new Set(i.params.map((p) => p.column))].join(", ")}</p>}
            {i.kind === "external" && (i.sent_questions?.length ?? 0) > 0 && <p className="m-0 [overflow-wrap:anywhere]" data-testid="exposure-sent">Câu trả lời gửi tới {i.table}: {i.sent_questions!.join(", ")}</p>}
            {i.unfiltered && <p className="m-0 flex items-start gap-2 rounded-lg bg-bad-bg px-2.5 py-2 font-semibold text-bad" data-testid="exposure-unfiltered"><TriangleAlert size={16} className="mt-px shrink-0" aria-hidden />Người mở form xem được mọi dòng của bảng.</p>}
          </section>
        ))}
        {items.length === 0 && <p className="m-0 text-sm text-muted-foreground">Không có dữ liệu nào bị lộ.</p>}
      </div>
    </Modal>
  );
}
