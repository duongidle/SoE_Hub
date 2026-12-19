// Step Settings of the form editor (design module7 3.2, 6.3, 8, 14; V1.2-F mockup "Thiết lập"): a card listing the sections on the left,
// each with an icon and a short state; only the chosen section on the right. Every control here is one that was already in the one-column page:
// moved and laid out again, the same calls and the same data.
import { useMutation } from "@tanstack/react-query";
import { Briefcase, Check, CircleCheck, Database, FileText, HelpCircle, Lock, CalendarClock, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, DateTimeInput, ErrorText, Input, Select, Textarea } from "@/components/ui/form";
import { PeopleField } from "@/components/ui/people-field";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/settings-rows";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { api, fmtTime, parseVnDateTime } from "@/lib/api";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useMyLists } from "@/pages/workhub/api";
import { questions, type FormConfig, type FormDetail, type Quiz } from "./model";
import { WATCH_LABEL, WatchToggle } from "./watch-toggle";
import { DAILY_CAP_DEFAULT, DAILY_CAP_MAX, insertToken, parseCap, questionLabels, TEMPLATE_MAX, unknownTokens, type TaskOptions } from "./task-options-model";

const toIso = (t: string): string | null => parseVnDateTime(t)?.toISOString() ?? null;

/** The "?" next to a name: the long explanation lives in a tooltip, not on the page. */
const Help = ({ text }: { text: string }) => <Tip label={text}><button type="button" aria-label={text} className="inline-flex text-muted-foreground hover:text-foreground"><HelpCircle size={13} aria-hidden /></button></Tip>;

/** One row: name 13px/500 and one muted line on the left, the control on the right; `wide` puts the control under the name, full width. */
function Row({ label, hint, help, wide, disabled, children, testid }: { label: string; hint?: string; help?: string; wide?: boolean; disabled?: boolean; children?: React.ReactNode; testid?: string }) {
  return (
    <div className={cn("flex gap-x-6 gap-y-2 py-3", wide ? "flex-col" : "flex-col sm:flex-row sm:items-center sm:justify-between", disabled && "opacity-50")} data-testid={testid}>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">{label}{help && <Help text={help} />}</div>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children && <div className={cn(wide ? "w-full" : "flex shrink-0 flex-wrap items-center gap-2 sm:justify-end")}>{children}</div>}
    </div>
  );
}

/** A row whose control is the switch (the bare switch is `Toggle` of settings-rows, as in step Share; also the head of the Quiz and Task panes). */
const ToggleRow = ({ checked, onChange, label, hint, help, disabled, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; help?: string; disabled?: boolean; testid?: string }) => (
  <Row label={label} hint={hint} help={help} disabled={disabled}><Toggle checked={checked} onChange={onChange} label={label} disabled={disabled} testid={testid} /></Row>
);

