import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { formatCurrency, formatDate, idToPath } from "@soe/shared";
import { ArrowLeft, Check } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, ErrorText, Field, Input, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { confirmPayments, matchCandidates, schedulePayments } from "@/lib/datahub/payment-api";
import type { ReviewItem, ReviewKind } from "@/lib/datahub/period-api";
import { cn } from "@/lib/utils";
import { usePaymentTables } from "./payments";

/**
 * Sequential processing of one group of the close-period checklist: list on the left, the open item on the right. Only the kinds that have a direct action here
 * (overdue instalment, received but unconfirmed, receipt not matched); the server decides every number and every refusal, this screen sends what the Manager typed.
 * Keys: X confirm, D postpone (overdue instalments), J skip, arrows move, Esc back.
 */

export const PROCESSABLE: ReviewKind[] = ["overdue_payment", "received_unconfirmed", "unmatched_receipt"];

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const todayIso = () => new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const keyOf = (it: ReviewItem) => `${it.table}-${it.row_id}`;

export function ProcessScreen({ kind, label, items, onClose, onChanged }: { kind: ReviewKind; label: string; items: ReviewItem[]; onClose: () => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const tables = usePaymentTables();
  const [idx, setIdx] = useState(0);
  const [done, setDone] = useState<Set<string>>(new Set());
  // Edits per item (the defaults come from the item itself), so moving between items needs no effect.
  const [ed, setEd] = useState<Record<string, { date?: string; amount?: string; later?: string; pick?: string; short?: "split" | "keep" }>>({});
  const cur: ReviewItem | undefined = items[idx];
  const d = cur?.detail ?? {};
  const e0 = (cur && ed[cur.row_id]) || {};
  const date = e0.date ?? (str(d.received_on) || todayIso());
  const defAmount = kind === "overdue_payment" ? num(d.planned) : num(d.amount);
  const amount = e0.amount ?? (defAmount === null ? "" : String(defAmount));
  const later = e0.later ?? plusDays(7);
  const pick = e0.pick ?? null;
  const short = e0.short ?? "split";
  const setShort = (v: "split" | "keep") => upd({ short: v });
  const upd = (patch: { date?: string; amount?: string; later?: string; pick?: string; short?: "split" | "keep" }) => cur && setEd((m) => ({ ...m, [cur.row_id]: { ...m[cur.row_id], ...patch } }));
  const setDate = (v: string) => upd({ date: v });
  const setAmount = (v: string) => upd({ amount: v });
  const setLater = (v: string) => upd({ later: v });
  const setPick = (v: string) => upd({ pick: v });
  const amountNum = amount.trim() === "" ? null : Number(amount.replace(/[\s.,]/g, ""));
  const cands = useQuery({
    queryKey: ["period-match", cur?.row_id],
    enabled: kind === "unmatched_receipt" && !!cur,
    queryFn: () => matchCandidates({ amount: num(d.amount) ?? undefined, payer_name: str(d.payer) || undefined, received_on: str(d.received_on) || undefined, limit: 5 }),
  });
  // Pre-selected only when exactly one candidate exists; with several the person must choose.
  const chosen = cands.data?.find((c) => c.payment_id === (pick ?? (cands.data.length === 1 ? cands.data[0]!.payment_id : undefined)));
  const receiptAmount = num(d.amount);
  const planned = kind === "unmatched_receipt" ? (chosen?.planned ?? null) : num(d.planned);
  const paidNow = kind === "unmatched_receipt" ? receiptAmount : amountNum;
  const showShort = planned !== null && paidNow !== null && Number.isFinite(paidNow) && paidNow > 0 && paidNow < planned;
  const next = () => {
    const from = idx;
    const after = items.findIndex((it, i) => i > from && !done.has(keyOf(it)));
    const before = items.findIndex((it, i) => !done.has(keyOf(it)) && i !== from);
    setIdx(after >= 0 ? after : before >= 0 ? before : from);
  };
  const finish = (msg: string) => {
    if (!cur) return;
    setDone((s) => new Set(s).add(keyOf(cur)));
    notify.ok(msg);
    void qc.invalidateQueries({ queryKey: ["pay-rows"] });
    onChanged();
    next();
  };
  const confirm = useMutation({
    mutationFn: async () => {
      if (!cur) return null;
      if (kind === "unmatched_receipt") {
        if (!chosen) throw new Error("Chưa có đợt gợi ý để ghép. Mở dòng tiền về và ghép ở tab Ghép tiền về.");
        return confirmPayments({ received_on: str(d.received_on) || date, receipt: { id: cur.row_id }, allocations: [{ payment_id: chosen.payment_id, amount: chosen.planned, amount_received: num(d.amount) ?? undefined, shortfall: short }] });
      }
      if (amountNum === null || !Number.isFinite(amountNum) || amountNum <= 0) throw new Error("Nhập số tiền về (chưa VAT).");
      return confirmPayments({ received_on: date, receipt: { amount: amountNum }, allocations: [{ payment_id: cur.row_id, amount: amountNum, shortfall: short }] });
    },
    onSuccess: () => finish("Đã xác nhận tiền về"),
  });
  const postpone = useMutation({
    mutationFn: async () => {
      if (!cur?.deal_id) throw new Error("Đợt này không gắn deal nên không dời hạn ở đây.");
      const planned = num(d.planned);
      if (planned === null) throw new Error("Thiếu số tiền dự kiến của đợt.");
      return schedulePayments({ deal_id: cur.deal_id, payments: [{ id: cur.row_id, amount: planned, due: later }] });
    },
    onSuccess: () => finish("Đã dời hạn đợt"),
  });
  const busy = confirm.isPending || postpone.isPending;
  const canPostpone = kind === "overdue_payment";
  // Keys work anywhere except while typing in a field; Esc always goes back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onClose(); return; }
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "x" && !busy && cur && !done.has(keyOf(cur)) && !(kind === "unmatched_receipt" && !chosen)) { e.preventDefault(); confirm.mutate(); }
      else if (k === "d" && canPostpone && !busy && cur && !done.has(keyOf(cur))) { e.preventDefault(); postpone.mutate(); }
      else if (k === "j") { e.preventDefault(); next(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const left = useMemo(() => items.filter((it) => !done.has(keyOf(it))).length, [items, done]);
  const rowLink = (it: ReviewItem) => {
    const id = it.table === "deals" ? tables.deals?.id : it.table === "payments" ? tables.dots?.id : it.table === "receipts" ? tables.receipts?.id : tables.ledger?.id;
    return id ? <Link to="/quan-ly-deal/$tableId" params={{ tableId: id }} search={{ row: idToPath(it.row_id) } as never} className="text-sm text-primary underline">Mở dòng</Link> : null;
  };
  const isDone = !!cur && done.has(keyOf(cur));
  const needPick = kind === "unmatched_receipt" && !chosen;
  const canConfirm = !busy && !isDone && !needPick;
  return (
    <section aria-label={`Xử lý: ${label}`} className="flex min-h-0 flex-1 flex-col gap-3" data-testid="period-process">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" className="!min-h-8" data-testid="process-back" onClick={onClose}><ArrowLeft size={15} aria-hidden /> Quay lại danh sách</Button>
        <span className="ml-auto text-[13px] text-muted-foreground" data-testid="process-left">Còn {left} / {items.length}</span>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <ul className="flex max-h-[70vh] flex-col overflow-y-auto rounded-card bg-card shadow-surface" data-testid="process-list">
          <li className="sticky top-0 z-10 border-b border-border-soft bg-card px-4 py-3 text-[13px]"><span className="font-semibold">{label}</span> <span className="text-muted-foreground">{items.length - left}/{items.length} xong</span></li>
          {items.map((it, i) => (
            <li key={keyOf(it)}>
              <button type="button" onClick={() => setIdx(i)} aria-current={i === idx ? "true" : undefined} data-testid="process-item" className={cn("flex w-full items-center gap-2 border-b border-l-2 border-b-border-soft border-l-transparent px-3 py-2.5 text-left text-sm last:border-b-0 hover:bg-muted", i === idx && "border-l-primary bg-primary-soft", done.has(keyOf(it)) && "text-muted-foreground")}>
                {done.has(keyOf(it)) ? <Check size={14} className="shrink-0 text-ok" aria-hidden /> : <span className="size-3.5 shrink-0" aria-hidden />}
                <span className="min-w-0 flex-1 truncate font-medium">{it.deal_name ?? str(it.detail.payer) ?? "Không gắn deal"}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatCurrency(num(it.detail.planned) ?? num(it.detail.amount))}</span>
              </button>
            </li>
          ))}
        </ul>
        {cur && (
          <div className="flex flex-col gap-4 rounded-card bg-card p-5 shadow-surface" data-testid="process-detail">
            <div>
              <div className="text-lg font-semibold [overflow-wrap:anywhere]">{cur.deal_name ?? (str(d.payer) || "Không gắn deal")}</div>
              <div className="mt-1 text-sm text-muted-foreground">
                {kind === "overdue_payment" && `Hạn ${formatDate(str(d.due))} · dự kiến ${formatCurrency(num(d.planned))}`}
                {kind === "received_unconfirmed" && `Về ${formatDate(str(d.received_on))} · ${formatCurrency(num(d.amount))}`}
                {kind === "unmatched_receipt" && `Nhận ${formatDate(str(d.received_on))} · ${formatCurrency(num(d.amount))}${str(d.payer) ? ` · ${str(d.payer)}` : ""}`}
              </div>
              <div className="mt-1">{rowLink(cur)}</div>
            </div>
            {kind === "unmatched_receipt" ? (
              <div className="flex flex-col gap-2" data-testid="process-candidates">
                <div className="text-sm font-medium">Đợt gợi ý</div>
                {cands.isLoading ? <p className="text-sm text-muted-foreground">Đang tìm…</p> : (cands.data?.length ?? 0) === 0 ? <p className="text-sm text-muted-foreground">Không có đợt nào khớp. Ghép tay ở tab Ghép tiền về.</p> : cands.data!.map((c) => (
                  <label key={c.payment_id} className={cn("flex cursor-pointer items-start gap-2 rounded-control border px-3 py-2 text-sm", chosen?.payment_id === c.payment_id ? "border-primary-border bg-primary-soft" : "border-border-soft")}>
                    <input type="radio" name="cand" className="mt-1" checked={chosen?.payment_id === c.payment_id} onChange={() => setPick(c.payment_id)} />
                    <span className="min-w-0"><span className="font-medium">{c.deal_name}</span> · đợt {c.seq ?? "—"} · {formatCurrency(c.planned)}{c.due ? ` · hạn ${formatDate(c.due)}` : ""}{c.reasons.length > 0 && <span className="block text-xs text-muted-foreground">{c.reasons.join(" · ")}</span>}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Ngày tiền về"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="process-date" /></Field>
                <Field label="Số tiền về (chưa VAT)"><Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="process-amount" /></Field>
                {canPostpone && <Field label="Dời hạn đến"><Input type="date" value={later} onChange={(e) => setLater(e.target.value)} data-testid="process-later" /></Field>}
              </div>
            )}
            {showShort && (
              <Field label="Nếu về thiếu"><Select aria-label="Về thiếu" data-testid="process-shortfall" value={short} onChange={(e) => setShort(e.target.value as "split" | "keep")}><option value="split">Tách phần còn thiếu thành đợt mới</option><option value="keep">Giữ đợt, chờ phần còn lại</option></Select></Field>
            )}
            <p className="rounded-control bg-muted px-3 py-2 text-sm" data-testid="process-summary">
              Sắp xác nhận: ngày về <strong>{formatDate(kind === "unmatched_receipt" ? str(d.received_on) : date)}</strong>, số tiền <strong>{formatCurrency(kind === "unmatched_receipt" ? receiptAmount : amountNum)}</strong>
              {kind === "unmatched_receipt" ? <>, ghép vào {chosen ? <strong>{chosen.deal_name} · đợt {chosen.seq ?? "—"}</strong> : <span className="text-bad">chưa chọn đợt</span>}</> : <>, vào đợt {cur.deal_name ?? "không gắn deal"}</>}.
            </p>
            <ErrorText error={confirm.error ?? postpone.error} />
            <div className="flex flex-wrap items-center gap-2">
              <Button data-testid="process-confirm" loading={confirm.isPending} disabled={!canConfirm} disabledReason={needPick ? "Chọn đợt khớp trước" : undefined} onClick={() => confirm.mutate()}>Xác nhận tiền về <kbd className="ml-1 rounded border border-border-soft px-1 text-[11px]">X</kbd></Button>
              {canPostpone && <Button variant="secondary" data-testid="process-postpone" loading={postpone.isPending} disabled={busy || isDone} onClick={() => postpone.mutate()}>Dời hạn <kbd className="ml-1 rounded border border-border-soft px-1 text-[11px]">D</kbd></Button>}
              <Button variant="ghost" data-testid="process-skip" onClick={next}>Bỏ qua <kbd className="ml-1 rounded border border-border-soft px-1 text-[11px]">J</kbd></Button>
              <span className="ml-auto text-xs text-muted-foreground">↑ ↓ chuyển dòng · Esc quay lại</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
