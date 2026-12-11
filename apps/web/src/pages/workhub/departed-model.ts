export const REASON_LABEL: Record<"locked" | "left_tree", string> = { locked: "đã khoá", left_tree: "đã rời cây" };

/** What the bulk hand-over reports back: how many moved, how many did not and the first reason. */
export function handoverSummary(ok: number, failed: number, to: string, firstError: string): string {
  if (failed === 0) return `Đã giao lại ${ok} việc cho ${to}.`;
  const head = ok > 0 ? `Giao lại được ${ok} việc cho ${to}, ${failed} việc không giao được` : `Không giao lại được ${failed} việc`;
  return firstError ? `${head}: ${firstError}` : `${head}.`;
}
