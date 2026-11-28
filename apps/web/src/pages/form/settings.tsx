// Steps Share and Settings of the form editor (design module7 3, 6.3, 8, 14; module12 12H-23: one column, rows of name + control).
import { useMutation } from "@tanstack/react-query";
import { Copy, Globe, HelpCircle, Lock, MoreHorizontal, RefreshCw, Users } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, ErrorText, Input, Select, Textarea } from "@/components/ui/form";
import { PeopleField } from "@/components/ui/people-field";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { notify } from "@/components/ui/toast";
import { api, fmtTime, parseVnDateTime } from "@/lib/api";
import { AudiencePicker } from "./audience-picker";
import { ACCENTS, type Appearance, type FormConfig, type FormDetail, type Quiz } from "./model";

const toIso = (t: string): string | null => parseVnDateTime(t)?.toISOString() ?? null;

/** A white card with a 14px/600 title; its rows are told apart by a 1px line. */
const Card = ({ title, action, children, className, testid }: { title: string; action?: React.ReactNode; children?: React.ReactNode; className?: string; testid?: string }) => (
  <section className={cn("rounded-card border border-border bg-card", className)} data-testid={testid}>
    <div className="flex min-h-9 items-center justify-between gap-3 px-5 pt-4 pb-1"><h2 className="text-sm font-semibold">{title}</h2>{action}</div>
    <div className="divide-y divide-border-soft px-5 pb-2">{children}</div>
  </section>
);
/** The "?" next to a name: the long explanation lives in a tooltip, not on the page. */
const Help = ({ text }: { text: string }) => <Tip label={text}><button type="button" aria-label={text} className="inline-flex text-muted-foreground hover:text-foreground"><HelpCircle size={13} aria-hidden /></button></Tip>;
/** One row: name 13px/500 and one muted line on the left, the control on the right; `wide` puts the control under the name, full width. */
function Row({ label, hint, help, wide, disabled, children, testid }: { label: string; hint?: string; help?: string; wide?: boolean; disabled?: boolean; children?: React.ReactNode; testid?: string }) {
  return (
    <div className={cn("flex gap-x-6 gap-y-2 py-3", wide ? "flex-col" : "flex-col sm:flex-row sm:items-center sm:justify-between", disabled && "opacity-50")} data-testid={testid}>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">{label}{help && <Help text={help} />}</div>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children && <div className={cn(wide ? "w-full" : "flex shrink-0 items-center gap-2 sm:justify-end")}>{children}</div>}
    </div>
  );
}
/** The switch itself (also the head of the quiz card). */
function Switch({ checked, onChange, label, disabled, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; testid?: string }) {
  return (
    <span className="relative h-6 w-10 shrink-0">
      <input type="checkbox" className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testid} aria-label={label} />
      <span aria-hidden className="absolute inset-0 rounded-full bg-border transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2" />
    </span>
  );
}
const Toggle = ({ checked, onChange, label, hint, help, disabled, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; help?: string; disabled?: boolean; testid?: string }) => (
  <Row label={label} hint={hint} help={help} disabled={disabled}><Switch checked={checked} onChange={onChange} label={label} disabled={disabled} testid={testid} /></Row>
);

const ACCESS: { v: FormDetail["access"]; title: string; sub: string; icon: typeof Globe }[] = [
  { v: "public", title: "Công khai", sub: "Ai có link đều điền được", icon: Globe },
  { v: "all_accounts", title: "Mọi tài khoản", sub: "Không gồm Guest", icon: Users },
  { v: "selected", title: "Chọn người", sub: "Người, team hoặc nhóm bạn chỉ định", icon: Lock },
];

