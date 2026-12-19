// The "API bên ngoài" part of the window that sets up a source (design module7 2.5, 7S-4B): the address and the method, the parameters taken from questions (picked from a
// list, no syntax to remember), the key (kept by the server, never in the draft), "Gọi thử" that finds the fields, the field that identifies a result, and "Nâng cao".
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button, ConfirmDialog, Input, Select, Textarea } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";
import { MultiSelect } from "@/components/ui/multi-select";
import { Segmented } from "@/components/ui/segmented";
import { Tip } from "@/components/ui/tooltip";
import { COMPACT_COND_GRID } from "@/pages/datahub/filter-editor";
import { cn } from "@/lib/utils";
import { bodyToRows, editRow, externalError, FIELD_TYPE_LABEL, hostOf, type KV, paramOfQuestion, parseBody, type RowEdit, rowsToBody, rowView, splitQuery, suggestIdPath, tidyExternal, UNSET, usedNames } from "./external-model";
import type { Question, SourceDef } from "./model";
import { questionTitle } from "./names";
import { Fld, Hint } from "./panel-parts";
import { newFieldKey } from "./source-model";

const H = "m-0 text-sm font-semibold";
const SECTION = "flex flex-col gap-2";
const LINK = "flex min-h-9 cursor-pointer items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline";
const ICON_BTN = "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted";

export interface Credential { id: string; name: string; host: string; send_in: "header" | "query"; param_name: string; prefix: string; masked: string; used_by: string[]; updated_at: string }
interface ProbeField { path: string; label: string; type: string; samples: unknown[] }
interface ProbeResult {
  status: "ok" | "error"; reason?: string | null; message?: string | null; list_path: string | null; total: number | null; fields: ProbeField[]; warnings: string[];
  called: boolean; http_status: number | null; duration_ms: number | null; content_type: string | null; body_preview: string | null; body_kind: "empty" | "html" | "text" | "json" | null;
  data: "list" | "object" | "empty" | "no_list" | "not_json" | null;
}

const seconds = (ms: number | null) => (ms === null ? "" : (Math.max(ms, 0) / 1000).toFixed(1).replace(".", ",") + " giây");

/** "Gọi thử": was the connection made (with the code and the time), then what the data allows. Below, what the API sent, as plain text. */
function ProbeReport({ r, error }: { r: ProbeResult | null; error: string | null }) {
  if (!r) return error ? <p role="alert" className="m-0 text-sm text-bad [overflow-wrap:anywhere]" data-testid="ext-probe-error">{error}</p> : null;
  const code = r.http_status;
  const reached = r.called && code !== null && code >= 200 && code < 300;
  // after a good connection, "no data" is a warning, not an error
  const usable = reached && (r.data === "list" || r.data === "object");
  const line = usable ? r.total + " kết quả, " + r.fields.length + " trường" : externalError(r.reason, r.message ?? "");
  const open = !usable;
  return (
    <div className="flex flex-col gap-2" data-testid="ext-probe-report">
      <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-sm" data-testid="ext-probe-call">
        <span className={cn("font-medium", reached ? "text-ok" : "text-bad")}>{reached ? "Kết nối thành công" : "Kết nối thất bại"}</span>
        {r.called && code !== null && <span className="text-xs text-muted-foreground">{code} · {seconds(r.duration_ms)}</span>}
      </p>
      <p role={usable || reached ? undefined : "alert"} className={cn("m-0 text-sm [overflow-wrap:anywhere]", usable ? "text-muted-foreground" : reached ? "text-warn" : "text-bad")} data-testid={usable ? "ext-probe-ok" : "ext-probe-error"}>{line}</p>
      {r.warnings.map((w, i) => <p key={i} className="m-0 text-sm text-warn">{w}</p>)}
      {r.called && r.body_preview !== null && <ResponseBox text={r.body_preview} kind={r.body_kind} open={open} />}
    </div>
  );
}

