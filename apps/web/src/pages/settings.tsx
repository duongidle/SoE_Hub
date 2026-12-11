import { Link, Navigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { notify } from "@/components/ui/toast";
import { googleReturn } from "@/lib/google";
import { cn } from "@/lib/utils";
import { type Me } from "@/lib/session";
import { useMe } from "@/lib/session";
import { canAny, SETTINGS_LINKS, settingsLinkFor } from "./shell";

const WIDE = "(min-width: 768px)";
const subscribe = (cb: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useWide = () => useSyncExternalStore(subscribe, () => window.matchMedia(WIDE).matches, () => true);

const visibleLinks = (me: Me) => SETTINGS_LINKS.filter((l) => !l.permission || canAny(me, l.permission));

/**
 * Two columns for every settings page (12A-2): groups on the left, the page on the right. The pages keep their own routes and
 * render inside this layout. On a phone the left column is the list at /cai-dat; a page opens alone with a back link.
 */
export function SettingsLayout({ me, path, children }: { me: Me; path: string; children: ReactNode }) {
  const links = visibleLinks(me);
  const current = settingsLinkFor(path)?.to ?? null;
  const groups = [
    { name: "Cá nhân", links: links.filter((l) => l.permission === null) },
    { name: "Quản trị", links: links.filter((l) => l.permission !== null) },
  ].filter((g) => g.links.length > 0);
  const atList = path === "/cai-dat";
  return (
    <div className="flex flex-col gap-4 md:min-h-0 md:flex-1 md:flex-row md:gap-0">
      <nav aria-label="Menu cài đặt" className={cn("shrink-0 md:block md:w-[232px] md:overflow-y-auto md:border-r md:border-border-soft md:bg-card md:p-3.5", atList ? "block" : "hidden")}>
        <h1 className="mb-3 text-xl font-semibold tracking-tight md:sr-only">Cài đặt</h1>
        <div className="flex flex-col gap-5">
          {groups.map((g) => (
            <div key={g.name} role="group" aria-label={g.name} className="flex flex-col gap-1">
              <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.name}</div>
              {g.links.map((l) => {
                const active = l.to === current;
                return (
                  <Link
                    key={l.to}
                    to={l.to}
                    aria-label={l.label}
                    title={l.label}
                    aria-current={active ? "page" : undefined}
                    className={cn("flex min-h-10 items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-[13px] transition-colors hover:bg-muted md:min-h-0", active ? "bg-primary-soft font-semibold text-primary" : "font-medium text-muted-foreground")}
                  >
                    <l.icon size={16} aria-hidden className={cn("shrink-0", active ? "text-primary" : "text-faint")} />
                    <span className="truncate">{l.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
      </nav>
      <div className={cn("min-w-0 flex-1 md:overflow-y-auto md:p-4 lg:p-6", atList && "hidden md:block")}>
        <div className="mx-auto w-full max-w-[1040px]">
          {!atList && (
            <Link to="/cai-dat" className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-primary md:hidden">
              <ChevronLeft size={16} aria-hidden /> Cài đặt
            </Link>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/** /cai-dat: on a wide screen opens the first page the person may use; on a phone the layout shows the list. */
export function SettingsHubPage() {
  const me = useMe().data;
  const wide = useWide();
  // Google sends the browser back here (`?google=ok` or `?google_loi=…`): tell the person the result once and open the page with the Google card.
  const [back] = useState(() => googleReturn(window.location.search));
  const told = useRef(false);
  useEffect(() => {
    if (!back || told.current) return;
    told.current = true;
    (back.ok ? notify.ok : notify.error)(back.message);
  }, [back]);
  if (!me) return null;
  if (back) return <Navigate to="/tai-khoan" replace />;
  if (!wide) return null;
  const first = visibleLinks(me)[0];
  return first ? <Navigate to={first.to} replace /> : null;
}
