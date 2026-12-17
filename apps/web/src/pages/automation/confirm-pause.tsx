import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/form";

/**
 * Turning an automation OFF asks first (one box for the list switch and the builder switch); turning it on does not.
 * What the server does on pause: the automation stops starting new runs; a run still queued or waiting (a Delay step) is cancelled when its turn comes ("Automation đang tạm dừng"); a run already going finishes.
 * `apply` does the call; the switch stays as it is until the answer (Huỷ / Esc change nothing).
 */
export function useConfirmedStatus<T>(apply: (to: "active" | "paused", ctx: T) => void, busy: boolean): { request: (name: string, to: "active" | "paused", ctx: T) => void; dialog: ReactNode } {
  const [pending, setPending] = useState<{ name: string; ctx: T } | null>(null);
  const request = (name: string, to: "active" | "paused", ctx: T): void => {
    if (to === "active") apply(to, ctx);
    else setPending({ name, ctx });
  };
  const dialog = pending === null ? null : (
    <ConfirmDialog
      title={`Tắt "${pending.name}"?`}
      message="Sau khi tắt, automation không chạy nữa cho tới khi bật lại. Lượt đang xếp hàng hoặc đang chờ sẽ bị huỷ khi tới lượt; lượt đang chạy vẫn chạy nốt."
      confirmLabel="Tắt automation"
      cancelLabel="Huỷ"
      busy={busy}
      onClose={() => setPending(null)}
      onConfirm={() => { apply("paused", pending.ctx); setPending(null); }}
    />
  );
  return { request, dialog };
}
