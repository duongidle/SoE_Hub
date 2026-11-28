// The "Giao diện" tab of the right panel of the Design step (module12 12H-26): cover, logo, accent, width, thank-you page.
// It edits `cfg.appearance` of the draft (same autosave as a question's properties), so the sheet in the middle follows at once.
import { useState } from "react";
import { Input, Textarea } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { ACCENTS, type Appearance, type FormConfig } from "./model";
import { Toggle } from "./props";

const WIDTH_OPTIONS: [NonNullable<Appearance["width"]>, string][] = [["narrow", "Hẹp"], ["medium", "Vừa"], ["wide", "Rộng"]];
const isUrl = (s: string) => /^https?:\/\//i.test(s.trim());

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-3 border-b border-border-soft py-4 first:pt-0 last:border-b-0">
    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
    {children}
  </section>
);
const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-[13px] font-medium">{children}</span>;

/** A URL box with a small preview once the address looks valid and the image loads. */
function ImageField({ label, value, onChange, testid, shape, note }: { label: string; value: string; onChange: (v: string) => void; testid: string; shape: "wide" | "square"; note: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const show = isUrl(value) && broken !== value;
  return (
    <div>
      <Label>{label}</Label>
      <Input value={value} placeholder="https://…" aria-label={`${label} (URL)`} data-testid={testid} onChange={(e) => onChange(e.target.value)} />
      {show && <img src={value} alt="" onError={() => setBroken(value)} className={cn("mt-2 rounded-lg border border-border-soft bg-muted", shape === "wide" ? "aspect-[4/1] w-full object-cover" : "size-12 object-contain")} data-testid={`${testid}-preview`} />}
      <p className="mt-1.5 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

export function AppearancePanel({ cfg, change }: { cfg: FormConfig; change: (c: FormConfig) => void }) {
  const ap = cfg.appearance ?? {};
  const setAp = (p: Partial<Appearance>) => change({ ...cfg, appearance: { ...ap, ...p } });
  const ty = ap.thank_you ?? {};
  const accent = ap.accent ?? "blue";
  const width = ap.width ?? "medium";
  return (
    <div data-testid="appearance-panel">
      <Group title="Hình ảnh">
        <ImageField label="Ảnh bìa" value={ap.cover ?? ""} shape="wide" note="Tỉ lệ 4:1, nên rộng từ 1600px (vd 1600×400)" testid="appearance-cover" onChange={(v) => setAp({ cover: v || undefined })} />
        <ImageField label="Logo" value={ap.logo ?? ""} shape="square" note="Ảnh vuông, từ 128×128px" testid="appearance-logo" onChange={(v) => setAp({ logo: v || undefined })} />
      </Group>
      <Group title="Kiểu hiển thị">
        <div>
          <Label>Màu nhấn</Label>
          <div role="radiogroup" aria-label="Màu nhấn" className="flex flex-wrap gap-2" data-testid="appearance-accent">
            {Object.entries(ACCENTS).map(([k, v]) => (
              <button key={k} type="button" role="radio" aria-checked={accent === k} aria-label={v.label} title={v.label} data-testid={`accent-${k}`} onClick={() => setAp({ accent: k })}
                className={cn("size-7 cursor-pointer rounded-full ring-2 ring-offset-2 ring-offset-card transition-shadow", accent === k ? "ring-foreground/70" : "ring-transparent hover:ring-border")} style={{ background: v.hex }} />
            ))}
          </div>
        </div>
        <div>
          <Label>Độ rộng</Label>
          <div role="radiogroup" aria-label="Độ rộng" className="inline-flex w-full rounded-lg bg-muted p-0.5" data-testid="appearance-width">
            {WIDTH_OPTIONS.map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={width === v} onClick={() => setAp({ width: v })} data-testid={`width-${v}`}
                className={cn("min-h-8 flex-1 cursor-pointer rounded-md px-3 text-xs font-medium transition-colors", width === v ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
            ))}
          </div>
        </div>
      </Group>
      <Group title="Sau khi gửi">
        <div>
          <Label>Lời cảm ơn</Label>
          <Textarea rows={3} value={ty.text ?? ""} aria-label="Lời cảm ơn sau khi gửi" placeholder="Cảm ơn bạn đã gửi phản hồi." data-testid="appearance-thanks" onChange={(e) => setAp({ thank_you: { ...ty, text: e.target.value || undefined } })} />
        </div>
        <div>
          <Label>Chuyển tới URL</Label>
          <Input value={ty.redirect_url ?? ""} placeholder="https://…" aria-label="Chuyển tới URL" data-testid="appearance-redirect" onChange={(e) => setAp({ thank_you: { ...ty, redirect_url: e.target.value || undefined } })} />
        </div>
        <Toggle checked={ty.again !== false} onChange={(v) => setAp({ thank_you: { ...ty, again: v } })} label="Nút “Gửi phản hồi khác”" hint="Hiện sau khi người điền gửi xong." testid="appearance-again" />
      </Group>
    </div>
  );
}