/** A number box with its unit after it ("phản hồi", "lần", "việc"). */
function Unit({ unit, children }: { unit: string; children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-2">{children}<span className="text-xs text-muted-foreground">{unit}</span></span>;
}

/** The pane of the chosen section: title 16px/600, one muted line, an optional switch on the right, then the rows. */
function Pane({ title, sub, action, children, testid }: { title: string; sub: string; action?: React.ReactNode; children?: React.ReactNode; testid?: string }) {
  return (
    <section className="rounded-card bg-card shadow-surface" data-testid={testid} aria-label={title}>
      <div className="flex items-start gap-3 px-5 pt-[18px] pb-2">
        <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{sub}</p></div>
        {action}
      </div>
      <div className="divide-y divide-border-soft px-5 pb-3">{children}</div>
    </section>
  );
}

/** A feature that needs a place for the answers, on a form that has none: says so in place, with the way to choose one. */
function NoTableNote({ text, onChoose }: { text: string; onChoose?: () => void }) {
  return (
    <div className="my-1 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn" role="note" data-testid="no-table-note">
      <span>{text}</span>
      {onChoose && <Button variant="secondary" onClick={onChoose} data-testid="note-choose-target">Chọn nơi lưu</Button>}
    </div>
  );
}

/** What a feature that is off would give: shown in place of its rows, so the pane is never blank. */
function OffPanel({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 border-t border-border-soft px-4 pt-7 pb-6 text-center text-muted-foreground" data-testid="settings-off">
      <Icon size={20} aria-hidden />
      <b className="mt-1 text-sm font-semibold text-foreground">{title}</b>
      <span className="max-w-[360px] text-sm">{text}</span>
    </div>
  );
}

/** "Mỗi phiếu gửi tạo một việc" (design module10 5.3): the task is given by the owner of the form to the person chosen here, stuck to the response row. */
function TaskPane({ form, cfg, save, error, onChooseTarget }: { form: FormDetail; cfg: FormConfig; save: (t: TaskOptions) => void; error: unknown; onChooseTarget?: () => void }) {
  const me = useMe().data?.user.id ?? "";
  const t = form.options.tasks;
  const on = !!t?.enabled;
  const lists = useMyLists();
  const labels = questionLabels(questions(cfg));
  const [tpl, setTpl] = useState(t?.name_template ?? "");
  const [cap, setCap] = useState(t?.daily_cap ? String(t.daily_cap) : "");
  const [capProblem, setCapProblem] = useState<string | null>(null);
  const tplRef = useRef<HTMLInputElement>(null);
  const cur: TaskOptions = { enabled: on, assignee_id: t?.assignee_id ?? me, list_id: t?.list_id ?? null, ...(t?.name_template ? { name_template: t.name_template } : {}), ...(t?.daily_cap ? { daily_cap: t.daily_cap } : {}) };
  // Two quick edits (a name, then the cap) must not undo each other: the next save starts from what was last sent, until the form read back is the same.
  const [sent, setSent] = useState<TaskOptions | null>(null);
  const base = sent && JSON.stringify(sent) !== JSON.stringify(cur) ? sent : cur;
  const put = (p: Partial<TaskOptions>) => { if (!base.assignee_id) return; const next = { ...base, ...p }; setSent(next); save(next); };
  const saveTpl = () => { const v = tpl.trim(); if (v !== (base.name_template ?? "")) put({ name_template: v }); };
  const saveCap = () => { const r = parseCap(cap); if ("problem" in r) { setCapProblem(r.problem); return; } setCapProblem(null); if (r.value !== (base.daily_cap ?? null)) put({ daily_cap: r.value ?? DAILY_CAP_DEFAULT }); };
  const addToken = (label: string) => {
    const el = tplRef.current;
    const r = insertToken(tpl, label, el ? { start: el.selectionStart ?? tpl.length, end: el.selectionEnd ?? tpl.length } : undefined);
    setTpl(r.text);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.caret, r.caret); });
  };
  const bad = unknownTokens(tpl, labels);
  return (
    <Pane title="Tạo việc" sub="Mỗi phiếu gửi tạo một việc cho người bạn chọn." testid="task-card" action={<Toggle checked={on} label="Mỗi phiếu gửi tạo một việc" testid="tasks-enabled" disabled={!form.table_id && !on} onChange={(v) => put({ enabled: v })} />}>
      {!form.table_id && <NoTableNote text="Cần có nơi lưu phản hồi để tạo việc từ phiếu." onChoose={onChooseTarget} />}
      {!on ? <OffPanel icon={Briefcase} title="Chưa tạo việc từ phiếu" text="Bật để mỗi phiếu gửi tạo một việc, gắn vào dòng phản hồi. Bạn là người giao." /> : (
        <div className="divide-y divide-border-soft" data-testid="task-settings">
          <Row label="Người nhận việc" wide>
            <PeopleField testid="tasks-assignee" label="Người nhận việc" value={base.assignee_id ? [base.assignee_id] : []} onChange={(ids) => { const next = ids.find((x) => x !== base.assignee_id) ?? ids[0]; if (next && next !== base.assignee_id) put({ assignee_id: next }); }} />
          </Row>
          <Row label="List" hint="Để trống thì việc vào Inbox của người nhận.">
            <Select className="w-full sm:w-[260px]" value={base.list_id ?? ""} disabled={lists.isLoading} onChange={(e) => put({ list_id: e.target.value || null })} aria-label="List của việc" data-testid="tasks-list">
              <option value="">Không chọn list</option>
              {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Row>
          {lists.isError && <div className="py-2"><ErrorText error={lists.error} /></div>}
          <Row label="Tên việc" hint="Bấm tên ô để chèn câu trả lời của phiếu. Để trống thì lấy câu đầu." wide>
            <Input ref={tplRef} value={tpl} maxLength={TEMPLATE_MAX} placeholder="Báo giá cho {Tên công ty}" aria-label="Tên việc" onChange={(e) => setTpl(e.target.value)} onBlur={saveTpl} data-testid="tasks-template" />
            {labels.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Chèn ô của phiếu">
                {labels.slice(0, 30).map((l) => <button key={l} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => addToken(l)} className="max-w-full truncate rounded-full border border-border-soft bg-muted px-2.5 py-1 text-xs hover:border-primary-border hover:bg-primary-soft" data-testid="tasks-token" title={l}>{l}</button>)}
              </div>
            )}
            {bad.length > 0 && <p className="mt-1.5 text-xs text-warn" role="status">Không có câu hỏi tên {bad.map((b) => `{${b}}`).join(", ")}, phần này sẽ để trống.</p>}
          </Row>
          <Row label="Tối đa mỗi ngày" hint={`Quá số này thì các phiếu còn lại gộp vào một việc. Mặc định ${DAILY_CAP_DEFAULT}.`}>
            <Unit unit="việc"><Input type="number" min={1} max={DAILY_CAP_MAX} className="w-28" value={cap} placeholder={String(DAILY_CAP_DEFAULT)} aria-label="Tối đa mỗi ngày" onChange={(e) => setCap(e.target.value)} onBlur={saveCap} data-testid="tasks-cap" /></Unit>
          </Row>
          {capProblem && <p className="py-2 text-sm text-bad" role="alert">{capProblem}</p>}
        </div>
      )}
      <ErrorText error={error} />
    </Pane>
  );
}

