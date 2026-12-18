import { ChevronDown, Plus, Trash2, UserRound } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Flow } from "@soe/shared";
import { Menu, MenuCheckItem, MenuItem } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { Button, Field, Select, Textarea } from "@/components/ui/form";
import { Input } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { useCatalog, useOperationDetail, useTableColumns, type JsonSchema } from "./api";
import { ColumnPicker, ConnectionPicker, FormPicker, ListPicker, PersonPicker, TablePicker, TemplatePicker } from "./pickers";
import { conditionSegs, enumLabel, ENUM_LABELS, opInfo, plain, type Lookups } from "./describe";
import { FormulaInput } from "./formula-input";
import { kindOfRef, refOf, useScope, useScopeItems, VarInput, VarPicker } from "./variables";
import { ChoiceSelect, DateVarInput, FieldHead, RefSelect, TypedValue, ValueBox, VarSelect, dateKindOf, dateKindOfColumn } from "./value-box";
import { DEAL_LINK, entryOf, fixedChoicesOf, keepOp, kindOfColumn, opsOf, sameKind, TEXT_KIND, wantOfKey } from "./field-kinds";
import { isShown } from "./shown-when";
import { MoreMoments, SentenceForm } from "./sentence-form";
import { RowAttach } from "./row-attach";
import { sentenceOf, type Line } from "./sentence-forms";
import { SheetColumnSelect, SheetTarget, SheetValues } from "./sheet-fields";
import { isSheetType, looksUpByColumn } from "./sheet-model";

type Obj = Record<string, unknown>;

/** Names of the fields, by key; `type.key` wins over `key` where the same key means something else in one step. */
const LABELS: Record<string, string> = {
  table_id: "Bảng", row_table_id: "Gắn vào", condition: "Điều kiện", only_when_becomes_match: "Chỉ khi dòng vừa khớp", columns: "Chỉ khi các cột này đổi",
  to: "Chuyển sang", from: "Từ trạng thái", form_id: "Form", list_id: "List", to_status: "Trạng thái mới", decision: "Quyết định", column: "Cột ngày", direction: "Thời điểm", amount: "Số lượng",
  unit: "Đơn vị", at_time: "Giờ", more: "Lần nhắc thêm", frequency: "Tần suất", minute: "Phút", time: "Giờ", weekday: "Thứ", day_of_month: "Ngày trong tháng",
  sample: "JSON mẫu", sync: "Trả lời sau khi chạy xong", idempotency_field: "Trường định danh", match: "Kiểu khớp", rules: "Quy tắc", left: "Giá trị", op: "So sánh", right: "Với",
  formula: "Công thức", source: "Lặp theo", list: "Danh sách", count: "Số lần", mode: "Kiểu", until: "Thời điểm chạy tiếp", variables: "Biến", name: "Tên", value: "Giá trị", status: "Trạng thái",
  message: "Ghi chú", filter: "Điều kiện lọc", limit: "Tối đa", values: "Giá trị các cột", row_id: "Dòng", key_column: "Cột khoá", external_id: "Mã deal ngoài", participants: "Người tham gia",
  email: "Email", role: "Vai trò", revenue_percent: "% doanh thu", com_percent: "% com", reference: "Nội dung chuyển khoản", payer_name: "Tên người chuyển", account_no: "Số tài khoản",
  tax_code: "Mã số thuế", received_on: "Ngày nhận", payment_id: "Đợt thanh toán", amount_ex_vat: "Số tiền chưa VAT", title: "Tiêu đề", description: "Mô tả", assignee_id: "Người nhận việc",
  due_at: "Hạn", due_date: "Hạn", template_id: "Mẫu list", task_id: "Việc", reason: "Lý do", body: "Nội dung", recipients: "Người nhận", link: "Liên kết", operation: "Thao tác", input: "Dữ liệu vào",
  method: "Phương thức", url: "Địa chỉ", headers: "Header", query: "Tham số URL", body_mode: "Kiểu nội dung", connection_id: "Khoá API", sign_hmac: "Ký HMAC",
  response_sample: "Phản hồi mẫu (JSON)", code: "Mã JavaScript", inputs: "Đầu vào", timeout_ms: "Thời gian tối đa (ms)", output_sample: "Đầu ra mẫu (JSON)", user_id: "Người", kind: "Loại",
  action: "Gắn việc cần xử lý", object_type: "Loại việc", object_id: "Đợt thanh toán", mandatory: "Người nhận không tắt được thông báo này", group: "Gộp thông báo", over: "Ngưỡng gộp",
  source_id: "File", sheet_id: "Trang tính",
  "sheet.row.find_one.column": "Tìm ở cột", "sheet.row.find_one.value": "Giá trị cần tìm", "sheet.row.update.column": "Tìm ở cột", "sheet.row.update.value": "Giá trị cần tìm", "sheet.row.create.values": "Điền vào cột", "sheet.row.update.values": "Cột cần sửa",
  "payment.match.amount": "Số tiền", "payment.confirm.amount": "Số tiền (gồm VAT)", "deal.upsert.source": "Nguồn", "trigger.date_offset.amount": "Số lượng", "logic.delay.amount": "Khoảng chờ",
  "logic.delay.unit": "Đơn vị", "webhook.respond.status": "Mã trả về",
};
/** Fields that hold a name or a fixed format, never a variable. */
const NO_VARS = new Set(["idempotency_field", "at_time", "time"]);
const WEEKDAYS = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];
export const labelOf = (type: string, key: string): string => LABELS[`${type}.${key}`] ?? LABELS[key] ?? key;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const asObj = (v: unknown): Obj => (isObj(v) ? v : {});
const text = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v));

/** The key of the discriminator of a union: the property that is a constant in every variant (`mode`, `kind`). */
function discriminator(variants: JsonSchema[]): string | null {
  const first = variants[0]?.properties;
  if (!first) return null;
  return Object.keys(first).find((k) => variants.every((v) => v.properties?.[k]?.const !== undefined)) ?? null;
}

/** A value typed once or worked out by a formula (`{ mode: "fixed" | "formula" }`). */
const isValueSpec = (s: JsonSchema): boolean => {
  const vs = s.oneOf ?? s.anyOf;
  if (!vs || discriminator(vs) !== "mode") return false;
  const consts = vs.map((x) => x.properties!.mode!.const);
  return consts.length === 2 && consts.includes("fixed") && consts.includes("formula");
};
const NEW_FOR: Record<string, Obj> = { formula: { formula: "" }, rules: { match: "all", rules: [{ left: "", op: "eq", right: "" }] }, fixed: { value: "" } };

