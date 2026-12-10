import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, ErrorText, PageTitle } from "@/components/ui/form";
import { Kbd } from "@/components/command-palette";
import { useKeyOverrides, useSaveKeys } from "@/components/command-palette/keys";
import { effectiveKeys, FIXED_KEYS, keyLabel, keyOfEvent, NONE, SHORTCUT_DEFS, validateKey, withKey } from "@/components/command-palette/shortcuts";

/** Cài đặt → Cá nhân → Phím tắt (module 10 mục 9.7): đổi phím của từng lệnh Workhub; trùng phím thì báo và không lưu. Lưu theo người ở máy chủ, không có nút Lưu. */
export function ShortcutsPage() {
  const q = useKeyOverrides();
  const save = useSaveKeys();
  const overrides = q.data ?? {};
  const mine = effectiveKeys(overrides);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const apply = (id: string, key: string | null) => {
    const bad = key ? validateKey(id, key, overrides) : null;
    if (bad) { setProblem({ id, text: bad }); return; }
    setProblem(null);
    setFailed(null);
    save(withKey(overrides, id, key)).catch(setFailed);
  };
  const onKey = (id: string) => (e: React.KeyboardEvent) => {
    if (e.key === "Tab") return;
    e.preventDefault();
    if (e.key === "Escape") { setCapturing(null); setProblem(null); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) { setProblem({ id, text: "Chỉ dùng một phím, không kèm Ctrl, ⌘ hay Alt." }); return; }
    const k = keyOfEvent(e);
    if (!k) return;
    setCapturing(null);
    apply(id, k);
  };
  const defs = SHORTCUT_DEFS.filter((d) => d.live !== false);
  const changed = Object.keys(overrides).length > 0;
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-4" data-testid="shortcuts-page">
      <PageTitle actions={<Button variant="secondary" disabled={!changed} onClick={() => { setProblem(null); save({}).catch(setFailed); }} data-testid="keys-reset"><RotateCcw size={15} aria-hidden /> Về mặc định</Button>}>Phím tắt</PageTitle>
      <ErrorText error={failed} />
      <Card>
        <CardHeader><CardTitle>Workhub</CardTitle></CardHeader>
        <CardContent>
          <ul className="flex flex-col divide-y divide-border-soft">
            {defs.map((d) => {
              const k = mine[d.id];
              const on = capturing === d.id;
              return (
                <li key={d.id} className="flex min-h-12 flex-wrap items-center gap-2 py-2" data-testid="key-row" data-id={d.id}>
                  <span className="min-w-0 flex-1 text-sm">{d.label}</span>
                  <Button variant={on ? "primary" : "secondary"} onClick={() => { setProblem(null); setCapturing(on ? null : d.id); }} onKeyDown={on ? onKey(d.id) : undefined} onBlur={() => on && setCapturing(null)} aria-label={`Phím của ${d.label}`} data-testid="key-btn" className="min-w-24 justify-center">
                    {on ? "Nhấn một phím" : k ? <Kbd>{keyLabel(k)}</Kbd> : <span className="text-muted-foreground">Chưa gán</span>}
                  </Button>
                  <Button variant="ghost" disabled={!k} onClick={() => apply(d.id, NONE)} aria-label={`Bỏ phím của ${d.label}`}>Bỏ phím</Button>
                  <Button variant="ghost" disabled={overrides[d.id] === undefined} onClick={() => apply(d.id, null)} aria-label={`Đặt lại phím của ${d.label}`}>Mặc định</Button>
                  {problem?.id === d.id && <p className="w-full text-sm text-bad" role="alert" data-testid="key-problem">{problem.text}</p>}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Cố định</CardTitle></CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-1">{FIXED_KEYS.map((k) => <li key={k.label} className="flex items-center justify-between gap-3 text-sm"><span>{k.what}</span><Kbd>{k.label}</Kbd></li>)}</ul>
        </CardContent>
      </Card>
    </div>
  );
}
