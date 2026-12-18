import { useState } from "react";
import { Button, Modal } from "@/components/ui/form";
import type { Scope, SendUpdates } from "./api";

const SCOPES: { value: Scope; label: string }[] = [
  { value: "this", label: "Sự kiện này" },
  { value: "following", label: "Sự kiện này và các sự kiện sau" },
  { value: "all", label: "Tất cả sự kiện" },
];

/**
 * What the person must still say before a write goes to Google: which events of a series (this one, this and the next ones, all) and, when there are
 * guests, whether they get an email. Opened only when one of the two applies.
 */
export function WriteDialog({ title, action, danger, recurring, onlyFollowing, guests, askText, busy, onConfirm, onClose }: {
  title: string; action: string; danger?: boolean; recurring: boolean;
  /** The rule of the series changed: it cannot be applied to a single event. */
  onlyFollowing?: boolean; guests: boolean; askText: string; busy?: boolean; onConfirm: (scope: Scope, send: SendUpdates) => void; onClose: () => void;
}) {
  const [scope, setScope] = useState<Scope>(onlyFollowing ? "all" : "this");
  return (
    <Modal title={title} open onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col gap-4" data-testid="write-dialog">
        {recurring && (
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="sr-only">Phạm vi</legend>
            {SCOPES.filter((s) => !(onlyFollowing && s.value === "this")).map((s) => (
              <label key={s.value} className="flex min-h-9 items-center gap-2"><input type="radio" name="scope" checked={scope === s.value} onChange={() => setScope(s.value)} data-testid={`scope-${s.value}`} />{s.label}</label>
            ))}
          </fieldset>
        )}
        {guests && <p className="text-sm">{askText}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          {guests ? (
            <>
              <Button variant="secondary" loading={busy} onClick={() => onConfirm(scope, "none")} data-testid="send-none">Không gửi</Button>
              <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={() => onConfirm(scope, "all")} data-testid="send-all">Gửi</Button>
            </>
          ) : (
            <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={() => onConfirm(scope, "none")} data-testid="write-ok">{action}</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