interface Ctx {
  type: string;
  root: Obj;
  /** The object the field sits in (for sibling keys such as `table_id`). */
  parent: Obj;
}

/** One field, by its schema and its key. The pickers of the app (table, column, list, person…) are chosen by the key. */
function FieldInput({ k, schema, value, onChange, ctx, required }: { k: string; schema: JsonSchema; value: unknown; onChange: (v: unknown) => void; ctx: Ctx; required: boolean }) {
  const scope = useScope();
  const ro = !!scope?.readOnly;
  const label = labelOf(ctx.type, k);
  const str = text(value);
  const variants = schema.oneOf ?? schema.anyOf;
  if (isValueSpec(schema)) return <ValueBox value={value} onChange={onChange} label={label} date={dateKindOf(ctx.type, k)} required={required} />;
  if (variants && discriminator(variants)) return <UnionInput schema={schema} variants={variants} value={value} onChange={onChange} ctx={ctx} label={label} required={required} />;
  if (schema.type === "boolean") return <Switch checked={value === undefined ? schema.default === true : value === true} onChange={onChange} label={label} disabled={ro} />;
  if (schema.type === "array") return <ArrayInput k={k} schema={schema} value={value} onChange={onChange} ctx={ctx} label={label} />;
  if (schema.type === "object" && schema.properties) return <ObjectFields schema={schema} value={asObj(value)} onChange={onChange} ctx={{ ...ctx, parent: asObj(value) }} />;
  if (schema.type === "object" || (schema.type === undefined && !schema.enum)) {
    if (k === "values" && isSheetType(ctx.type)) return <SheetValues type={ctx.type} parent={ctx.parent} value={asObj(value)} onChange={onChange} />;
    if (k === "values") return <ValuesInput value={asObj(value)} onChange={onChange} tableId={text(ctx.parent.table_id)} />;
    if (k === "input" && ctx.type === "operation.call") return <OperationInput value={asObj(value)} onChange={onChange} operation={text(ctx.parent.operation)} />;
    if (schema.type === "object") return <KeyValueInput value={asObj(value)} onChange={onChange} />;
    return <JsonInput value={value} onChange={onChange} label={label} json={k === "body" || /JSON/.test(label)} />;
  }
  if (schema.enum) {
    const v = value === undefined ? text(schema.default ?? "") : str;
    return (
      <Select value={v} onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)} aria-label={label} disabled={ro}>
        {!required && schema.default === undefined && <option value="">Không chọn</option>}
        {required && v === "" && <option value="">Chọn</option>}
        {schema.enum.map((e) => <option key={e} value={e}>{enumLabel(e)}</option>)}
      </Select>
    );
  }
  if (schema.type === "integer" || schema.type === "number") {
    if (k === "weekday") {
      return (
        <Select value={value === undefined ? "" : str} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} aria-label={label} disabled={ro}>
          <option value="">Chọn</option>
          {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
        </Select>
      );
    }
    return (
      <Input type="number" inputMode="decimal" value={value === undefined ? (schema.default !== undefined && k !== "amount" ? text(schema.default) : "") : str} min={schema.minimum} max={schema.maximum} aria-label={label} disabled={ro} className="!min-h-9 !text-[13px]" onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />
    );
  }
  // strings: the key tells which picker to use
  const fixed = fixedChoicesOf(ctx.type, k);
  if (fixed) return <ChoiceSelect options={fixed} value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  // Data of an earlier step, never typed: the list a loop goes through, the id of a row / task / instalment.
  if (k === "list" && ctx.type === "logic.loop") return <VarSelect value={str} onChange={onChange} want="list" label={label} required={required} />;
  const want = wantOfKey(k, ctx.parent);
  if (want) return <RefSelect value={str} onChange={(v) => onChange(v === undefined && required ? "" : v)} want={want} label={label} required={required} />;
  if (k === "link" && ctx.type === "notify.send") return <LinkInput value={str} onChange={(v) => onChange(v === "" ? undefined : v)} label={label} />;
  if (k === "table_id" || k === "row_table_id") return <TablePicker value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  if (k === "list_id") return <ListPicker value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  if (k === "template_id") return <TemplatePicker value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  if (k === "form_id") return <FormPicker value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  if (k === "connection_id") return <ConnectionPicker value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  if (k === "column" && looksUpByColumn(ctx.type)) return <SheetColumnSelect parent={ctx.parent} value={str} onChange={(v) => onChange(v || undefined)} label={label} disabled={ro} />;
  if (k === "column" || k === "key_column") return <ColumnPicker tableId={text(ctx.parent.table_id)} value={str} onChange={(v) => onChange(v || undefined)} label={label} dates={ctx.type === "trigger.date_offset"} disabled={ro} />;
  if (k === "user_id") return <PersonPicker value={str} onChange={(v) => onChange(v || undefined)} label={label} />;
  if (k === "assignee_id") return <PersonOrVariable value={str} onChange={onChange} label={label} />;
  if (k === "operation" && ctx.type === "operation.call") return <OperationPicker value={str} onChange={onChange} />;
  if (k === "code") return <VarInput value={str} onChange={onChange} multiline rows={10} mono noVars label={label} placeholder="return { ket_qua: input.so_tien * 2 };" />;
  if (k === "formula") return <FormulaInput value={str} onChange={onChange} label={label} />;
  const dk = dateKindOf(ctx.type, k, schema.format);
  if (dk) return <DateVarInput kind={dk} value={str} onChange={(v) => onChange(v === "" && !required ? undefined : v)} label={label} />;
  const long = ["body", "description", "message", "reason"].includes(k);
  return <VarInput value={str} onChange={(v) => onChange(v === "" && !required ? undefined : v)} multiline={long} rows={3} label={label} bracket={k === "formula"} noVars={NO_VARS.has(k)} placeholder={k === "at_time" || k === "time" ? "08:30" : undefined} />;
}