function ResponseBox({ text, kind, open }: { text: string; kind: ProbeResult["body_kind"]; open: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <details open={open} className="rounded-lg border border-border-soft bg-card" data-testid="ext-probe-body">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">Phản hồi</summary>
      <div className="relative border-t border-border-soft">
        <button type="button" className="absolute right-2 top-2 cursor-pointer rounded-md bg-muted px-2 py-1 text-xs font-medium hover:bg-border" data-testid="ext-probe-copy"
          onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? "Đã chép" : "Chép"}</button>
        <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap px-3 py-2.5 pr-16 font-mono text-xs leading-relaxed [overflow-wrap:anywhere]" data-testid="ext-probe-text">{text === "" ? (kind === "empty" ? "(trống)" : "") : text}</pre>
      </div>
    </details>
  );
}

function KeyBox({ s, formId, patch, issue }: { s: SourceDef; formId: string; patch: (p: Partial<SourceDef>) => void; issue: boolean }) {
  const qc = useQueryClient();
  const creds = useQuery({ queryKey: ["form-src-creds", formId], queryFn: () => api<{ items: Credential[] }>("GET", "/forms/" + formId + "/source-credentials"), staleTime: 10_000, retry: false });
  const cred = creds.data?.items.find((c) => c.id === s.credential_id);
  const [edit, setEdit] = useState(false);
  const [sendIn, setSendIn] = useState<"header" | "query">("header");
  const [param, setParam] = useState("Authorization");
  const [prefix, setPrefix] = useState("Bearer ");
  const [secret, setSecret] = useState("");
  const [del, setDel] = useState(false);
  const form = !cred || edit;
  const save = useMutation({
    mutationFn: () => api<Credential>("POST", "/forms/" + formId + "/source-credentials", { ...(cred ? { credential_id: cred.id } : {}), name: (s.name || hostOf(s.url) || "Key").slice(0, 60), url: s.url, send_in: sendIn, param_name: param.trim(), prefix, secret }),
    onSuccess: (c) => { setSecret(""); setEdit(false); patch({ credential_id: c.id }); void qc.invalidateQueries({ queryKey: ["form-src-creds", formId] }); },
  });
  const remove = useMutation({
    mutationFn: () => api("DELETE", "/forms/" + formId + "/source-credentials/" + cred!.id),
    onSuccess: () => { setDel(false); patch({ credential_id: undefined }); void qc.invalidateQueries({ queryKey: ["form-src-creds", formId] }); },
  });
  const wrongHost = !!cred && !!hostOf(s.url) && cred.host !== hostOf(s.url);
  const err = save.error ?? remove.error;
  return (
    <section className={SECTION} data-testid="ext-key">
      <h3 className={H}>Key của API</h3>
      {issue && !cred && <p className="m-0 rounded-lg bg-warn-bg px-2.5 py-1.5 text-sm text-warn" data-testid="ext-key-needed">Key không đi theo bản sao hay JSON. Nhập lại key.</p>}
      {cred && !edit && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft p-2.5 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-mono" data-testid="ext-key-masked">{cred.masked}</span> <span className="text-muted-foreground">· gửi trong {cred.send_in === "header" ? "header" : "tham số URL"} {cred.param_name} · {cred.host}</span></span>
          <span className="flex gap-3">
            <button type="button" className="cursor-pointer font-medium text-primary hover:underline" onClick={() => setEdit(true)} data-testid="ext-key-replace">Thay key</button>
            <button type="button" className="cursor-pointer font-medium text-bad hover:underline" onClick={() => setDel(true)} data-testid="ext-key-delete">Xoá key</button>
          </span>
        </div>
      )}
      {wrongHost && <p className="m-0 text-sm text-warn" data-testid="ext-key-host">Key này dành cho {cred!.host}. Địa chỉ đã đổi, key không được gửi. Bấm Thay key để nhập lại.</p>}
      {form && (
        <div className="flex flex-col gap-2 rounded-xl border border-border-soft p-2.5">
          <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]">
            <Fld label="Gửi bằng">
              <Segmented label="Gửi key bằng" value={sendIn} onChange={(v) => { setSendIn(v); setParam(v === "header" ? "Authorization" : "api_key"); setPrefix(v === "header" ? "Bearer " : ""); }}
                items={[{ value: "header", label: "Header", testid: "ext-key-header" }, { value: "query", label: "Tham số URL", testid: "ext-key-query" }]} />
            </Fld>
            <Fld label={sendIn === "header" ? "Tên header" : "Tên tham số"}><Input value={param} onChange={(e) => setParam(e.target.value)} data-testid="ext-key-param" /></Fld>
            <Fld label="Đứng trước key"><Input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Ví dụ: Bearer " data-testid="ext-key-prefix" /></Fld>
          </div>
          <Fld label="Key">
            <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" name="soe-ext-key" spellCheck={false} autoCapitalize="off" data-1p-ignore data-lpignore="true" data-form-type="other" placeholder="Dán key vào đây" data-testid="ext-key-secret" />
          </Fld>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => save.mutate()} loading={save.isPending} disabled={!secret.trim() || !param.trim() || !hostOf(s.url)} disabledReason={!hostOf(s.url) ? "Nhập địa chỉ API trước." : !secret.trim() ? "Dán key vào." : undefined} data-testid="ext-key-save">Lưu key</Button>
            {cred && <button type="button" className="cursor-pointer text-sm text-muted-foreground hover:underline" onClick={() => { setEdit(false); setSecret(""); }}>Bỏ qua</button>}
            {!cred && <span className="text-xs text-muted-foreground">Key được lưu mã hoá, không hiện lại.</span>}
          </div>
        </div>
      )}
      {err && <p role="alert" className="m-0 text-sm text-bad">{err instanceof ApiError ? err.message : "Không kết nối được máy chủ."}</p>}
      {del && <ConfirmDialog title="Xoá key" message={"Xoá key của " + cred!.host + "?" + (cred!.used_by.some((x) => x !== s.id) ? " Nguồn khác của form cũng dùng key này." : "")} confirmLabel="Xoá key" onClose={() => setDel(false)} onConfirm={() => remove.mutate()} busy={remove.isPending} />}
    </section>
  );
}

