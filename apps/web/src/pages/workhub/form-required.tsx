import { ArrowUpRight } from "lucide-react";
import { useEffect } from "react";
import { Button, Modal } from "@/components/ui/form";
import { ApiError } from "@/lib/api";

export interface FormNeeded { code: string; name: string }

/** The answer "this task is done by handing in its form" (`conflict` with `details.reason = form_required`, design 5.2): which form to open, or null for any other error. */
export function formNeededOf(e: unknown): FormNeeded | null {
  if (!(e instanceof ApiError) || e.code !== "conflict" || e.details?.reason !== "form_required") return null;
  const code = typeof e.details.form_code === "string" ? e.details.form_code : "";
  return code ? { code, name: typeof e.details.form_name === "string" ? e.details.form_name : "form" } : null;
}

/**
 * A task with a form is not ticked by hand: the person opens the form (Module 7) and hands it in, and the server then finishes the task. The form opens in a new tab;
 * when the person comes back to this one, `onReturn` refreshes the screen so the task shows Xong.
 */
export function FormRequiredDialog({ form, taskName, onClose, onReturn }: { form: FormNeeded; taskName?: string; onClose: () => void; onReturn: () => void }) {
  useEffect(() => {
    window.addEventListener("focus", onReturn);
    return () => window.removeEventListener("focus", onReturn);
  }, [onReturn]);
  return (
    <Modal title="Nộp phiếu để xong việc" open onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="form-required">
        <p className="text-sm [overflow-wrap:anywhere]">{taskName ? `«${taskName}» ` : "Việc này "}có form «{form.name}». Mở form và nộp phiếu thì việc tự chuyển sang Xong.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Đóng</Button>
          <a href={`/f/${form.code}`} target="_blank" rel="noreferrer" data-testid="form-required-open" className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 sm:min-h-9">Mở form<ArrowUpRight size={14} aria-hidden /></a>
        </div>
      </div>
    </Modal>
  );
}
