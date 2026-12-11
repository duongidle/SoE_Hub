import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Maximize2, Timer } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { canFloat, closeFloat, FloatingWindow, isFloating, openFloat, useFloats } from "./floating";
import { breakAfter, workOver } from "./focus/focus-model";
import { FocusPanel } from "./focus/focus-panel";
import { saveBreak, useFocusActions, useFocusView } from "./focus/use-focus";
import { StickyFloat } from "./sticky/sticky-float";

/** Ends a Pomodoro whose work phase is over (the break starts here), and asks before the page is closed while a session runs. Mounted once, in the Shell. */
function FocusAuto() {
  const v = useFocusView();
  const a = useFocusActions();
  const sent = useRef<string | null>(null);
  const s = v.session;
  useEffect(() => {
    if (!s || s.state !== "running" || !workOver(s, v.live) || sent.current === s.id) return;
    sent.current = s.id;
    void a.end().then((r) => {
      if (!r) { sent.current = null; return; }
      const b = breakAfter(s, Date.now());
      if (b) { saveBreak(b); notify.ok(`Hết ${s.work_min} phút làm. Nghỉ ${s.break_min} phút.`); } else notify.ok("Hết pha làm.");
    });
  });
  const open = !!s;
  useEffect(() => {
    if (!open) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [open]);
  return null;
}

/** The small clock at the corner while a session or a break runs and the clock is not already in sight. */
function FocusDock() {
  const v = useFocusView();
  const floats = useFloats();
  const nav = useNavigate();
  const loc = useRouterState({ select: (s) => s.location });
  const onScreen = loc.pathname.startsWith("/workhub") && (loc.search as Record<string, unknown>).v === "focus";
  if ((!v.session && !v.brk) || onScreen || isFloating(floats, "focus")) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex max-w-[calc(100vw-2rem)] max-sm:bottom-24 items-center gap-2 rounded-card border border-border bg-card px-3 py-2 shadow-xl" data-testid="focus-dock">
      <Timer size={16} className="shrink-0 text-primary" aria-hidden />
      <FocusPanel variant="dock" />
      <Button variant="ghost" className="!px-2" aria-label="Mở màn Focus" title="Mở màn Focus" data-testid="focus-dock-open" onClick={() => void nav({ href: "/workhub?v=focus" })}><Maximize2 size={14} aria-hidden /></Button>
      {canFloat() && <Button variant="ghost" className="!px-2" aria-label="Tách thành cửa sổ nổi" title="Tách thành cửa sổ nổi" data-testid="focus-dock-float" onClick={() => openFloat({ key: "focus", kind: "focus" })}>Nổi</Button>}
    </div>
  );
}

function Floats() {
  const floats = useFloats();
  return (
    <>
      {floats.map((f) => f.kind === "focus"
        ? <FloatingWindow key={f.key} id="focus" title="Focus" pre={f.pre} geo={{ x: 24, y: 96, w: 300, h: 210 }} onClose={() => closeFloat(f.key)}><FocusPanel variant="float" /></FloatingWindow>
        : <StickyFloat key={f.key} id={f.stickyId!} pre={f.pre} onClose={() => closeFloat(f.key)} />)}
    </>
  );
}

/** What Focus and the Sticky notes need to live outside one screen: the clock that ends a Pomodoro, the corner bar and the floating windows. */
export function WorkToolsHost() {
  return <><FocusAuto /><FocusDock /><Floats /></>;
}