/** A text field where typing "{" offers the questions of the form: the choice becomes "{name}" in the text (and the parameter is made). */
function BraceField({ value, onText, questions, onPick, multiline, rows, ...rest }: { value: string; onText: (t: string) => void; questions: Question[]; onPick: (q: Question) => string; multiline?: boolean; rows?: number } & Omit<React.ComponentProps<"input">, "value" | "onChange" | "ref" | "rows">) {
  const [open, setOpen] = useState<{ at: number } | null>(null);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const change = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const t = e.target.value;
    const caret = e.target.selectionStart ?? t.length;
    onText(t);
    setOpen(questions.length > 0 && t[caret - 1] === "{" && t[caret] !== "}" ? { at: caret - 1 } : null);
  };
  const choose = (q: Question) => {
    const at = open!.at;
    const name = onPick(q);
    onText(value.slice(0, at) + "{" + name + "}" + value.slice(at + 1));
    setOpen(null);
    ref.current?.focus();
  };
  const common = { value, onChange: change, onBlur: () => setTimeout(() => setOpen(null), 150), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Escape") setOpen(null); }, autoComplete: "off", spellCheck: false };
  return (
    <div className="relative min-w-0 flex-1">
      {multiline ? <Textarea ref={ref} rows={rows} {...common} {...(rest as object)} /> : <Input ref={ref} {...common} {...rest} />}
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 flex max-h-56 w-72 max-w-full flex-col overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-dialog" role="listbox" aria-label="Chọn câu hỏi" data-testid="brace-list">
          {questions.map((q) => <button key={q.id} type="button" role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(q)} className="min-h-9 cursor-pointer truncate rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-primary-soft" data-testid="brace-option">{questionTitle(q)}</button>)}
        </div>
      )}
    </div>
  );
}

