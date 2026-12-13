import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import type { KeyboardEvent } from "react";
import { ACCENT_IDS, DEFAULT_THEME, PAGE_IDS, THEME_MODES, type PageId, type ThemeMode, type ThemePref } from "@soe/shared";
import { DecorArt } from "@/assets/themes/decor";
import { ErrorText, PageTitle } from "@/components/ui/form";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-rows";
import { ACCENTS, applyTheme, isDark, MODE_LABELS, PAGES } from "@/lib/appearance";
import { fetchTheme, saveTheme, THEME_KEY } from "@/lib/appearance-sync";
import type { PageAction } from "@/lib/page-actions";
import { cn } from "@/lib/utils";

const same = (a: ThemePref, b: ThemePref) => a.mode === b.mode && a.accent === b.accent && a.page === b.page;

/** What the preview of a theme card draws: the page tone and the card tone of the mode (system = the light half and the dark half side by side). */
const PREVIEW = { light: { page: "#f8f9fc", card: "#ffffff" }, dark: { page: "#1e1b3a", card: "#2b2850" } } as const;

function Preview({ page, card, accent }: { page: string; card: string; accent: string }) {
  return (
    <div className="flex h-full gap-1.5 p-2" style={{ background: page }}>
      <span className="w-[18px] rounded-md" style={{ background: card }} />
      <span className="flex flex-1 flex-col gap-1.5">
        <span className="h-2.5 rounded" style={{ background: card }} />
        <span className="flex flex-1 items-end gap-[3px] rounded-md p-1.5" style={{ background: card }}>
          {[30, 55, 40, 70, 60].map((h, i) => <i key={i} className="flex-1 rounded-[2px]" style={{ height: `${h}%`, background: accent }} />)}
        </span>
      </span>
    </div>
  );
}

/** Thumbnail of a page tone: the tone, a thin rail and two white cards, and the seasonal drawing of that tone if it has one (V1.2-U18). */
function PageThumb({ id, dark }: { id: PageId; dark: boolean }) {
  const p = PAGES[id];
  const tone = dark ? p.dark : (p.light ?? "#f8f9fc");
  const card = dark ? PREVIEW.dark.card : PREVIEW.light.card;
  return (
    <span className="relative block aspect-[3/2] w-full overflow-hidden" style={{ background: tone, ["--dw" as string]: "68px" }} aria-hidden>
      <span className="absolute inset-y-1.5 left-1.5 w-2 rounded-[3px]" style={{ background: card }} />
      <span className="absolute left-5 right-1.5 top-1.5 h-2 rounded-[3px]" style={{ background: card }} />
      <span className="absolute bottom-1.5 left-5 right-[52%] top-5 rounded-[4px]" style={{ background: card }} />
      <span className="absolute bottom-1.5 left-[52%] right-1.5 top-5 rounded-[4px]" style={{ background: card }} />
      {p.decor && <span className="absolute inset-0" style={dark ? { filter: "brightness(.75) saturate(.85)", opacity: 0.85 } : undefined}><DecorArt id={p.decor} /></span>}
    </span>
  );
}

/** Radio grid of page tones: arrow keys move and choose, one tab stop. */
function PageGrid({ value, dark, onChange }: { value: PageId; dark: boolean; onChange: (id: PageId) => void }) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = PAGE_IDS[(PAGE_IDS.indexOf(value) + step + PAGE_IDS.length) % PAGE_IDS.length]!;
    onChange(next);
    requestAnimationFrame(() => e.currentTarget.querySelector<HTMLElement>(`[data-testid="page-${next}"]`)?.focus());
  };
  return (
    <div role="radiogroup" aria-label="Nền trong trang" data-testid="theme-page" onKeyDown={move} className="grid grid-cols-2 gap-3.5 p-3.5 min-[480px]:grid-cols-3 sm:grid-cols-4">
      {PAGE_IDS.map((id) => {
        const on = value === id;
        return (
          <button key={id} type="button" role="radio" aria-checked={on} aria-label={PAGES[id].label} tabIndex={on ? 0 : -1} data-testid={`page-${id}`} onClick={() => onChange(id)} className="group flex flex-col gap-1.5 text-left focus-visible:outline-none">
            <span className={cn("relative block overflow-hidden rounded-lg border transition-colors group-focus-visible:outline group-focus-visible:outline-1 group-focus-visible:outline-primary", on ? "border-primary" : "border-border group-hover:border-primary-border")}>
              <PageThumb id={id} dark={dark} />
              {on && <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check size={11} aria-hidden /></span>}
            </span>
            <span className={cn("text-[13px]", on ? "font-semibold text-foreground" : "text-muted-foreground")}>{PAGES[id].label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Cài đặt → Giao diện (12H-47, V1-G): every change applies at once and is saved; there is no Save button. */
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
  const accent = ACCENTS[theme.accent].light.primary;
  const items: PageAction[] = [{ key: "reset", label: "Về mặc định (Classic)", op: "reset", priority: "secondary", disabled: same(theme, DEFAULT_THEME), onClick: () => set(DEFAULT_THEME), testid: "theme-reset" }];
  return (
    <div className="flex max-w-[720px] flex-col gap-5" data-testid="appearance">
      <PageTitle items={items}>Giao diện</PageTitle>
      {save.isError && <ErrorText error={save.error} />}

      <SettingsSection title="Chủ đề">
        <div role="radiogroup" aria-label="Chế độ" data-testid="theme-mode" className="grid grid-cols-3 gap-3.5 p-3.5">
          {THEME_MODES.map((m: ThemeMode) => {
            const on = theme.mode === m;
            return (
              <button key={m} type="button" role="radio" aria-checked={on} aria-label={MODE_LABELS[m]} data-testid={`mode-${m}`} onClick={() => set({ mode: m })}
                className={cn("flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-colors focus-visible:outline-1 focus-visible:outline-primary", on ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary-border")}>
                <span className="block h-24 overflow-hidden rounded-[10px] border border-border-soft">
                  {m === "system" ? (
                    <span className="flex h-full"><span className="w-1/2 overflow-hidden"><Preview {...PREVIEW.light} accent={accent} /></span><span className="w-1/2 overflow-hidden"><Preview {...PREVIEW.dark} accent={accent} /></span></span>
                  ) : <Preview {...PREVIEW[m]} accent={accent} />}
                </span>
                <span className={cn("text-[13px]", on ? "font-semibold text-foreground" : "text-muted-foreground")}>{MODE_LABELS[m]}</span>
              </button>
            );
          })}
        </div>
      </SettingsSection>

      <SettingsSection title="Màu và nền">
        <SettingsRow label="Màu nhấn" hint="Đổi màu nút chính, tab đang chọn và biểu đồ">
          <div role="radiogroup" aria-label="Màu nhấn" className="flex flex-wrap justify-end gap-2.5" data-testid="theme-accent">
            {ACCENT_IDS.map((id) => {
              const on = theme.accent === id;
              return (
                <button key={id} type="button" role="radio" aria-checked={on} aria-label={ACCENTS[id].label} title={ACCENTS[id].label} data-testid={`accent-${id}`} onClick={() => set({ accent: id })}
                  className={cn("flex size-7 items-center justify-center rounded-full text-white transition-shadow focus-visible:outline-1 focus-visible:outline-primary", on && "ring-1 ring-border")}
                  style={{ background: ACCENTS[id].light.primary }}>
                  {on && <Check size={14} aria-hidden />}
                </button>
              );
            })}
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Nền trong trang">
        <PageGrid value={theme.page} dark={isDark(theme.mode)} onChange={(page) => set({ page })} />
      </SettingsSection>
    </div>
  );
}