/** Triggers that see a row before and after a change: only there "the row already matched" means something. */
const ROW_BOTH = new Set(["trigger.row.updated", "trigger.row.changed"]);
const hasCondition = (c: unknown): boolean => {
  const o = asObj(c);
  return o.mode === "formula" ? text(o.formula).trim() !== "" : Array.isArray(o.rules) && o.rules.length > 0;
};

/**
 * The problems the publish check found in one step, sorted by where they belong: `fields` maps a top-level key of the config to one short
 * sentence about that field ("Chưa chọn bảng"); `rest` are the problems that point at no field (shown in the tab "Kiểm tra").
 */
export function splitIssues<I extends { path: string; code: string; message: string; reason?: "blank" | "pick" | "type" }>(type: string, schema: JsonSchema | null, issues: I[]): { fields: Record<string, string>; rows: Record<string, string>; rest: I[] } {
  const fields: Record<string, string> = {};
  const rows: Record<string, string> = {};
  const rest: I[] = [];
  for (const i of issues) {
    // A formula is checked while it is typed, under the box (FormulaInput): the server's second opinion on its syntax and references is not shown again.
    if (/(^|\.)formula$/.test(i.path) && ["formula_invalid", "variable_unknown_node", "variable_not_above"].includes(i.code)) continue;
    const rm = ROW_ISSUE.exec(i.path);
    if (rm) {
      // What is missing in a rule (no data chosen) is worked out from the rule itself (ruleProblem); only another complaint of the server is kept, in its own words.
      if (!(i.code === "config_invalid" && i.reason)) rows[`${rm[1]}.${rm[2]}`] ??= i.message;
      continue;
    }
    const k = i.path.split(".")[0] ?? "";
    const s = schema?.properties?.[k];
    if (!k || !s) { rest.push(i); continue; }
    if (fields[k]) continue;
    const label = labelOf(type, k).toLowerCase();
    const nested = i.path.includes(".");
    const choose = s.enum || /_id$/.test(k) || k === "column" || k === "key_column" || k === "operation";
    fields[k] = i.code === "config_invalid" && i.reason ? (i.reason === "type" ? `Sai kiểu ${label}` : nested ? `Chưa điền đủ ${label}` : `${choose || i.reason === "pick" ? "Chưa chọn" : "Chưa điền"} ${label}`) : i.message;
  }
  return { fields, rows, rest };
}

/** The fields of an object schema, each with its name; the discriminator of a union is skipped (the union draws it). `errors` (top level only) marks a field red with one line under it. */
export function ObjectFields({ schema, value, onChange, ctx, skip, errors }: { schema: JsonSchema; value: Obj; onChange: (v: Obj) => void; ctx: Ctx; skip?: string; errors?: Record<string, string> }) {
  const scopeRo = !!useScope()?.readOnly;
  const personalScope = useScope()?.automation?.kind === "personal";
  const props = Object.entries(schema.properties ?? {}).filter(([k]) => k !== skip && isShown(ctx.type, k, value));
  const req = new Set(schema.required ?? []);
  const set = (k: string, v: unknown) => {
    const next = { ...value };
    if (v === undefined) delete next[k];
    else next[k] = v;
    // With no condition left there is nothing to "already match": the flag goes back to its default.
    if (k === "condition" && !hasCondition(next.condition)) delete next.only_when_becomes_match;
    onChange(next);
  };
  const sent = sentenceOf(ctx.type, value);
  let drawn = false;
  return (
    <div className="flex flex-col gap-3">
      {props.map(([k, s]) => {
        // A step told as one sentence ("Chạy 3 ngày trước … lúc 08:30"): its boxes are drawn once, where the first of them would be.
        if (sent && sent.keys.has(k)) {
          if (drawn) return null;
          drawn = true;
          return <SentenceForm key="sentence" lines={sent.lines} value={value} set={set} readOnly={scopeRo} errors={errors} renderField={(x) => <FieldInput k={x} schema={schema.properties![x]!} value={value[x]} onChange={(v) => set(x, v)} ctx={{ ...ctx, parent: value }} required={req.has(x)} />} />;
        }
        // A Google Sheet step: the file and the tab are one block (the tab of the file), so `sheet_id` has no box of its own.
        if (isSheetType(ctx.type) && k === "source_id") return <SheetTarget key={k} value={value} onChange={onChange} errors={errors} />;
        if (isSheetType(ctx.type) && k === "sheet_id") return null;
        if (ctx.type === "trigger.date_offset" && k === "more") return <Field key={k} label={labelOf(ctx.type, k)} group><MoreMoments value={value[k]} onChange={(v) => set(k, Array.isArray(v) && v.length === 0 ? undefined : v)} readOnly={scopeRo} /></Field>;
        if (ctx.type === "notify.send" && k === "group") return <GroupFold key={k} schema={s} value={asObj(value[k])} onChange={(v) => set(k, v)} error={errors?.[k]} />;
        // "Tạo việc": the table and the row it hangs on go together in one fold, closed until used.
        if ((ctx.type === "task.create" || ctx.type === "task.apply_template") && k === "row_id") return null;
        // "Gửi thông báo": the thing to do is optional; its fields show once a kind is chosen.
        if (ctx.type === "notify.send" && k === "action") return <ActionFold key={k} schema={s} value={asObj(value[k])} onChange={(v) => set(k, v)} ctx={ctx} error={errors?.[k]} />;
        // The row of a recipient (the deal of the trigger) is told as one line, without a label of its own.
        if (ctx.type === "notify.send" && k === "row_id") {
          return (
            <div key={k} className="flex flex-col gap-1">
              <FieldInput k={k} schema={s} value={value[k]} onChange={(v) => set(k, v)} ctx={{ ...ctx, parent: value }} required={req.has(k)} />
              {errors?.[k] && <span role="alert" className="text-xs text-bad">{errors[k]}</span>}
            </div>
          );
        }
        // The row a task hangs on: one box, "Gắn vào" (the table follows from the row chosen).
        if ((ctx.type === "task.create" || ctx.type === "task.apply_template") && k === "row_table_id") {
          const need = req.has("row_id");
          return (
            <Field key={k} label={need ? "Áp cho" : "Gắn vào"} required={need} group>
              <RowAttach tableKey="row_table_id" value={value} onChange={onChange} label={need ? "Áp cho" : "Gắn vào"} required={need} error={errors?.row_id ?? errors?.row_table_id} />
            </Field>
          );
        }
        // Only an automation of Quản lý Deal can send a notice the people it names cannot switch off; a personal one does not show the switch (unless an old config still has it on, so it can be turned off).
        if (ctx.type === "notify.send" && k === "mandatory" && personalScope && value[k] !== true) return null;
        if (k === "only_when_becomes_match") {
          if (!ROW_BOTH.has(ctx.type) || !hasCondition(value.condition)) return null;
          return (
            <Field key={k} label="Nếu dòng đã khớp từ trước" group>
              <Segmented role="radio" label="Nếu dòng đã khớp từ trước" className="self-start" value={value[k] === true ? "once" : "again"} onChange={(x) => set(k, x === "once" ? true : undefined)} items={[{ value: "again", label: "Vẫn chạy", disabled: scopeRo }, { value: "once", label: "Không chạy lại", disabled: scopeRo }]} />
            </Field>
          );
        }
        if (k === "assignee_id" && s.type === "string") return <PersonOrVariable key={k} value={text(value[k])} onChange={(v) => set(k, v)} label={labelOf(ctx.type, k)} required={req.has(k)} />;
        if (isValueSpec(s)) return <ValueBox key={k} value={value[k]} onChange={(v) => set(k, v)} label={labelOf(ctx.type, k)} date={dateKindOf(ctx.type, k)} required={req.has(k)} error={errors?.[k]} />;
        const bare = s.type === "boolean" || ((s.oneOf ?? s.anyOf) && discriminator((s.oneOf ?? s.anyOf)!));
        const input = <FieldInput k={k} schema={s} value={value[k]} onChange={(v) => set(k, v)} ctx={{ ...ctx, parent: value }} required={req.has(k)} />;
        const vs = (s.oneOf ?? s.anyOf) as JsonSchema[] | undefined;
        const disc = vs ? discriminator(vs) : null;
        const consts = vs && disc ? vs.map((x) => x.properties![disc]!.const!) : [];
        const switchable = disc === "mode" && consts.includes("rules") && consts.includes("formula") && !scopeRo;
        const picked = text(asObj(value[k]).mode) || "rules";
        const action = switchable ? <button type="button" data-testid="union-switch" onClick={() => set(k, { mode: picked === "rules" ? "formula" : "rules", ...NEW_FOR[picked === "rules" ? "formula" : "rules"] })} className="text-xs font-medium text-primary hover:underline">{picked === "rules" ? "Dùng công thức" : "Dùng bộ lọc"}</button> : undefined;
        return bare && s.type === "boolean" ? <div key={k}>{input}</div> : (
          <Field key={k} label={labelOf(ctx.type, k)} required={req.has(k)} error={errors?.[k]} flag={!!errors?.[k]} action={action} group={!!bare || s.type === "array" || s.type === "object"}>
            {input}
          </Field>
        );
      })}
    </div>
  );
}