/** The table "Tham số": name | Lấy từ | Giá trị | Bắt buộc | delete. The header shows once. */
function ParamTable({ rows, params, questions, onEdit, onRemove, onAdd, addLabel, testid, nameLabel }: {
  rows: KV[]; params: SourceDef["params"]; questions: Question[]; onEdit: (i: number, c: RowEdit) => void; onRemove: (i: number) => void; onAdd: () => void; addLabel: string; testid: string; nameLabel: string;
}) {
  return (
    <div className={SECTION} data-testid={testid}>
      {rows.length > 0 && (
        <div className={cn("hidden gap-2 text-xs font-medium text-muted-foreground sm:grid", COMPACT_COND_GRID)} aria-hidden>
          <span>{nameLabel}</span><span>Lấy từ</span><span>Giá trị</span>
          <Tip label="Chưa trả lời câu này thì chưa gọi API"><span className="cursor-help text-center underline decoration-dotted underline-offset-2">Bắt buộc</span></Tip>
          <span />
        </div>
      )}
      {rows.map((r, i) => {
        const v = rowView(r, params);
        const q = questions.find((x) => x.id === v.question_id);
        return (
          <div key={i} className={cn("grid gap-2 border-b border-border-soft pb-2 sm:items-center sm:border-0 sm:pb-0", COMPACT_COND_GRID)} data-testid="ext-row">
            <Input value={r.name} onChange={(e) => onEdit(i, { name: e.target.value })} placeholder="Tên" aria-label={nameLabel} autoComplete="off" spellCheck={false} data-testid="ext-row-name" />
            <Select value={v.mode} aria-label="Lấy từ" onChange={(e) => onEdit(i, { mode: e.target.value as "question" | "value" })} data-testid="ext-row-from">
              <option value="question">Câu hỏi</option>
              <option value="value">Giá trị cố định</option>
            </Select>
            {v.mode === "question"
              ? <Select value={v.question_id} aria-label="Câu hỏi" title={q ? questionTitle(q) : undefined} onChange={(e) => onEdit(i, { question_id: e.target.value })} data-testid="ext-row-question">
                  <option value="">Chọn câu hỏi…</option>
                  {questions.map((x) => <option key={x.id} value={x.id}>{questionTitle(x)}</option>)}
                </Select>
              : <Input value={r.value} onChange={(e) => onEdit(i, { text: e.target.value })} placeholder="Giá trị" aria-label="Giá trị cố định" autoComplete="off" spellCheck={false} data-testid="ext-row-value" />}
            <label className="flex min-h-9 items-center gap-2 text-sm sm:justify-center">
              <input type="checkbox" className="size-4 accent-primary disabled:opacity-40" checked={v.required} disabled={v.mode !== "question" || !v.question_id} onChange={(e) => onEdit(i, { required: e.target.checked })} data-testid="ext-row-required" />
              <span className="sm:sr-only">Bắt buộc</span>
            </label>
            <button type="button" aria-label="Bỏ dòng" className={cn(ICON_BTN, "justify-self-end")} onClick={() => onRemove(i)}><X size={14} aria-hidden /></button>
          </div>
        );
      })}
      <button type="button" className={LINK} onClick={onAdd} data-testid={testid + "-add"}><Plus size={14} aria-hidden />{addLabel}</button>
    </div>
  );
}

