// The "Giao diện" tab of the right panel of the Design step (module12 12H-26; layout V1.2-F): cover, logo, accent, width, thank-you page,
// in the same foldable groups as the "Câu hỏi" tab. It edits `cfg.appearance` of the draft (same autosave as a question's properties),
// so the sheet in the middle follows at once.
import { Check } from "lucide-react";
import { useState } from "react";
import { Input, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { ACCENTS, type Appearance, type FormConfig } from "./model";
import { Fld, Hint, PanelSection, useFolds } from "./panel-parts";

const WIDTH_OPTIONS: [NonNullable<Appearance["width"]>, string][] = [["narrow", "Hẹp"], ["medium", "Vừa"], ["wide", "Rộng"]];
const isUrl = (s: string) => /^https?:\/\//i.test(s.trim());


/** A URL box with a small preview once the address looks valid and the image loads. */
function ImageField({ label, value, onChange, testid, shape, note }: { label: string; value: string; onChange: (v: string) => void; testid: string; shape: "wide" | "square"; note: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const show = isUrl(value) && broken !== value;
  return (
    <div className="flex flex-col gap-1.5">
      <Fld label={label}><Input value={value} placeholder="https://…" aria-label={`${label} (URL)`} data-testid={testid} onChange={(e) => onChange(e.target.value)} /></Fld>
      {show && <img src={value} alt="" onError={() => setBroken(value)} className={cn("rounded-lg border border-border-soft bg-muted", shape === "wide" ? "aspect-[4/1] w-full object-cover" : "size-12 object-contain")} data-testid={`${testid}-preview`} />}
      <Hint>{note}</Hint>
    </div>
  );
}

export function AppearancePanel({ cfg, change }: { cfg: FormConfig; change: (c: FormConfig) => void }) {
  const ap = cfg.appearance ?? {};
  const setAp = (p: Partial<Appearance>) => change({ ...cfg, appearance: { ...ap, ...p } });
  const ty = ap.thank_you ?? {};
  const accent = ap.accent ?? "blue";
  const width = ap.width ?? "medium";
  const folds = useFolds({});
  const imgSum = [ap.cover ? "Có ảnh bìa" : "Chưa có ảnh bìa", ap.logo ? "có logo" : ""].filter(Boolean).join(", ");
  const styleSum = `${ACCENTS[accent]?.label ?? accent}, ${(WIDTH_OPTIONS.find(([v]) => v === width)?.[1] ?? width).toLowerCase()}`;
  const afterSum = ty.redirect_url ? "Chuyển tới trang khác" : ty.text ? "Lời cảm ơn riêng" : "Lời cảm ơn mặc định";
  return (
    <div className="pt-1" data-testid="appearance-panel">
      <PanelSection id="img" title="Hình ảnh" summary={imgSum} folds={folds}>
        <ImageField label="Ảnh bìa" value={ap.cover ?? ""} shape="wide" note="Tỉ lệ 4:1, nên rộng từ 1600px (vd 1600×400)" testid="appearance-cover" onChange={(v) => setAp({ cover: v || undefined })} />
        <ImageField label="Logo" value={ap.logo ?? ""} shape="square" note="Ảnh vuông, từ 128×128px" testid="appearance-logo" onChange={(v) => setAp({ logo: v || undefined })} />
      </PanelSection>
      <PanelSection id="style" title="Màu và độ rộng" summary={styleSum} folds={folds}>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Màu nhấn</span>
          <div role="radiogroup" aria-label="Màu nhấn" className="flex flex-wrap gap-2" data-testid="appearance-accent">
            {Object.entries(ACCENTS).map(([k, v]) => (
              <button key={k} type="button" role="radio" aria-checked={accent === k} aria-label={v.label} title={v.label} data-testid={`accent-${k}`} onClick={() => setAp({ accent: k })}
                className={cn("inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-white transition-shadow", accent === k ? "shadow-[0_0_0_1px_var(--color-card),0_0_0_2px_var(--color-foreground)]" : "hover:opacity-90")} style={{ background: v.hex }}>
                {accent === k && <Check size={14} aria-hidden />}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Độ rộng form</span>
          <Segmented label="Độ rộng" fill testid="appearance-width" value={width} onChange={(v) => setAp({ width: v })}
            items={WIDTH_OPTIONS.map(([v, l]) => ({ value: v, label: l, testid: `width-${v}` }))} />
        </div>
      </PanelSection>
      <PanelSection id="after" title="Sau khi gửi" summary={afterSum} folds={folds}>
        <Fld label="Lời cảm ơn"><Textarea rows={3} value={ty.text ?? ""} aria-label="Lời cảm ơn sau khi gửi" placeholder="Cảm ơn bạn đã gửi phản hồi." data-testid="appearance-thanks" onChange={(e) => setAp({ thank_you: { ...ty, text: e.target.value || undefined } })} /></Fld>
        <Fld label="Chuyển tới trang" note="tuỳ chọn"><Input value={ty.redirect_url ?? ""} placeholder="https://…" aria-label="Chuyển tới URL" data-testid="appearance-redirect" onChange={(e) => setAp({ thank_you: { ...ty, redirect_url: e.target.value || undefined } })} /></Fld>
        <Switch checked={ty.again !== false} onChange={(v) => setAp({ thank_you: { ...ty, again: v } })} label="Nút “Gửi phản hồi khác”" hint="Hiện sau khi người điền gửi xong." testid="appearance-again" />
      </PanelSection>
    </div>
  );
}