/** "Gắn việc cần xử lý (tuỳ chọn)": a fold; with no kind chosen there is no action at all (nothing is saved). */
function ActionFold({ schema, value, onChange, ctx, error }: { schema: JsonSchema; value: Obj; onChange: (v: unknown) => void; ctx: Ctx; error?: string }) {
  const ro = !!useScope()?.readOnly;
  const kinds = schema.properties?.object_type?.enum ?? [];
  const chosen = text(value.object_type);
  return (
    <FoldGroup title="Gắn việc cần xử lý (tuỳ chọn)" startOpen={chosen !== "" || !!error}>
      <Field label="Loại việc">
        <Select value={chosen} onChange={(e) => onChange(e.target.value === "" ? undefined : { ...value, object_type: e.target.value })} aria-label="Loại việc" disabled={ro}>
          <option value="">Không gắn</option>
          {kinds.map((e) => <option key={e} value={e}>{enumLabel(e)}</option>)}
        </Select>
      </Field>
      {chosen !== "" && isShown(ctx.type, "object_id", value) && (
        <Field label={labelOf(ctx.type, "object_id")} required error={error} flag={!!error}>
          <FieldInput k="object_id" schema={schema.properties!.object_id!} value={value.object_id} onChange={(v) => onChange({ ...value, object_id: v })} ctx={{ ...ctx, parent: value }} required />
        </Field>
      )}
    </FoldGroup>
  );
}

/** "Gộp khi nhiều thông báo (tuỳ chọn)": a fold; closed and empty means no grouping is saved. `{count}` shows as a chip. */
function GroupFold({ schema, value, onChange, error }: { schema: JsonSchema; value: Obj; onChange: (v: unknown) => void; error?: string }) {
  void schema;
  const ro = !!useScope()?.readOnly;
  const OVER = 50;
  const put = (k: string, v: unknown) => {
    const next: Obj = { ...value, over: value.over ?? OVER };
    if (v === undefined || v === "") delete next[k];
    else next[k] = v;
    onChange(next.title === undefined && next.body === undefined && (k !== "over" || next.over === OVER) ? undefined : next);
  };
  const lines: Line[] = [["Gộp khi nhiều hơn", { slot: "number", key: "over", label: "Số thông báo", min: 1, max: 1000 }, "thông báo"]];
  return (
    <FoldGroup title="Gộp khi nhiều thông báo (tuỳ chọn)" startOpen={Object.keys(value).length > 0 || !!error}>
      <SentenceForm lines={lines} value={{ over: value.over ?? OVER }} set={put} readOnly={ro} errors={undefined} renderField={() => null} />
      <Field label="Tiêu đề gộp" error={error} flag={!!error}>
        <VarInput value={text(value.title)} onChange={(v) => put("title", v)} label="Tiêu đề gộp" counts />
      </Field>
      <Field label="Nội dung gộp">
        <VarInput value={text(value.body)} onChange={(v) => put("body", v)} label="Nội dung gộp" multiline rows={3} counts />
      </Field>
    </FoldGroup>
  );
}

/** A link of a notice: a path to the page of the Deals table is told as a name; the raw path shows only once the person asks to change it or typed their own. */
function LinkInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const ro = !!useScope()?.readOnly;
  const [raw, setRaw] = useState(false);
  if (DEAL_LINK.test(value) && !raw) {
    return (
      <div className="flex items-center gap-2 text-sm" data-testid="link-line" aria-label={label}>
        <span className="rounded-full border border-primary-border bg-primary-soft px-2 text-xs leading-[18px] text-primary">Trang Quản lý Deal</span>
        {!ro && <button type="button" onClick={() => setRaw(true)} data-testid="link-change" className="text-xs font-medium text-primary hover:underline">Đổi</button>}
      </div>
    );
  }
  return <VarInput value={value} onChange={onChange} label={label} />;
}