export function ExternalForm({ s, setS, formId, questions, bodyText, setBodyText, sample, setSample, keyIssue, tried }: {
  s: SourceDef; setS: React.Dispatch<React.SetStateAction<SourceDef>>; formId: string; questions: Question[]; bodyText: string; setBodyText: (t: string) => void;
  sample: Record<string, unknown>; setSample: (v: Record<string, unknown>) => void; keyIssue: boolean; tried: boolean;
}) {
  const patch = (p: Partial<SourceDef>) => setS((x) => ({ ...x, ...p }));
  const [probeData, setProbeData] = useState<ProbeResult | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [urlTouched, setUrlTouched] = useState(false);
  const [probeTried, setProbeTried] = useState(false);
  const [bodyTouched, setBodyTouched] = useState(false);
  // the body is a table while it is flat text; "Sửa JSON" (Nâng cao) is for a nested body
  const [bodyRows, setBodyRows] = useState<KV[]>(() => bodyToRows(bodyText) ?? []);
  const [jsonMode, setJsonMode] = useState(() => bodyToRows(bodyText) === null);
  const query = s.query ?? [];
  const method = s.method ?? "GET";
  const bodyBad = method === "POST" && bodyText.trim() !== "" && parseBody(bodyText) === null;
  const url = s.url ?? "";
  const urlBad = !url.trim() ? "Nhập địa chỉ API." : !/^https:\/\//i.test(url.trim()) ? "Địa chỉ phải bắt đầu bằng https://" : null;
  const showUrlErr = (urlTouched || tried || probeTried) && urlBad;
  const showBodyErr = (bodyTouched || tried || probeTried) && bodyBad;

  const editQuery = (i: number, c: RowEdit) => setS((x) => { const r = editRow(x.query ?? [], x.params, i, c, questions); return { ...x, query: r.rows, params: r.params }; });
  const editBody = (i: number, c: RowEdit) => {
    const r = editRow(bodyRows, s.params, i, c, questions);
    setBodyRows(r.rows);
    setBodyText(rowsToBody(r.rows));
    patch({ params: r.params });
  };
  const setUrl = (t: string) => {
    const sp = splitQuery(t);
    if (sp.rows.length) setS((x) => ({ ...x, url: sp.url, query: [...(x.query ?? []), ...sp.rows] }));
    else patch({ url: t });
  };
  // a question put in the address (the code of a record in the path): the answer is needed to call, like a required parameter
  const pickForUrl = (q: Question): string => {
    const r = paramOfQuestion(s.params, q);
    setS((x) => ({ ...x, params: paramOfQuestion(x.params, q).params.map((p) => (p.name === r.name ? { ...p, required: true } : p)) }));
    return r.name;
  };
  const pickForBody = (q: Question): string => { const r = paramOfQuestion(s.params, q); patch({ params: r.params }); return r.name; };
  const inUrl = [...usedNames({ url, query: [], headers: [] } as never)].map((n) => ({ n, q: questions.find((x) => x.id === s.params.find((p) => p.name === n)?.question_id) })).filter((x): x is { n: string; q: Question } => !!x.q);

  const sampleOf = (): Record<string, string> => Object.fromEntries(s.params.filter((p) => p.question_id && p.name).map((p) => [p.name!, String(sample[p.question_id!] ?? "")]).filter(([, v]) => v !== ""));
  const probe = useMutation({
    mutationFn: () => api<ProbeResult>("POST", "/forms/" + formId + "/sources/probe", { form_id: formId, source: { ...tidyExternal(s, bodyText), name: s.name.trim() || "Nguồn", body: parseBody(bodyText) ?? undefined }, samples: sampleOf() }),
    onSuccess: (r) => {
      setProbeData(r);
      if (r.status !== "ok" || r.list_path === null) return;
      setS((x) => ({ ...x, list_path: r.list_path!, id_path: x.id_path ?? suggestIdPath(r.fields.map((f) => f.path)) }));
    },
  });
  const runProbe = () => { if (urlBad || bodyBad) { setProbeTried(true); return; } probe.mutate(); };
  const probeErr = probe.error instanceof ApiError ? externalError(String(probe.error.details?.reason ?? probe.error.code ?? ""), probe.error.message) : probe.error ? "Không kết nối được máy chủ." : null;

  const toggle = (f: ProbeField, on: boolean) => setS((x) => on
    ? { ...x, fields: [...x.fields, { key: newFieldKey(x, f.label), label: f.label, path: f.path, type: f.type }] }
    : { ...x, fields: x.fields.filter((y) => y.path !== f.path) });
  const setField = (path: string, p: { label?: string; type?: string }) => setS((x) => ({ ...x, fields: x.fields.map((y) => (y.path === path ? { ...y, ...p } : y)) }));
  const rows: ProbeField[] = [...(probeData?.status === "ok" ? probeData.fields : []), ...s.fields.filter((f) => !probeData?.fields?.some((p) => p.path === f.path)).map((f) => ({ path: f.path ?? "", label: f.label, type: f.type ?? "text", samples: [] }))];
  const paths = rows.map((r) => r.path);
  const many = rows.length > 10; // a long list: a box to pick from, the table below only has the chosen ones
  const noId = !s.id_path;
  const headers = s.headers ?? [];
  const toJson = () => { setJsonMode(true); };
  const toTable = () => { const r = bodyToRows(bodyText); if (r) { setBodyRows(r); setJsonMode(false); } };
  const canTable = bodyToRows(bodyText) !== null;

  return (
    <>
      <section className={SECTION}>
        <h3 className={H}>Địa chỉ API</h3>
        <div className="flex items-start gap-2">
          <Select value={method} aria-label="Cách gọi" className="!w-24 shrink-0" onChange={(e) => patch({ method: e.target.value as "GET" | "POST" })} data-testid="ext-method">
            <option value="GET">GET</option>
            <option value="POST">POST</option>
          </Select>
          <BraceField value={url} onText={setUrl} questions={questions} onPick={pickForUrl} onBlur={() => setUrlTouched(true)} placeholder="https://api.example.com/khach-hang" aria-label="Địa chỉ API" data-testid="ext-url" />
        </div>
        {inUrl.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-testid="ext-url-chips">
            {inUrl.map(({ n, q }) => (
              <span key={n} className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary-border bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary">
                <span className="truncate">{questionTitle(q)}</span>
                <button type="button" aria-label={"Bỏ " + questionTitle(q) + " khỏi địa chỉ"} className="cursor-pointer" onClick={() => patch({ url: url.split("{" + n + "}").join("") })}><X size={12} aria-hidden /></button>
              </span>
            ))}
          </div>
        )}
        {showUrlErr && <span role="alert" className="text-xs text-bad" data-testid="ext-url-error">{urlBad}</span>}
      </section>

      <section className={SECTION}>
        <h3 className={H}>Tham số</h3>
        <ParamTable rows={query} params={s.params} questions={questions} nameLabel="Tên tham số" addLabel="Thêm tham số" testid="ext-query"
          onEdit={editQuery} onRemove={(i) => patch({ query: query.filter((_, j) => j !== i) })} onAdd={() => patch({ query: [...query, { name: "", value: UNSET }] })} />
        {questions.length === 0 && <Hint>Thêm câu hỏi vào form trước để lấy câu trả lời làm tham số.</Hint>}
      </section>

      {method === "POST" && (
        <section className={SECTION}>
          <h3 className={H}>Nội dung gửi</h3>
          {!jsonMode ? (
            <ParamTable rows={bodyRows} params={s.params} questions={questions} nameLabel="Tên trường" addLabel="Thêm trường" testid="ext-body-table"
              onEdit={editBody} onRemove={(i) => { const next = bodyRows.filter((_, j) => j !== i); setBodyRows(next); setBodyText(rowsToBody(next)); }} onAdd={() => setBodyRows([...bodyRows, { name: "", value: UNSET }])} />
          ) : (
            <>
              <BraceField multiline rows={6} value={bodyText} onText={setBodyText} questions={questions} onPick={pickForBody} onBlur={() => setBodyTouched(true)} className="font-mono text-xs" placeholder={'{ "ma_so_thue": "{ma_so_thue}" }'} aria-label="Nội dung gửi (JSON)" data-testid="ext-body" />
              {showBodyErr && <span className="text-xs text-bad" role="alert" data-testid="ext-body-bad">JSON chưa đúng. Phải là một object hoặc một danh sách.</span>}
              <button type="button" className={LINK} disabled={!canTable} onClick={toTable} data-testid="ext-body-table-back">{canTable ? "Quay lại dạng bảng" : "Nội dung lồng nhau nên chỉ sửa được bằng JSON"}</button>
            </>
          )}
        </section>
      )}

      <KeyBox s={s} formId={formId} patch={patch} issue={keyIssue} />

      <section className={cn(SECTION, "rounded-xl bg-muted/50 p-3")} data-testid="ext-probe">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className={H}>Gọi thử</h3>
          <Button variant="secondary" onClick={runProbe} loading={probe.isPending} data-testid="ext-probe-run">Gọi thử</Button>
        </div>
        {(probeTried && (urlBad || bodyBad)) && <p role="alert" className="m-0 text-sm text-bad">{urlBad ?? "JSON chưa đúng."}</p>}
        {s.params.some((p) => p.question_id) && (
          <div className="grid gap-2 sm:grid-cols-2">
            {s.params.filter((p) => p.question_id).map((p) => { const q = questions.find((x) => x.id === p.question_id); return (
              <Fld key={p.name} label={"Giá trị mẫu: " + (q ? questionTitle(q) : p.name)}>
                <Input value={String(sample[p.question_id!] ?? "")} onChange={(e) => setSample({ ...sample, [p.question_id!]: e.target.value })} data-testid="ext-sample" />
              </Fld>
            ); })}
          </div>
        )}
        <ProbeReport r={probe.error ? null : probeData} error={probe.error ? probeErr : null} />
      </section>

      {rows.length > 0 && (
        <section className={SECTION} data-testid="ext-fields">
          <h3 className={H}>Trường dùng</h3>
          {many && <MultiSelect label="Trường dùng" testid="ext-fields-pick" placeholder="Chọn trường…" items={rows.map((r) => ({ id: r.path, label: r.path }))} value={s.fields.map((f) => f.path ?? "")}
            onChange={(ids) => { for (const r of rows) { const on = ids.includes(r.path); const has = s.fields.some((f) => f.path === r.path); if (on !== has) toggle(r, on); } }} />}
          <div className="flex flex-col gap-1.5">
            {(many ? rows.filter((r) => s.fields.some((x) => x.path === r.path)) : rows).map((r) => {
              const f = s.fields.find((x) => x.path === r.path);
              return (
                <div key={r.path} className="grid items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_7rem]" data-testid="ext-field">
                  <input type="checkbox" className="size-4 accent-primary" checked={!!f} onChange={(e) => toggle(r, e.target.checked)} aria-label={"Dùng trường " + r.path} data-testid="ext-field-on" />
                  <span className="min-w-0" title={r.path}>
                    <span className="block truncate font-mono text-xs">{r.path}</span>
                    {r.samples.length > 0 && <span className="block truncate text-xs text-muted-foreground">{String(r.samples[0])}</span>}
                  </span>
                  <Input value={f?.label ?? r.label} disabled={!f} onChange={(e) => setField(r.path, { label: e.target.value })} aria-label={"Tên hiển thị của " + r.path} data-testid="ext-field-label" />
                  <Select value={f?.type ?? r.type} disabled={!f} aria-label={"Kiểu của " + r.path} onChange={(e) => setField(r.path, { type: e.target.value })} data-testid="ext-field-type">
                    {Object.entries(FIELD_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </div>
              );
            })}
          </div>
          <Fld label="Trường làm mã (nhận ra từng kết quả)">
            <Select value={s.id_path ?? ""} onChange={(e) => patch({ id_path: e.target.value || undefined })} aria-label="Trường làm mã" data-testid="ext-id-path">
              <option value="">Không có</option>
              {paths.filter(Boolean).map((p) => <option key={p} value={p}>{p}</option>)}
              {s.id_path && !paths.includes(s.id_path) && <option value={s.id_path}>{s.id_path}</option>}
            </Select>
          </Fld>
          {noId && <p className="m-0 rounded-lg bg-warn-bg px-2.5 py-1.5 text-sm text-warn" data-testid="ext-id-warn">Không có trường làm mã thì câu khoá chỉ khoá trên màn hình. Người điền vẫn có thể gửi giá trị khác.</p>}
        </section>
      )}

      <section className={SECTION}>
        <button type="button" aria-expanded={advanced} className={LINK} onClick={() => setAdvanced(!advanced)} data-testid="ext-advanced">{advanced ? "Ẩn nâng cao" : "Nâng cao"}</button>
        {advanced && (
          <div className="flex flex-col gap-3 rounded-xl border border-border-soft p-2.5" data-testid="ext-advanced-box">
            <Fld label="Danh sách nằm ở đâu trong câu trả lời" note="Để trống nếu chính câu trả lời là danh sách">
              <Input value={s.list_path ?? ""} onChange={(e) => patch({ list_path: e.target.value })} placeholder="data.items" spellCheck={false} data-testid="ext-list-path" />
            </Fld>
            {method === "POST" && !jsonMode && <button type="button" className={LINK} onClick={toJson} data-testid="ext-body-json">Sửa JSON</button>}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Header cố định (không dùng cho key)</span>
              {headers.map((h, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input value={h.name} onChange={(e) => patch({ headers: headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="Tên" aria-label="Tên header" className="w-40 shrink-0" />
                  <Input value={h.value} onChange={(e) => patch({ headers: headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} placeholder="Giá trị" aria-label="Giá trị header" />
                  <button type="button" aria-label="Bỏ header" className={ICON_BTN} onClick={() => patch({ headers: headers.filter((_, j) => j !== i) })}><X size={14} aria-hidden /></button>
                </div>
              ))}
              {headers.length < 10 && <button type="button" className={LINK} onClick={() => patch({ headers: [...headers, { name: "", value: "" }] })}><Plus size={14} aria-hidden />Thêm header</button>}
            </div>
          </div>
        )}
      </section>
    </>
  );
}
