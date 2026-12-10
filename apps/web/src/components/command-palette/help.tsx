import { Link } from "@tanstack/react-router";
import { Modal } from "@/components/ui/form";
import { useKeyOverrides } from "./keys";
import { closeHelp, usePaletteState } from "./registry";
import { effectiveKeys, FIXED_KEYS, keyLabel, SHORTCUT_DEFS } from "./shortcuts";

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex min-w-6 justify-center rounded border border-border bg-muted px-1.5 font-mono text-xs text-muted-foreground">{children}</kbd>;
}

/** Bảng phím tắt, mở bằng `?`: phím cố định của cả app và phím của Workhub (đúng phím người dùng đang dùng). */
export function ShortcutHelp() {
  const st = usePaletteState();
  const keys = useKeyOverrides(st.help);
  if (!st.help) return null;
  const mine = effectiveKeys(keys.data);
  const defs = SHORTCUT_DEFS.filter((d) => d.live !== false);
  return (
    <Modal title="Phím tắt" open onClose={closeHelp}>
      <div className="flex flex-col gap-4" data-testid="shortcut-help">
        <section aria-label="Cả app" className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cả app</h3>
          {FIXED_KEYS.map((k) => <div key={k.label} className="flex items-center justify-between gap-3 text-sm"><span>{k.what}</span><Kbd>{k.label}</Kbd></div>)}
        </section>
        <section aria-label="Workhub" className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Workhub</h3>
          {defs.map((d) => <div key={d.id} className="flex items-center justify-between gap-3 text-sm" data-testid="help-row"><span>{d.label}</span>{mine[d.id] ? <Kbd>{keyLabel(mine[d.id]!)}</Kbd> : <span className="text-xs text-faint">Chưa gán</span>}</div>)}
        </section>
        <Link to="/tai-khoan/phim-tat" onClick={closeHelp} className="self-start text-sm text-primary underline-offset-4 hover:underline" data-testid="help-change">Đổi phím tắt</Link>
      </div>
    </Modal>
  );
}
