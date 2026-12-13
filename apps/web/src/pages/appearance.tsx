import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { ACCENT_IDS, DEFAULT_THEME, PAGE_IDS, THEME_MODES, type ThemeMode, type ThemePref } from "@soe/shared";
import { Segmented } from "@/components/ui/segmented";
import { ErrorText, PageTitle } from "@/components/ui/form";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-rows";
import { ACCENTS, applyTheme, MODE_LABELS, PAGES } from "@/lib/appearance";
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
                className={cn("flex flex-col gap-2 rounded-[14px] border p-2.5 text-left outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-ring", on ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary-border")}>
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
                  className={cn("flex size-7 items-center justify-center rounded-full text-white outline-offset-2 transition-shadow focus-visible:outline-2 focus-visible:outline-ring", on && "ring-2 ring-border ring-offset-2 ring-offset-card")}
                  style={{ background: ACCENTS[id].light.primary }}>
                  {on && <Check size={14} aria-hidden />}
                </button>
              );
            })}
          </div>
        </SettingsRow>
        <SettingsRow label="Nền trong trang" hint="Nền sau các thẻ của mọi trang">
          <Segmented label="Nền trong trang" value={theme.page} onChange={(page) => set({ page })} testid="theme-page" items={PAGE_IDS.map((id) => ({ value: id, label: PAGES[id].label, testid: `page-${id}` }))} />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
