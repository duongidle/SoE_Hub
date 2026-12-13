import { Link } from "@tanstack/react-router";
import { Button, Modal } from "@/components/ui/form";
import { useKeyOverrides } from "./keys";
import { closeHelp, usePaletteState } from "./registry";
import { effectiveKeys, FIXED_KEYS, keyLabel, SHORTCUT_DEFS } from "./shortcuts";

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex min-w-6 justify-center rounded-md bg-muted px-1.5 font-sans text-[11px] font-medium text-muted-foreground">{children}</kbd>;
}

/** Bảng phím tắt, mở bằng `?`: phím cố định của cả app và phím của Workhub (đúng phím người dùng đang dùng). */
export function ShortcutHelp() {
  const st = usePaletteState();
  const keys = useKeyOverrides(st.help);
  if (!st.help) return null;
  const mine = effectiveKeys(keys.data);
  const defs = SHORTCUT_DEFS.filter((d) => d.live !== false);
  return (
    <Modal title="Phím tắt" open onClose={closeHelp} wide
      headerNode={<><span className="block text-[15px] font-semibold leading-snug">Phím tắt</span><span className="mt-0.5 block text-xs font-normal text-muted-foreground">Đổi phím ở Cài đặt › Phím tắt</span></>}
      footer={<div className="-mx-6 -my-3.5 flex items-center justify-between bg-sidebar px-6 py-3.5"><Link to="/tai-khoan/phim-tat" onClick={closeHelp} className="text-sm text-primary underline-offset-4 hover:underline" data-testid="help-change">Đổi phím tắt</Link><Button variant="ghost" onClick={closeHelp}>Đóng</Button></div>}>
      <div className="flex flex-col gap-4" data-testid="shortcut-help">
        <div className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
          <section aria-label="Cả app" className="flex flex-col">
            <h3 className="pb-1 text-[13px] font-semibold text-foreground">Cả app</h3>
            {FIXED_KEYS.map((k) => <div key={k.label} className="flex min-h-10 items-center justify-between gap-3 border-b border-border-soft text-sm last:border-b-0"><span>{k.what}</span><Kbd>{k.label}</Kbd></div>)}
          </section>
          <section aria-label="Workhub" className="flex flex-col">
            <h3 className="pb-1 text-[13px] font-semibold text-foreground">Workhub</h3>
            {defs.map((d) => <div key={d.id} className="flex min-h-10 items-center justify-between gap-3 border-b border-border-soft text-sm last:border-b-0" data-testid="help-row"><span>{d.label}</span>{mine[d.id] ? <Kbd>{keyLabel(mine[d.id]!)}</Kbd> : <span className="text-xs text-faint">Chưa gán</span>}</div>)}
          </section>
        </div>
      </div>
    </Modal>
  );
}