type SectionId = "general" | "receive" | "quiz" | "tasks" | "advanced";
const SECTION_IDS: SectionId[] = ["general", "receive", "quiz", "tasks", "advanced"];
/** The chosen section is kept per form for the browser tab, so going to another step and back (or a reload) opens the same one. */
const sectionKey = (formId: string) => `soe.form.settings.section.${formId}`;
function readSection(formId: string): SectionId {
  try { const v = sessionStorage.getItem(sectionKey(formId)); return SECTION_IDS.includes(v as SectionId) ? (v as SectionId) : "general"; } catch { return "general"; }
}

/** Where a pane sends the user: the editor passes its step switch; without it the link is not shown. */
export type GoToStep = (step: "design" | "share") => void;

export function SettingsTab({ form, cfg, change, reload, reloadDraft, flush, goTo, onSource, onChooseTarget }: { onChooseTarget?: () => void; onSource?: (sid: string) => void; form: FormDetail; cfg: FormConfig; change: (c: FormConfig) => void; reload: () => void; reloadDraft: () => Promise<void>; flush: () => Promise<void>; goTo?: GoToStep }) {
  const o = form.options;
  const [section, setSectionState] = useState<SectionId>(() => readSection(form.id));
  const setSection = (s: SectionId) => { setSectionState(s); try { sessionStorage.setItem(sectionKey(form.id), s); } catch { /* storage off: the choice lives until the step changes */ } };
  const [name, setName] = useState(form.name);
  const [openAt, setOpenAt] = useState(o.open_at ? fmtTime(o.open_at) : "");
  const [closeAt, setCloseAt] = useState(o.close_at ? fmtTime(o.close_at) : "");
  const upd = useMutation({ mutationFn: (b: Record<string, unknown>) => api("PATCH", `/forms/${form.id}`, b), onSuccess: reload });
  const setOpt = (p: Record<string, unknown>) => upd.mutate({ options: { ...o, ...p } });
  // A time typed wrong is told under its box (DateTimeInput) and not saved, so the time already set is kept.
  const saveTime = (key: "open_at" | "close_at", text: string) => {
    const v = text.trim();
    if (v && !parseVnDateTime(v)) return;
    const iso = v ? toIso(v) : null;
    if (iso !== (o[key] ? new Date(o[key]).toISOString() : null)) setOpt({ [key]: iso });
  };
  const quiz: Quiz = cfg.quiz ?? { enabled: false, scale: "100", max_attempts: 1, show: "none", pass: null };
  const setQuiz = (p: Partial<Quiz>) => change({ ...cfg, quiz: { ...quiz, ...p } });
  const graders = useMutation({ mutationFn: (ids: string[]) => api("PATCH", `/forms/${form.id}`, { options: { ...form.options, graders: ids } }), onSuccess: reload });
  const [json, setJson] = useState("");
  const exp = useMutation({ mutationFn: async () => { await flush(); return api<unknown>("GET", `/forms/export?form_id=${form.id}`); }, onSuccess: (r) => setJson(JSON.stringify(r, null, 2)) });
  const imp = useMutation({ mutationFn: async () => { let parsed: unknown; try { parsed = JSON.parse(json); } catch { throw new Error("JSON không hợp lệ."); } return api<{ source_issues?: { source_id: string; reason?: string }[] }>("PUT", `/forms/${form.id}/json`, { json: parsed }); }, onSuccess: async (r) => { notify.ok("Đã nhập JSON vào bản nháp"); const first = r.source_issues?.[0]; if (first) { notify.info(first.reason === "key_needed" ? "Nhập lại key cho nguồn dữ liệu." : "Chọn lại bảng cho nguồn dữ liệu."); onSource?.(first.source_id); } await reloadDraft(); } });
  const isPublic = form.access === "public";
  // The server refuses a quiz on a public form (quiz_public); a quiz already on can still be turned off.
  const quizLocked = isPublic && !quiz.enabled;
  const taskOn = !!o.tasks?.enabled;

  const state = (text: string, tone: "ok" | "muted" = "muted") => <Badge tone={tone} data-tone={tone} className="shrink-0 !text-xs">{text}</Badge>;
  const nav: { id: SectionId; label: string; icon: LucideIcon; badge?: React.ReactNode }[] = [
    { id: "general", label: "Chung", icon: FileText },
    { id: "receive", label: "Nhận phản hồi", icon: CalendarClock, badge: state(o.close_at ? `Đến ${fmtTime(o.close_at).slice(0, 5)}` : "Không hạn") },
    { id: "quiz", label: "Bài kiểm tra", icon: CircleCheck, badge: quizLocked ? state("Khoá") : quiz.enabled ? state("Bật", "ok") : state("Tắt") },
    { id: "tasks", label: "Tạo việc", icon: Briefcase, badge: taskOn ? state("Bật", "ok") : state("Tắt") },
    { id: "advanced", label: "Nâng cao", icon: Database },
  ];

  return (
    <div className="grid items-start gap-4 md:grid-cols-[248px_minmax(0,1fr)] md:gap-6" data-testid="form-settings">
      <nav aria-label="Mục cài đặt" className="flex flex-col gap-0.5 rounded-card bg-card p-2 shadow-surface md:sticky md:top-0" data-testid="settings-nav">
        {nav.map(({ id, label, icon: Icon, badge }) => {
          const on = section === id;
          return (
            <button key={id} type="button" aria-current={on ? "page" : undefined} onClick={() => setSection(id)} data-testid={`settings-nav-${id}`}
              className={cn("flex h-10 items-center gap-2.5 rounded-[10px] px-2.5 text-left transition-colors duration-[130ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring", on ? "bg-primary-soft text-primary [&_[data-tone=muted]]:bg-card" : "text-foreground hover:bg-muted")}>
              <Icon size={16} aria-hidden className={on ? "text-primary" : "text-muted-foreground"} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
              {badge}
            </button>
          );
        })}
        <p className="mt-1.5 flex items-center gap-1.5 border-t border-border-soft px-2.5 pt-2.5 pb-1 text-xs text-muted-foreground"><Check size={14} aria-hidden /> Tự lưu khi đổi</p>
      </nav>

      <div className="min-w-0">
        {section === "general" && (
          <Pane title="Chung" sub="Tên của form. Trạng thái nhận phản hồi đổi ở nút trạng thái trên thanh trên cùng." testid="settings-general">
            <Row label="Tên form" wide><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== form.name && upd.mutate({ name: name.trim() })} data-testid="settings-name" aria-label="Tên form" /></Row>
            <ErrorText error={upd.error} />
          </Pane>
        )}

        {section === "receive" && (
          <Pane title="Nhận phản hồi" sub="Ai được nộp mấy lần, nhận từ lúc nào đến lúc nào." testid="settings-receive">
            {!quiz.enabled && <ToggleRow checked={!!o.one_per_user && !isPublic} disabled={isPublic} onChange={(v) => setOpt({ one_per_user: v })} testid="one-per-user" label="Mỗi người một phản hồi" hint={isPublic ? "Cần đăng nhập nên không dùng cho form công khai." : "Tính theo tài khoản đang đăng nhập."} />}
            <Row label="Thời gian nhận" hint="Giờ Việt Nam, dạng dd/mm/yyyy hh:mm. Bỏ trống là không giới hạn.">
              <div className="flex w-full flex-col gap-1 sm:w-44"><DateTimeInput className="w-full" value={openAt} placeholder="Mở lúc" aria-label="Mở lúc" onChange={setOpenAt} onBlur={() => saveTime("open_at", openAt)} data-testid="open-at" /></div>
              <div className="flex w-full flex-col gap-1 sm:w-44"><DateTimeInput className="w-full" value={closeAt} placeholder="Đóng lúc" aria-label="Đóng lúc" onChange={setCloseAt} onBlur={() => saveTime("close_at", closeAt)} data-testid="close-at" /></div>
            </Row>
            <Row label="Số phản hồi tối đa" hint="Đủ số này thì form tự đóng." help="Tổng số phản hồi của cả form. Khác với “Số lần làm” của mỗi người trong Bài kiểm tra.">
              <Unit unit="phản hồi"><Input type="number" min={1} className="w-40" defaultValue={o.max_responses ?? ""} placeholder="Không giới hạn" aria-label="Số phản hồi tối đa" onBlur={(e) => setOpt({ max_responses: e.target.value === "" ? null : Number(e.target.value) })} data-testid="max-responses" /></Unit>
            </Row>
            <Row label="Câu hiện khi form đóng" wide><Input defaultValue={o.closed_message ?? ""} maxLength={300} placeholder="Form này đã đóng." aria-label="Câu hiện khi form đóng" onBlur={(e) => setOpt({ closed_message: e.target.value.trim() || null })} /></Row>
            {form.table_id ? <Row label={WATCH_LABEL} testid="notify-new-response"><WatchToggle formId={form.id} /></Row> : <NoTableNote text="Cần có nơi lưu phản hồi để nhận thông báo phản hồi mới." onChoose={onChooseTarget} />}
            <ErrorText error={upd.error} />
          </Pane>
        )}

        {section === "quiz" && (
          <Pane title="Bài kiểm tra" sub="Chấm điểm tự động, số lần làm và người chấm." testid="settings-quiz"
            action={<Toggle checked={quiz.enabled} label="Chế độ Bài kiểm tra" testid="quiz-enabled" disabled={quizLocked || (!form.table_id && !quiz.enabled)} onChange={(on) => setQuiz({ enabled: on, ...(on ? { scale: quiz.scale || "100" } : {}) })} />}>
            {!form.table_id && <NoTableNote text="Cần có nơi lưu phản hồi để chấm bài kiểm tra." onChoose={onChooseTarget} />}
            {isPublic && (
              <div className="my-1 flex items-start gap-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn" role="note" data-testid="quiz-locked">
                <Lock size={14} aria-hidden className="mt-0.5 shrink-0" />
                <span>Form đang công khai nên không dùng được Bài kiểm tra: bài kiểm tra cần biết ai làm bài.{" "}
                  {goTo ? <button type="button" className="font-medium underline underline-offset-2" onClick={() => goTo("share")} data-testid="quiz-to-share">Đổi ở Chia sẻ</button> : "Đổi cách mở ở bước Chia sẻ."}
                </span>
              </div>
            )}
            {!quiz.enabled ? <OffPanel icon={CircleCheck} title="Bài kiểm tra đang tắt" text="Bật để chấm điểm tự động theo đáp án đặt ở bước Thiết kế." /> : (
              <div className="divide-y divide-border-soft" data-testid="quiz-settings">
                <Row label="Điểm đạt" hint="Để trống nếu không đặt ngưỡng.">
                  <Input type="number" min={0} className="w-24" value={quiz.pass?.value ?? ""} placeholder="Không đặt" onChange={(e) => setQuiz({ pass: e.target.value === "" ? null : { type: quiz.pass?.type ?? "percent", value: Number(e.target.value) } })} data-testid="quiz-pass" aria-label="Điểm đạt" />
                  <Segmented label="Tính theo" className="w-fit" value={quiz.pass?.type ?? "percent"} onChange={(v) => setQuiz({ pass: { type: v, value: quiz.pass?.value ?? 0 } })}
                    items={[{ value: "percent" as const, label: "%", disabled: !quiz.pass }, { value: "points" as const, label: "Điểm", disabled: !quiz.pass }]} />
                </Row>
                <Row label="Số lần làm tối đa" hint="Mỗi người, từ 1 đến 20 lần." help="Số lần mỗi người được làm bài. Khác với “Số phản hồi tối đa”, là tổng của cả form.">
                  <Unit unit="lần"><Input type="number" min={1} max={20} className="w-24" value={quiz.max_attempts} onChange={(e) => setQuiz({ max_attempts: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} data-testid="quiz-attempts" aria-label="Số lần làm tối đa" /></Unit>
                </Row>
                <Row label="Thang điểm">
                  <Segmented label="Thang điểm" className="w-fit" value={quiz.scale} onChange={(v) => setQuiz({ scale: v })} items={[{ value: "100" as const, label: "Quy về 100" }, { value: "raw" as const, label: "Giữ nguyên điểm" }]} />
                </Row>
                <Row label="Người làm bài thấy"><Select className="w-full sm:w-[260px]" value={quiz.show} onChange={(e) => setQuiz({ show: e.target.value as Quiz["show"] })} data-testid="quiz-show" aria-label="Người làm bài thấy"><option value="none">Không thấy gì</option><option value="score">Chỉ điểm và Đạt / Không đạt</option><option value="score_answers">Điểm và đáp án đúng (sau khi form đóng)</option></Select></Row>
                <Row label="Người chấm" hint="Ngoài chủ form, chấm các câu cần chấm tay." wide>
                  <PeopleField testid="people-Người chấm" label="Người chấm (ngoài chủ form)" value={form.options.graders ?? []} onChange={(v) => graders.mutate(v)} />
                  <ErrorText error={graders.error} />
                </Row>
                <Row label="Đáp án và điểm từng câu" hint="Đặt khi chọn câu hỏi ở bước Thiết kế.">
                  {goTo && <Button variant="secondary" onClick={() => goTo("design")} data-testid="quiz-to-design">Mở Thiết kế</Button>}
                </Row>
              </div>
            )}
          </Pane>
        )}

        {section === "tasks" && <TaskPane form={form} cfg={cfg} save={(t) => upd.mutate({ options: { ...form.options, tasks: t } })} error={upd.error} onChooseTarget={onChooseTarget} />}

        {section === "advanced" && (
          <Pane title="Nâng cao" sub="Xuất cấu trúc form ra JSON, hoặc dán JSON để nhập vào bản nháp." testid="settings-advanced">
            <div className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => exp.mutate()} loading={exp.isPending} data-testid="json-export">Xuất JSON</Button>
                <Button variant="secondary" onClick={() => imp.mutate()} loading={imp.isPending} disabled={!json.trim()} disabledReason="Dán JSON vào ô dưới trước." data-testid="json-import">Nhập JSON vào bản nháp</Button>
              </div>
              <Textarea rows={10} value={json} onChange={(e) => setJson(e.target.value)} placeholder="{ … }" aria-label="JSON của form" className="font-mono text-xs" data-testid="json-text" />
              <ErrorText error={exp.error ?? imp.error} />
            </div>
          </Pane>
        )}
      </div>
    </div>
  );
}