export function ShareTab({ form, reload }: { form: FormDetail; reload: () => void }) {
  const [rotate, setRotate] = useState(false);
  const [menu, setMenu] = useState(false);
  const link = `${window.location.origin}/f/${form.code}`;
  const upd = useMutation({ mutationFn: (b: Record<string, unknown>) => api("PATCH", `/forms/${form.id}`, b), onSuccess: reload });
  const rot = useMutation({ mutationFn: () => api("POST", `/forms/${form.id}/rotate-link`), onSuccess: () => { setRotate(false); notify.ok("Đã đổi link, link cũ không dùng được nữa"); reload(); } });
  const aud = form.audience;
  const setAud = (p: Partial<FormDetail["audience"]>) => upd.mutate({ audience: { ...aud, ...p } });
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-4">
      <Card title="Ai điền được">
        <div className="flex flex-col gap-3 py-3">
          <div role="radiogroup" aria-label="Ai điền được" className="grid gap-2 sm:grid-cols-3" data-testid="access">
            {ACCESS.map(({ v, title, sub, icon: I }) => (
              <button key={v} type="button" role="radio" aria-checked={form.access === v} onClick={() => form.access !== v && upd.mutate({ access: v })} data-testid={`access-${v}`}
                className={cn("flex flex-col items-start gap-1 rounded-[11px] border p-3 text-left transition-colors", form.access === v ? "border-primary bg-primary-soft" : "border-border hover:border-primary-border")}>
                <span className={cn("flex items-center gap-2 text-[13px] font-medium", form.access === v && "text-primary")}><I size={15} aria-hidden />{title}</span>
                <span className="text-xs text-muted-foreground">{sub}</span>
              </button>
            ))}
          </div>
          {form.access === "selected" && <AudiencePicker value={aud} onChange={setAud} />}
          <ErrorText error={upd.error} />
        </div>
      </Card>
      <Card title="Link" action={
        <div className="relative">
          <button type="button" aria-label="Thêm tuỳ chọn cho link" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><MoreHorizontal size={16} aria-hidden /></button>
          {menu && (
            <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-40 rounded-[13px] border border-border bg-card p-1 shadow-xl">
              <button type="button" role="menuitem" onClick={() => { setMenu(false); setRotate(true); }} data-testid="rotate-link" className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] hover:bg-muted"><RefreshCw size={14} aria-hidden /> Đổi link</button>
            </div>
          )}
        </div>
      }>
        <div className="flex flex-col gap-2 py-3 sm:flex-row">
          <Input readOnly value={link} aria-label="Link form" data-testid="form-link" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="secondary" className="shrink-0" onClick={() => { void navigator.clipboard?.writeText(link).then(() => notify.ok("Đã sao chép link")); }} data-testid="copy-link"><Copy size={14} aria-hidden /> Sao chép</Button>
        </div>
        <ErrorText error={rot.error} />
      </Card>
      {rotate && <ConfirmDialog title="Đổi link" message="Link cũ sẽ không dùng được ngay. Người đang giữ link cũ phải nhận link mới." confirmLabel="Đổi link" busy={rot.isPending} onConfirm={() => rot.mutate()} onClose={() => setRotate(false)} />}
    </div>
  );
}

const STATUS: [string, string][] = [["open", "Đang nhận"], ["paused", "Tạm dừng"], ["closed", "Đã đóng"]];

