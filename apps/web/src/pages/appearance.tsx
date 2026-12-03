import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { ACCENT_IDS, BACKDROP_IDS, DEFAULT_THEME, PAGE_IDS, THEME_MODES, type ThemePref } from "@soe/shared";
import { Segmented } from "@/components/ui/segmented";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, ErrorText, PageTitle } from "@/components/ui/form";
import { ACCENTS, applyTheme, BACKDROPS, MODE_LABELS, PAGES, type BackdropGroup } from "@/lib/appearance";
import { fetchTheme, saveTheme, THEME_KEY } from "@/lib/appearance-sync";
import { cn } from "@/lib/utils";

const same = (a: ThemePref, b: ThemePref) => a.mode === b.mode && a.accent === b.accent && a.backdrop === b.backdrop && a.page === b.page;

/** Cài đặt → Cá nhân → Giao diện (12H-47): every change applies at once and is saved; there is no Save button. */
export function AppearancePage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: THEME_KEY, queryFn: fetchTheme, staleTime: Infinity });
  const save = useMutation({ mutationFn: saveTheme, onError: () => void qc.invalidateQueries({ queryKey: THEME_KEY }) });
  const theme = q.data ?? DEFAULT_THEME;
  const set = (patch: Partial<ThemePref>) => {
    const next = { ...theme, ...patch };
    if (same(next, theme)) return;
    qc.setQueryData(THEME_KEY, next);
    applyTheme(next);
    save.mutate(next);
  };
  const groups: { title: string; group: BackdropGroup[] }[] = [
    { title: "Mặc định", group: ["classic"] },
    { title: "Màu trơn", group: ["solid"] },
    { title: "Dải màu", group: ["gradient"] },
    { title: "Ảnh", group: ["image"] },
  ];
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-4" data-testid="appearance">
      <PageTitle actions={<Button variant="secondary" disabled={same(theme, DEFAULT_THEME)} onClick={() => set(DEFAULT_THEME)} data-testid="theme-reset">Về mặc định (Classic)</Button>}>Giao diện</PageTitle>
      {save.isError && <ErrorText error={save.error} />}

      <Card>
        <CardHeader><CardTitle>Chế độ</CardTitle></CardHeader>
        <CardContent>
          <Segmented label="Chế độ" value={theme.mode} onChange={(mode) => set({ mode })} testid="theme-mode"
            items={THEME_MODES.map((m) => ({ value: m, label: MODE_LABELS[m], testid: `mode-${m}` }))} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Màu nhấn</CardTitle></CardHeader>
        <CardContent>
          <div role="radiogroup" aria-label="Màu nhấn" className="flex flex-wrap gap-3" data-testid="theme-accent">
            {ACCENT_IDS.map((id) => {
              const on = theme.accent === id;
              return (
                <button key={id} type="button" role="radio" aria-checked={on} aria-label={ACCENTS[id].label} title={ACCENTS[id].label} data-testid={`accent-${id}`} onClick={() => set({ accent: id })}
                  className={cn("flex size-9 items-center justify-center rounded-full text-white outline-offset-2 transition-shadow focus-visible:outline-2 focus-visible:outline-ring", on && "ring-2 ring-border ring-offset-2 ring-offset-card")}
                  style={{ background: ACCENTS[id].light.primary }}>
                  {on && <Check size={16} aria-hidden />}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Nền sau app</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          {groups.map((g) => {
            const ids = BACKDROP_IDS.filter((id) => g.group.includes(BACKDROPS[id].group));
            return (
              <div key={g.title} role="radiogroup" aria-label={g.title === "Mặc định" ? "Nền sau app" : `Nền sau app: ${g.title}`}>
                {g.title !== "Mặc định" && <div className="mb-2 text-xs font-medium text-muted-foreground">{g.title}</div>}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3">
                  {ids.map((id) => <Swatch key={id} on={theme.backdrop === id} label={BACKDROPS[id].label} bg={BACKDROPS[id].swatch} testid={`backdrop-${id}`} onPick={() => set({ backdrop: id })} />)}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Nền trong trang</CardTitle></CardHeader>
        <CardContent>
          <div role="radiogroup" aria-label="Nền trong trang" className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3">
            {PAGE_IDS.map((id) => <Swatch key={id} on={theme.page === id} label={PAGES[id].label} bg={PAGES[id].light ?? "#f8f9fc"} testid={`page-${id}`} onPick={() => set({ page: id })} />)}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Swatch({ on, label, bg, testid, onPick }: { on: boolean; label: string; bg: string; testid: string; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} aria-label={label} data-testid={testid} onClick={onPick} className="group flex flex-col gap-1.5 text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring">
      <span className={cn("relative block h-[70px] w-full overflow-hidden rounded-control border transition-shadow", on ? "border-primary ring-2 ring-primary" : "border-border group-hover:border-primary-border")} style={{ background: bg }}>
        {on && <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check size={12} aria-hidden /></span>}
      </span>
      <span className={cn("truncate text-xs", on ? "font-medium text-foreground" : "text-muted-foreground")}>{label}</span>
    </button>
  );
}
