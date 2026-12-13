import { Pause, Play, Square, Timer, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { clockText, SESSION_LABEL, workLeft } from "./focus-model";
import { saveBreak, useFocusActions, useFocusView, usePomodoro } from "./use-focus";

/** The round clock of the Focus page: a soft track, the part that is left drawn in primary from the top, the time and a caption in the middle. */
export function FocusRing({ frac, time, caption, muted, done }: { frac: number; time: string; caption: string; muted?: boolean; done?: boolean }) {
  const r = 117, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac));
  return (
    <div className="relative mx-auto size-[250px]">
      <svg viewBox="0 0 250 250" className="size-full -rotate-90" aria-hidden>
        <circle cx="125" cy="125" r={r} fill="none" strokeWidth="10" className="stroke-primary-soft" />
        <circle cx="125" cy="125" r={r} fill="none" strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - f)} className={done ? "stroke-ok-dot" : "stroke-primary"} />
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center">
        <div className={cn("text-5xl font-bold tabular-nums tracking-tight", muted && "text-muted-foreground", done && "text-ok")} data-testid="focus-time" role="timer" aria-label="Thời gian Focus">{time}</div>
        <div className="mt-1 text-xs text-muted-foreground">{caption}</div>
      </div>
    </div>
  );
}

/**
 * The clock of Focus, the same in the page, the small bar at the corner and the floating window (design 9.6): the time, pause or resume, done.
 * Pomodoro counts the work phase down; a stopwatch counts up. After a Pomodoro the break is counted here (the server keeps only work).
 */
export function FocusPanel({ variant }: { variant: "page" | "dock" | "float" }) {
  const v = useFocusView();
  const a = useFocusActions();
  const { pomodoro } = usePomodoro();
  const [sure, setSure] = useState(false);
  const big = variant !== "dock";
  const { session, brk, brkLeft } = v;

  if (session) {
    const left = workLeft(session, v.live);
    const shown = left ?? v.live;
    const paused = session.state === "paused";
    return (
      <div className={cn("flex min-w-0 items-center gap-3", big && "flex-col items-stretch gap-2")} data-testid="focus-clock" data-state={session.state}>
        {variant === "page" ? (
          <>
            <FocusRing frac={left !== null && session.work_min ? left / (session.work_min * 60) : (v.live % 3600) / 3600} time={clockText(shown)} muted={paused} caption={session.kind === "pomodoro" ? `Pomodoro ${session.work_min} / ${session.break_min}` : "Bấm giờ xuôi"} />
            <div className="truncate text-center text-xs text-muted-foreground" data-testid="focus-task">{paused ? "Tạm dừng · " : ""}{session.task_name ?? "Không gắn việc"}</div>
          </>
        ) : (
        <div className={cn("min-w-0", big && "text-center")}>
          <div className={cn("font-semibold tabular-nums tracking-tight", big ? "text-5xl" : "text-xl", paused && "text-muted-foreground")} data-testid="focus-time" role="timer" aria-label="Thời gian Focus">{clockText(shown)}</div>
          <div className="truncate text-xs text-muted-foreground" data-testid="focus-task">{paused ? "Tạm dừng · " : ""}{SESSION_LABEL[session.kind]} · {session.task_name ?? "Không gắn việc"}</div>
        </div>
        )}
        <div className={cn("flex shrink-0 items-center gap-1", big && "justify-center")}>
          {paused
            ? <Button variant={variant === "page" ? "primary" : "secondary"} className="!px-3" aria-label="Tiếp tục" data-testid="focus-resume" onClick={() => void a.resume()}><Play size={15} aria-hidden /> {big && "Tiếp tục"}</Button>
            : <Button variant={variant === "page" ? "primary" : "secondary"} className="!px-3" aria-label="Tạm dừng" data-testid="focus-pause" onClick={() => void a.pause()}><Pause size={15} aria-hidden /> {big && "Tạm dừng"}</Button>}
          <Button variant={variant === "page" ? "secondary" : "primary"} className="!px-3" aria-label={variant === "page" ? "Xong phiên" : "Xong"} data-testid="focus-end" onClick={() => void a.end()}><Square size={14} aria-hidden /> {big && (variant === "page" ? "Xong phiên" : "Xong")}</Button>
          {variant === "page" && (sure
            ? <><Button variant="ghost" className="text-bad" data-testid="focus-cancel-ok" onClick={() => { setSure(false); void a.cancel(session.id); }}>Xoá phiên này</Button><Button variant="ghost" onClick={() => setSure(false)}>Giữ lại</Button></>
            : <Button variant="ghost" aria-label="Huỷ phiên" data-testid="focus-cancel" onClick={() => setSure(true)}><X size={15} aria-hidden /> Huỷ</Button>)}
        </div>
      </div>
    );
  }

  if (brk && brkLeft !== null) {
    const over = brkLeft <= 0;
    return (
      <div className={cn("flex min-w-0 items-center gap-3", big && "flex-col items-stretch gap-2")} data-testid="focus-break" data-over={over}>
        <div className={cn("min-w-0", big && "text-center")}>
          <div className={cn("font-semibold tabular-nums tracking-tight", big ? "text-5xl" : "text-xl", over && "text-ok")} role="timer" aria-label="Thời gian nghỉ" data-testid="focus-time">{over ? "Hết nghỉ" : clockText(brkLeft)}</div>
          <div className="truncate text-xs text-muted-foreground">{over ? "Làm tiếp nhé" : "Đang nghỉ"}{brk.task_name ? ` · ${brk.task_name}` : ""}</div>
        </div>
        <div className={cn("flex shrink-0 items-center gap-1", big && "justify-center")}>
          <Button className="!px-3" data-testid="focus-next" onClick={() => { void a.start({ kind: "pomodoro", task_id: brk.task_id }); }}><Play size={14} aria-hidden /> Làm tiếp</Button>
          <Button variant="ghost" className="!px-3" aria-label="Bỏ qua nghỉ" data-testid="focus-skip-break" onClick={() => saveBreak(null)}>{over ? "Thôi" : "Bỏ nghỉ"}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-stretch gap-2" data-testid="focus-idle">
      <div className="text-center text-sm text-muted-foreground">Chưa có phiên Focus nào đang chạy.</div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button data-testid="focus-start-pomodoro" onClick={() => void a.start({ kind: "pomodoro" })}><Timer size={15} aria-hidden /> Pomodoro {pomodoro.work_min}/{pomodoro.break_min}</Button>
        <Button variant="secondary" data-testid="focus-start-stopwatch" onClick={() => void a.start({ kind: "stopwatch" })}>Bấm giờ xuôi</Button>
      </div>
    </div>
  );
}