export function SettingsTab({ form, cfg, change, reload, reloadDraft, flush }: { form: FormDetail; cfg: FormConfig; change: (c: FormConfig) => void; reload: () => void; reloadDraft: () => Promise<void>; flush: () => Promise<void> }) {
  const o = form.options;
  const [name, setName] = useState(form.name);
  const [openAt, setOpenAt] = useState(o.open_at ? fmtTime(o.open_at) : "");
  const [closeAt, setCloseAt] = useState(o.close_at ? fmtTime(o.close_at) : "");
  const upd = useMutation({ mutationFn: (b: Record<string, unknown>) => api("PATCH", `/forms/${form.id}`, b), onSuccess: reload });
  const setOpt = (p: Record<string, unknown>) => upd.mutate({ options: { ...o, ...p } });
  const status = useMutation({ mutationFn: (s: string) => api("POST", `/forms/${form.id}/status`, { status: s }), onSuccess: reload });
  const quiz: Quiz = cfg.quiz ?? { enabled: false, scale: "100", max_attempts: 1, show: "none", pass: null };
  const setQuiz = (p: Partial<Quiz>) => change({ ...cfg, quiz: { ...quiz, ...p } });
  const [quizErr, setQuizErr] = useState<string | null>(null);
  const graders = useMutation({ mutationFn: (ids: string[]) => api("PATCH", `/forms/${form.id}`, { options: { ...form.options, graders: ids } }), onSuccess: reload });
  const ap = cfg.appearance ?? {};
  const setAp = (p: Partial<Appearance>) => change({ ...cfg, appearance: { ...ap, ...p } });
  const ty = ap.thank_you ?? {};
  const [json, setJson] = useState("");
  const exp = useMutation({ mutationFn: async () => { await flush(); return api<unknown>("GET", `/forms/export?form_id=${form.id}`); }, onSuccess: (r) => setJson(JSON.stringify(r, null, 2)) });
  const imp = useMutation({ mutationFn: async () => { let parsed: unknown; try { parsed = JSON.parse(json); } catch { throw new Error("JSON không hợp lệ."); } return api("PUT", `/forms/${form.id}/json`, { json: parsed }); }, onSuccess: async () => { notify.ok("Đã nhập JSON vào bản nháp"); await reloadDraft(); } });
  const isPublic = form.access === "public";
  const unpublished = form.published_version === 0;
  const [adv, setAdv] = useState(false);
  const unpubHint = unpublished ? "Nháp: xuất bản ở bước Thiết kế để bắt đầu nhận phản hồi." : form.state_reason ?? undefined;
  const wide = "w-full sm:w-[200px]";
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-4">
      <Card title="Chung">
        <Row label="Tên form" wide><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== form.name && upd.mutate({ name: name.trim() })} data-testid="settings-name" aria-label="Tên form" /></Row>
        <Row label="Trạng thái" hint={unpubHint}>
          <div role="radiogroup" aria-label="Trạng thái" className="inline-flex w-fit rounded-lg bg-muted p-0.5" data-testid="status">
            {STATUS.map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={form.status === v} disabled={unpublished || status.isPending} onClick={() => form.status !== v && status.mutate(v)} data-testid={`status-${v}`}
                className={cn("rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50", form.status === v ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
            ))}
          </div>
        </Row>
        <ErrorText error={upd.error ?? status.error} />
      </Card>

      <Card title="Nhận phản hồi">
        {!quiz.enabled && <Toggle checked={!!o.one_per_user} disabled={isPublic} onChange={(v) => setOpt({ one_per_user: v })} testid="one-per-user" label="Mỗi người một phản hồi" hint={isPublic ? "Cần đăng nhập, không áp dụng cho form công khai." : "Tính theo tài khoản đang đăng nhập."} />}
        <Row label="Thời gian nhận" hint="Giờ Việt Nam, dạng dd/mm/yyyy hh:mm. Để trống nếu không giới hạn.">
          <Input className="w-full sm:w-44" value={openAt} placeholder="Mở lúc" aria-label="Mở lúc" onChange={(e) => setOpenAt(e.target.value)} onBlur={() => setOpt({ open_at: openAt.trim() ? toIso(openAt) : null })} data-testid="open-at" />
          <Input className="w-full sm:w-44" value={closeAt} placeholder="Đóng lúc" aria-label="Đóng lúc" onChange={(e) => setCloseAt(e.target.value)} onBlur={() => setOpt({ close_at: closeAt.trim() ? toIso(closeAt) : null })} data-testid="close-at" />
        </Row>
        <Row label="Số phản hồi tối đa" hint="Đủ số này thì form tự đóng." help="Tổng số phản hồi của cả form. Khác với “Số lần làm” của mỗi người trong Bài kiểm tra.">
          <Input type="number" min={1} className="w-40" defaultValue={o.max_responses ?? ""} placeholder="Không giới hạn" aria-label="Số phản hồi tối đa" onBlur={(e) => setOpt({ max_responses: e.target.value === "" ? null : Number(e.target.value) })} data-testid="max-responses" />
        </Row>
        <Row label="Câu hiện khi form đóng" wide><Input defaultValue={o.closed_message ?? ""} maxLength={300} placeholder="Form này đã đóng." aria-label="Câu hiện khi form đóng" onBlur={(e) => setOpt({ closed_message: e.target.value.trim() || null })} /></Row>
      </Card>

      <Card title="Bài kiểm tra" action={
        <Switch checked={quiz.enabled} label="Chế độ Bài kiểm tra" testid="quiz-enabled" onChange={(on) => {
          if (on && isPublic) { setQuizErr("Bài kiểm tra chỉ dùng cho form nội bộ. Đổi cách mở ở bước Chia sẻ trước."); return; }
          setQuizErr(null);
          setQuiz({ enabled: on, ...(on ? { scale: quiz.scale || "100" } : {}) });
        }} />}>
        {!quiz.enabled && <Row label="Chấm điểm tự động" hint="Tắt: form thu phản hồi thường, không chấm điểm." />}
        {quizErr && <p className="py-2 text-sm text-bad" role="alert">{quizErr}</p>}
        {quiz.enabled && (
          <div className="divide-y divide-border-soft" data-testid="quiz-settings">
            <Row label="Điểm đạt" hint="Để trống nếu không đặt ngưỡng.">
              <Input type="number" min={0} className="w-24" value={quiz.pass?.value ?? ""} placeholder="Không đặt" onChange={(e) => setQuiz({ pass: e.target.value === "" ? null : { type: quiz.pass?.type ?? "percent", value: Number(e.target.value) } })} data-testid="quiz-pass" aria-label="Điểm đạt" />
              <Select className="w-24" aria-label="Tính theo" value={quiz.pass?.type ?? "percent"} disabled={!quiz.pass} onChange={(e) => setQuiz({ pass: { type: e.target.value as "points" | "percent", value: quiz.pass?.value ?? 0 } })}><option value="percent">%</option><option value="points">Điểm</option></Select>
            </Row>
            <Row label="Số lần làm tối đa" hint="Mỗi người." help="Số lần mỗi người được làm bài. Khác với “Số phản hồi tối đa”, là tổng của cả form.">
              <Input type="number" min={1} max={20} className="w-24" value={quiz.max_attempts} onChange={(e) => setQuiz({ max_attempts: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} data-testid="quiz-attempts" aria-label="Số lần làm tối đa" />
            </Row>
            <Row label="Thang điểm"><Select className={wide} value={quiz.scale} onChange={(e) => setQuiz({ scale: e.target.value as Quiz["scale"] })} aria-label="Thang điểm"><option value="100">Quy về 100</option><option value="raw">Giữ nguyên điểm</option></Select></Row>
            <Row label="Người làm bài thấy"><Select className="w-full sm:w-[260px]" value={quiz.show} onChange={(e) => setQuiz({ show: e.target.value as Quiz["show"] })} data-testid="quiz-show" aria-label="Người làm bài thấy"><option value="none">Không thấy gì</option><option value="score">Chỉ điểm và Đạt / Không đạt</option><option value="score_answers">Điểm và đáp án đúng (sau khi form đóng)</option></Select></Row>
            <Row label="Người chấm" hint="Ngoài chủ form." wide>
              <PeopleField testid="people-Người chấm" label="Người chấm (ngoài chủ form)" value={form.options.graders ?? []} onChange={(v) => graders.mutate(v)} />
              <ErrorText error={graders.error} />
            </Row>
            <Row label="Đáp án và điểm từng câu" hint="Đặt ở bước Thiết kế, khi chọn câu hỏi." />
          </div>
        )}
      </Card>

      <Card title="Giao diện">
        <Row label="Ảnh bìa" hint="Đường dẫn ảnh (URL)." wide><Input value={ap.cover ?? ""} aria-label="Ảnh bìa (URL)" onChange={(e) => setAp({ cover: e.target.value || undefined })} /></Row>
        <Row label="Logo" hint="Đường dẫn ảnh (URL)." wide><Input value={ap.logo ?? ""} aria-label="Logo (URL)" onChange={(e) => setAp({ logo: e.target.value || undefined })} /></Row>
        <Row label="Màu nhấn"><Select className={wide} aria-label="Màu nhấn" value={ap.accent ?? "blue"} onChange={(e) => setAp({ accent: e.target.value })}>{Object.entries(ACCENTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Row>
        <Row label="Độ rộng"><Select className={wide} aria-label="Độ rộng" value={ap.width ?? "medium"} onChange={(e) => setAp({ width: e.target.value as Appearance["width"] })}><option value="narrow">Hẹp</option><option value="medium">Vừa</option><option value="wide">Rộng</option></Select></Row>
        <Row label="Lời cảm ơn sau khi gửi" wide><Textarea rows={2} value={ty.text ?? ""} aria-label="Lời cảm ơn sau khi gửi" placeholder="Cảm ơn bạn đã gửi phản hồi." onChange={(e) => setAp({ thank_you: { ...ty, text: e.target.value || undefined } })} /></Row>
        <Row label="Hoặc chuyển tới URL" hint="Có đặt thì chuyển tới đây thay cho lời cảm ơn." wide><Input value={ty.redirect_url ?? ""} aria-label="Chuyển tới URL" onChange={(e) => setAp({ thank_you: { ...ty, redirect_url: e.target.value || undefined } })} /></Row>
        <Toggle checked={ty.again !== false} onChange={(v) => setAp({ thank_you: { ...ty, again: v } })} label="Nút “Gửi phản hồi khác”" hint="Hiện sau khi người điền gửi xong." />
      </Card>

      <Card title="Nâng cao" action={<button type="button" aria-expanded={adv} onClick={() => setAdv((a) => !a)} className="rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="advanced-toggle">{adv ? "Thu gọn" : "Mở"}</button>}>
        {adv ? (
          <div className="flex flex-col gap-2 py-3">
            <p className="text-xs text-muted-foreground">Xuất cấu trúc form ra JSON hoặc nhập JSON vào bản nháp.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => exp.mutate()} loading={exp.isPending} data-testid="json-export">Xuất JSON</Button>
              <Button variant="secondary" onClick={() => imp.mutate()} loading={imp.isPending} disabled={!json.trim()} data-testid="json-import">Nhập JSON vào bản nháp</Button>
            </div>
            <Textarea rows={8} value={json} onChange={(e) => setJson(e.target.value)} aria-label="JSON của form" className="font-mono text-xs" data-testid="json-text" />
            <ErrorText error={exp.error ?? imp.error} />
          </div>
        ) : <Row label="Nhập / Xuất JSON" hint="Sao lưu hoặc chuyển cấu trúc form." />}
      </Card>
    </div>
  );
}