/** A fold with a title: the fields inside show when it is open. */
function FoldGroup({ title, startOpen, children }: { title: string; startOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="flex flex-col gap-3" data-testid="fold-group">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 self-start text-xs font-medium text-muted-foreground hover:text-primary">
        <ChevronDown size={13} aria-hidden className={cn(!open && "-rotate-90")} />
        {title}
      </button>
      {open && children}
    </div>
  );
}

/** A choice between shapes by a constant key (`mode`: bộ lọc / công thức; `kind`: kind of recipient). */
function UnionInput({ schema, variants, value, onChange, ctx, label, required }: { required?: boolean; schema: JsonSchema; variants: JsonSchema[]; value: unknown; onChange: (v: unknown) => void; ctx: Ctx; label: string }) {
  void schema;
  const disc = discriminator(variants)!;
  const cur = asObj(value);
  const consts = variants.map((v) => v.properties![disc]!.const!);
  const picked = text(cur[disc]) || (consts[0] ?? "");
  const variant = variants[consts.indexOf(picked)] ?? variants[0]!;
  const choose = (c: string) => onChange({ [disc]: c, ...(disc === "mode" ? NEW_FOR[c] : {}) });
  const scope = useScope();
  const cornerSwitch = disc === "mode" && consts.includes("rules") && consts.includes("formula");
  if (cornerSwitch) {
    return (
      <div className="flex flex-col gap-2" data-testid={`union-${disc}`}>
        <RulesOrFields variant={variant} disc={disc} value={{ ...cur, [disc]: picked }} onChange={onChange} ctx={ctx} required={required} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid={`union-${disc}`}>
      {consts.length <= 3 ? (
        <Segmented role="radio" label={label} className="self-start" value={picked} onChange={choose} items={consts.map((c) => ({ value: c, label: enumLabel(c), disabled: !!scope?.readOnly }))} />
      ) : (
        <Select value={picked} onChange={(e) => choose(e.target.value)} aria-label={label} disabled={!!scope?.readOnly}>
          {consts.map((c) => <option key={c} value={c}>{enumLabel(c)}</option>)}
        </Select>
      )}
      <RulesOrFields variant={variant} disc={disc} value={{ ...cur, [disc]: picked }} onChange={onChange} ctx={ctx} />
    </div>
  );
}

function RulesOrFields({ variant, disc, value, onChange, ctx, required }: { required?: boolean; variant: JsonSchema; disc: string; value: Obj; onChange: (v: Obj | undefined) => void; ctx: Ctx }) {
  const props = variant.properties ?? {};
  if (disc === "mode" && "rules" in props) return <RulesInput value={value} onChange={onChange} required={required} />;
  return <ObjectFields schema={variant} value={value} onChange={onChange} ctx={ctx} skip={disc} />;
}

const NO_ROWS: Record<string, string> = {};
/** Problems of single rules, by "<row>.<left|right>", for the rule list below them (set by ConfigForm from the check of the step). */
const RowIssuesContext = createContext<Record<string, string>>({});
const ROW_ISSUE = /(?:^|\.)rules\.(\d+)\.(left|right)$/;
/**
 * The one problem of a rule, if any. "Missing" is worked out at once from the rule itself: no data chosen (the server rejects an empty left; it takes an empty
 * right for any comparison, so that is never a problem). Any other complaint of the last check (a column that is gone, a wrong form) is shown in the server's words,
 * and only while the rule is as it was when checked (`stale`).
 */
export function ruleProblem(rule: { left?: unknown }, server: string | undefined, stale: boolean): string | undefined {
  if (text(rule.left).trim() === "") return "Chưa chọn dữ liệu";
  return stale ? undefined : server;
}
/** A way to leave a card that does not count as "outside": what the pickers draw in a portal. */
const PORTAL = "[data-radix-popper-content-wrapper], [role=listbox], [role=menu], [role=dialog]";
const rowSentence = (r: Obj, match: string, flow: Flow, lk: Lookups, brief: boolean): string => plain(conditionSegs({ mode: "rules", match, rules: [r] }, flow, lk, true, brief));

/**
 * The rule list of a condition, as cards: each rule is a thin card; only one is open to edit (Chọn dữ liệu, so sánh, Giá trị stacked), the others
 * read as one sentence ("Giá trị từ 500 triệu"). Between two cards "và ▾" / "hoặc ▾" sets how they join (one setting for the block). A problem
 * shows on a card only after it was left; the card being filled in stays calm.
 */
function RulesInput({ value, onChange, required }: { value: Obj; onChange: (v: Obj | undefined) => void; required?: boolean }) {
  const scope = useScope();
  const items = useScopeItems(scope);
  // What the left side stands for (a select, a date, a person, a number...) decides which comparisons are offered and how the right side is entered.
  const kindOf = (left: unknown) => { const ref = refOf(text(left)); return ref ? kindOfRef(items, ref.nodeId, ref.path) : TEXT_KIND; };
  const ro = !!scope?.readOnly;
  const rowIssues = useContext(RowIssuesContext);
  const rules = (Array.isArray(value.rules) ? value.rules : []) as Obj[];
  const emptyAtStart = !!required && rules.length === 1 && text(rules[0]!.left).trim() === "";
  const [open, setOpen] = useState<number | null>(emptyAtStart ? 0 : null);
  // The card that has not been left since it was made (or opened empty): no problem is shown on it yet.
  const [fresh, setFresh] = useState<number | null>(emptyAtStart ? 0 : null);
  const box = useRef<HTMLDivElement>(null);
  // Rules changed since the last check: the server's complaint about them is old news. A new check (new `rowIssues`) clears the list.
  const [changed, setChanged] = useState<{ of: Record<string, string>; rows: number[] | "all" }>({ of: rowIssues, rows: [] });
  if (changed.of !== rowIssues) setChanged({ of: rowIssues, rows: [] });
  const isStale = (i: number) => changed.rows === "all" || changed.rows.includes(i);
  const markChanged = (i: number | "all") => setChanged((c) => ({ of: c.of, rows: i === "all" || c.rows === "all" ? "all" : c.rows.includes(i) ? c.rows : [...c.rows, i] }));
  const setRules = (r: Obj[]) => onChange({ ...value, rules: r });
  const patchRule = (i: number, p: Obj) => { markChanged(i); setRules(rules.map((x, j) => (j === i ? { ...x, ...p } : x))); };
  const any = text(value.match) === "any";
  const close = () => { setOpen(null); setFresh(null); };

  useEffect(() => {
    if (open === null) return;
    const down = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (!el || box.current?.contains(el) || el.closest(PORTAL)) return;
      close();
    };
    const esc = (e: KeyboardEvent) => {
      // Esc folds the open card (focus may have fallen to the page when the card changed); a picker in a portal handles its own Esc.
      const el = e.target as Element | null;
      if (e.key !== "Escape" || el?.closest(PORTAL)) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      close();
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", esc, true); };
  }, [open]);

  const openCard = (i: number) => { if (ro) return; setOpen(i); setFresh((f) => (f === i ? f : null)); };
  const removeRow = (i: number) => {
    // The last row of a condition that may be left out goes away with the whole condition; a required one is only blanked.
    markChanged("all");
    if (rules.length > 1) {
      setRules(rules.filter((_, j) => j !== i));
      setOpen((o) => (o === null || o === i ? null : o > i ? o - 1 : o));
      setFresh((f) => (f === null || f === i ? null : f > i ? f - 1 : f));
    } else if (required) {
      setRules([{ left: "", op: "eq", right: "" }]);
      setOpen(0);
      setFresh(0);
    } else {
      onChange(undefined);
      close();
    }
  };
  const add = () => {
    // A card still blank is the one to fill in: a second blank card would only stack up red "Chưa chọn dữ liệu" lines.
    const last = rules.length - 1;
    const at = last >= 0 && text(rules[last]!.left).trim() === "" ? last : rules.length;
    if (at === rules.length) setRules([...rules, { left: "", op: "eq", right: "" }]);
    setOpen(at);
    setFresh(at);
    requestAnimationFrame(() => {
      const card = box.current?.querySelectorAll<HTMLElement>('[data-testid="rule"]')[at];
      card?.scrollIntoView({ block: "nearest" });
      card?.querySelector<HTMLElement>('[data-testid="var-pick-field"]')?.focus();
    });
  };
  const lastRequired = !!required && rules.length === 1;
  const del = (i: number) => (
    <Button variant="ghost" className="!min-h-9 !px-1.5" aria-label={lastRequired ? "Xoá trắng điều kiện" : "Xoá điều kiện"} title={lastRequired ? "Xoá trắng" : "Xoá điều kiện"} data-testid="rule-remove" onClick={(e) => { e.stopPropagation(); removeRow(i); }}><Trash2 size={15} aria-hidden /></Button>
  );
  const join = any ? "hoặc" : "và";
  return (
    <div
      ref={box}
      className="flex flex-col gap-1.5"
    >
      {rules.map((r, i) => {
        const isOpen = open === i && !ro;
        const kind = kindOf(r.left);
        const op = text(r.op) || "eq";
        const entry = entryOf(kind, op);
        const emptyLeft = text(r.left).trim() === "";
        // A card still being filled in (new, or opened empty) says nothing; any other card shows its problem, open or not.
        const problem = i === fresh ? undefined : ruleProblem(r, rowIssues[`${i}.left`] ?? rowIssues[`${i}.right`], isStale(i));
        const bad = !!problem;
        return (
          <div key={i} className="flex flex-col gap-1.5">
            {i > 0 && (
              ro ? <span className="px-0.5 text-xs font-medium text-faint">{join}</span> : (
                <Menu align="start" trigger={<button type="button" data-testid="rule-join" className="inline-flex items-center gap-0.5 self-start rounded-md px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-primary-soft">{join} <ChevronDown size={12} aria-hidden /></button>}>
                  <MenuItem data-testid="join-all" onSelect={() => onChange({ ...value, match: "all" })}>và: mọi điều kiện đều đúng</MenuItem>
                  <MenuItem data-testid="join-any" onSelect={() => onChange({ ...value, match: "any" })}>hoặc: chỉ cần một điều kiện đúng</MenuItem>
                </Menu>
              )
            )}
            <div data-testid="rule" data-open={isOpen || undefined} className={cn("rounded-[12px] border bg-card", bad ? "border-bad" : "border-border-soft", isOpen ? "flex flex-col gap-2 p-2" : !ro && "hover:border-primary-border")}>
              {isOpen ? (
                <>
                  <div className="flex items-start gap-1.5">
                    <div className="min-w-0 flex-1"><VarPicker variant="field" value={text(r.left)} onPick={(n, p) => { const next = kindOfRef(items, n, p); patchRule(i, { left: `{${n}.${p}}`, ...(sameKind(kind, next) ? {} : { op: keepOp(next, op), right: "" }) }); }} />{problem && <span role="alert" className="mt-1 block text-xs text-bad">{problem}</span>}</div>
                    {del(i)}
                  </div>
                  <div className="flex items-start gap-2">
                    <Menu align="start" trigger={<button type="button" data-testid="rule-op" aria-label={`So sánh của điều kiện ${i + 1}`} className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-sm font-medium text-primary hover:bg-primary-soft">{ENUM_LABELS[op]} <ChevronDown size={13} aria-hidden /></button>}>
                      {opsOf(kind, op).map((o) => <MenuCheckItem key={o} checked={op === o} data-testid={`op-${o}`} onSelect={() => patchRule(i, { op: o, ...(entryOf(kind, o) === entry ? {} : { right: "" }) })}>{ENUM_LABELS[o]}</MenuCheckItem>)}
                    </Menu>
                    {entry !== "none" && <div className="min-w-0 flex-1"><TypedValue key={`${kind.kind}-${entry}`} kind={kind} entry={entry} value={text(r.right)} onChange={(x) => patchRule(i, { right: x })} label={`Giá trị so sánh của điều kiện ${i + 1}`} /></div>}
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-1 pl-3 pr-1">
                  <div
                    role={ro ? undefined : "button"}
                    tabIndex={ro ? undefined : 0}
                    data-testid="rule-summary"
                    title={emptyLeft || !scope ? undefined : rowSentence(r, any ? "any" : "all", scope.flow, scope.lk, false)}
                    onClick={() => openCard(i)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openCard(i); } }}
                    className={cn("min-w-0 flex-1 py-2 text-sm [overflow-wrap:anywhere]", !ro && "cursor-pointer")}
                  >
                    <span className={cn("line-clamp-2", emptyLeft && "text-faint")}>{emptyLeft || !scope ? "Chưa chọn dữ liệu" : rowSentence(r, any ? "any" : "all", scope.flow, scope.lk, true)}</span>
                    {bad && !emptyLeft && <span role="alert" className="mt-0.5 block text-xs text-bad">{problem}</span>}
                  </div>
                  {!ro && del(i)}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {!ro && <div><Button variant="ghost" className="!px-2 text-primary" onClick={add}><Plus size={14} aria-hidden /> Thêm điều kiện</Button></div>}
    </div>
  );
}

const ITEM_DEFAULT = (k: string): unknown => (k === "rules" ? { left: "", op: "eq", right: "" } : k === "variables" ? { name: "", value: { mode: "fixed", value: "" } } : k === "recipients" ? { kind: "manager" } : k === "more" ? { direction: "before", amount: 1, unit: "day" } : {});
/** A list: strings from a fixed set are ticked, objects are rows with add and remove. */
function ArrayInput({ k, schema, value, onChange, ctx, label }: { k: string; schema: JsonSchema; value: unknown; onChange: (v: unknown) => void; ctx: Ctx; label: string }) {
  const scope = useScope();
  const ro = !!scope?.readOnly;
  const items = Array.isArray(value) ? (value as unknown[]) : [];
  const item = schema.items ?? {};
  if (item.enum) {
    const cur = new Set(items.map(String));
    return (
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {item.enum.map((e) => (
          <label key={e} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs has-[:checked]:border-primary-border has-[:checked]:bg-primary-soft has-[:checked]:text-primary">
            <input type="checkbox" className="sr-only" checked={cur.has(e)} disabled={ro} onChange={() => { const n = new Set(cur); if (n.has(e)) n.delete(e); else n.add(e); onChange([...n]); }} />
            {enumLabel(e)}
          </label>
        ))}
      </div>
    );
  }
  if (k === "columns") return <ColumnsInput tableId={text(ctx.parent.table_id)} value={items.map(String)} onChange={(v) => onChange(v.length ? v : undefined)} />;
  const set = (i: number, v: unknown) => onChange(items.map((x, j) => (j === i ? v : x)));
  const onlyPair = item.type === "object" && Object.keys(item.properties ?? {}).length === 2 && Object.values(item.properties ?? {}).every((p) => p.type === "string");
  return (
    <div className="flex flex-col gap-2" data-testid={`list-${k}`}>
      {items.map((it, i) => (
        <div key={i} className="flex items-start gap-2 rounded-[10px] border border-border-soft bg-muted/40 p-2">
          <div className={onlyPair ? "min-w-0 flex-1" : "min-w-0 flex-1"}>
            {item.type === "object" || item.oneOf ? (
              <FieldInput k={`${k}[]`} schema={item} value={it} onChange={(v) => set(i, v)} ctx={{ ...ctx, parent: asObj(it) }} required />
            ) : (
              <VarInput value={text(it)} onChange={(v) => set(i, v)} label={`${label} ${i + 1}`} />
            )}
          </div>
          {!ro && <Button variant="ghost" className="!px-2" aria-label={`Xoá ${label} ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden /></Button>}
        </div>
      ))}
      {!ro && (schema.maxItems === undefined || items.length < schema.maxItems) && (
        <div><Button variant="secondary" onClick={() => onChange([...items, ITEM_DEFAULT(k)])} data-testid={`add-${k}`}><Plus size={14} aria-hidden /> Thêm</Button></div>
      )}
    </div>
  );
}

/** The columns a trigger watches: ticks from the columns of its table. */
function ColumnsInput({ tableId, value, onChange }: { tableId: string; value: string[]; onChange: (v: string[]) => void }) {
  const cols = useColumnsOf(tableId);
  const scope = useScope();
  if (!tableId) return <p className="text-xs text-muted-foreground">Chọn bảng trước.</p>;
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cột phải đổi">
      {cols.map((c) => (
        <label key={c.key} className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-border bg-card px-2.5 text-xs has-[:checked]:border-primary-border has-[:checked]:bg-primary-soft has-[:checked]:text-primary">
          <input type="checkbox" className="sr-only" checked={value.includes(c.key)} disabled={!!scope?.readOnly} onChange={() => onChange(value.includes(c.key) ? value.filter((x) => x !== c.key) : [...value, c.key])} />
          {c.name}
        </label>
      ))}
      {value.length === 0 && <span className="self-center text-xs text-muted-foreground">Mọi cột</span>}
    </div>
  );
}
const useColumnsOf = (tableId: string) => (useTableColumns(tableId || null).data ?? []);

/** Values of the columns of a row: one line per column, the value takes variables. */
function ValuesInput({ value, onChange, tableId }: { value: Obj; onChange: (v: Obj) => void; tableId: string }) {
  const cols = useColumnsOf(tableId);
  const scope = useScope();
  const ro = !!scope?.readOnly;
  const entries = Object.entries(value);
  const [adding, setAdding] = useState("");
  const free = cols.filter((c) => !(c.key in value));
  return (
    <div className="flex flex-col gap-2" data-testid="values">
      {!tableId && <p className="text-xs text-muted-foreground">Chọn bảng trước.</p>}
      {entries.map(([k, v]) => (
        <div key={k} className="rounded-[10px] border border-border-soft bg-muted/40 p-2">
          <ValueBox
            value={v}
            onChange={(x) => onChange({ ...value, [k]: x })}
            title={cols.find((c) => c.key === k)?.name ?? k}
            label={`Giá trị cột ${cols.find((c) => c.key === k)?.name ?? k}`}
            date={dateKindOfColumn((cols.find((c) => c.key === k) as { type?: string } | undefined)?.type)}
            kind={kindOfColumn(cols.find((c) => c.key === k))}
            head={!ro && <Button variant="ghost" className="!min-h-6 !px-1" aria-label={`Bỏ cột ${cols.find((c) => c.key === k)?.name ?? k}`} onClick={() => { const n = { ...value }; delete n[k]; onChange(n); }}><Trash2 size={14} aria-hidden /></Button>}
          />
        </div>
      ))}
      {!ro && tableId && (
        <Select searchable value={adding} onChange={(e) => { if (e.target.value) { onChange({ ...value, [e.target.value]: "" }); setAdding(""); } }} aria-label="Thêm cột">
          <option value="">Thêm cột</option>
          {free.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
        </Select>
      )}
    </div>
  );
}

/** A free object (key and value rows) for a field that has no fixed keys. */
function KeyValueInput({ value, onChange }: { value: Obj; onChange: (v: Obj) => void }) {
  const scope = useScope();
  const ro = !!scope?.readOnly;
  const entries = Object.entries(value);
  return (
    <div className="flex flex-col gap-2">
      {entries.map(([k, v], i) => (
        <div key={i} className="flex flex-col gap-1.5 rounded-[10px] border border-border-soft bg-muted/40 p-2">
          <Input value={k} disabled={ro} aria-label="Tên trường" placeholder="Tên trường" className="!min-h-9 !text-[13px]" onChange={(e) => { const n: Obj = {}; entries.forEach(([kk, vv], j) => { n[j === i ? e.target.value : kk] = vv; }); onChange(n); }} />
          <VarInput value={text(v)} onChange={(x) => onChange({ ...value, [k]: x })} label={`Giá trị của ${k || "trường"}`} />
        </div>
      ))}
      {!ro && <div><Button variant="secondary" onClick={() => onChange({ ...value, [`truong_${entries.length + 1}`]: "" })}><Plus size={14} aria-hidden /> Thêm trường</Button></div>}
    </div>
  );
}

/** A value of any shape: a plain value is typed in the field (it may hold variables); a JSON body is typed as JSON text and saved as JSON when it parses. */
function JsonInput({ value, onChange, label, json }: { value: unknown; onChange: (v: unknown) => void; label: string; json?: boolean }) {
  const scope = useScope();
  const isShape = typeof value === "object" && value !== null;
  const shown = typeof value === "string" ? value : value === undefined ? "" : isShape ? JSON.stringify(value, null, 2) : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  const cur = draft ?? shown;
  if (!json && !isShape) {
    return <VarInput value={cur} onChange={(v) => onChange(v === "" ? undefined : /^-?\d+(\.\d+)?$/.test(v) && v.length < 16 ? Number(v) : v)} label={label} placeholder="Nhập giá trị" />;
  }
  return (
    <div className="flex flex-col gap-1">
      <Textarea value={cur} rows={5} disabled={!!scope?.readOnly} aria-label={label} className="!text-[12px] font-mono" placeholder='{"ten": "giá trị"}' onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return;
          const t = draft.trim();
          if (!t) onChange(undefined);
          else { try { onChange(JSON.parse(t)); } catch { onChange(draft); } }
          setDraft(null);
        }} />
    </div>
  );
}

/** A person: picked from the list (the box under the label), or data of an earlier step (the "{ }" at the corner of the label switches; the person icon goes back). */
function PersonOrVariable({ value, onChange, label, required }: { value: string; onChange: (v: unknown) => void; label: string; required?: boolean }) {
  const ro = !!useScope()?.readOnly;
  const isVar = value.includes("{");
  const [mode, setMode] = useState<"pick" | "var">(isVar ? "var" : "pick");
  const toVar = mode === "var";
  return (
    <div className="flex flex-col gap-1" data-testid="person-or-var">
      <FieldHead
        title={label}
        required={required}
        corner={ro ? undefined : toVar
          ? { label: "Chọn người từ danh sách", testid: "person-pick", onClick: () => { setMode("pick"); if (isVar) onChange(undefined); }, children: <UserRound size={14} aria-hidden /> }
          : { label: "Dùng dữ liệu của bước trước", testid: "person-var", onClick: () => setMode("var"), children: "{ }", mono: true }}
      />
      {toVar ? <VarInput value={value} onChange={(v) => onChange(v || undefined)} label={label} /> : <PersonPicker value={isVar ? "" : value} onChange={(v) => onChange(v || undefined)} label={label} />}
    </div>
  );
}

function OperationPicker({ value, onChange }: { value: string; onChange: (v: unknown) => void }) {
  const cat = useCatalog();
  const scope = useScope();
  const ops = (cat.data?.operations ?? []).map((o) => ({ name: o.name, info: opInfo(o.name, cat.data) })).filter((o) => o.info);
  const groups = [...new Set(ops.map((o) => o.info!.group))].sort();
  const cur = ops.find((o) => o.name === value);
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value || undefined)} aria-label="Thao tác" disabled={!!scope?.readOnly}>
      <option value="">Chọn</option>
      {value && !cur && <option value={value}>{cat.isLoading ? "…" : "Thao tác không còn"}</option>}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {ops.filter((o) => o.info!.group === g).map((o) => <option key={o.name} value={o.name}>{o.info!.title}</option>)}
        </optgroup>
      ))}
    </Select>
  );
}
function OperationInput({ value, onChange, operation }: { value: Obj; onChange: (v: Obj) => void; operation: string }) {
  const d = useOperationDetail(operation || null);
  if (!operation) return <p className="text-xs text-muted-foreground">Chọn thao tác trước.</p>;
  const schema = d.data?.input_schema;
  if (!schema?.properties) return <JsonInput value={value} onChange={(v) => onChange(asObj(v))} label="Dữ liệu vào (JSON)" />;
  return <ObjectFields schema={schema} value={value} onChange={onChange} ctx={{ type: "operation.input", root: value, parent: value }} />;
}

/** The form of a node, built from the JSON Schema of its config: the fields in the order the schema lists them. */
export function ConfigForm({ type, schema, config, onChange, errors, rows }: { type: string; schema: JsonSchema | null; config: Obj; onChange: (c: Obj) => void; errors?: Record<string, string>; rows?: Record<string, string> }) {
  if (!schema?.properties || Object.keys(schema.properties).length === 0) return <p className="text-sm text-muted-foreground">Bước này không có gì để cấu hình.</p>;
  return <RowIssuesContext.Provider value={rows ?? NO_ROWS}><ObjectFields schema={schema} value={config} onChange={onChange} ctx={{ type, root: config, parent: config }} errors={errors} /></RowIssuesContext.Provider>;
}
