import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Braces, BookOpen, Sigma } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { formulaFunctions, previewFormula } from "@/lib/datahub/api";
import { RESULT_TYPES } from "@/lib/datahub/column-config";
import { FormulaBox, type FormulaBoxHandle } from "@/components/formula-box";
import { FORMULA_SAMPLES, fillSample, previewText, sampleReady, suggest, type FnInfo, type Sample, type SampleSlot } from "@/lib/datahub/formula-assist";
import { nameKey } from "@/lib/datahub/cells";
import type { Column, TableDetail } from "@/lib/datahub/types";
import { cn } from "@/lib/utils";
import { useFormulaScope } from "./formula-scope";

const useDebounced = <T,>(value: T, ms: number): T => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

/**
 * The formula box (design module2 section 6.3). Suggestions for functions and `[names]` while typing, the syntax of the function the caret is
 * in, the errors the server finds (underlined where they are), the first five rows as a preview, a picker for references and the library of
 * sample formulas. The server checks and computes; this only shows what it answers.
 */
export function FormulaEditor({ table, column, value, onChange, resultType, onResultType, error, id }: { table: TableDetail; column?: Column; value: string; onChange: (v: string) => void; resultType: string; onResultType: (v: string) => void; error?: string | null; id: string }) {
  const { scope, ensure, columnsOf } = useFormulaScope(table, column?.key);
  const fq = useQuery({ queryKey: ["dh-formula-functions"], queryFn: formulaFunctions, staleTime: Infinity });
  const fns: FnInfo[] = useMemo(() => fq.data?.functions ?? [], [fq.data]);
  const box = useRef<FormulaBoxHandle>(null);
  const suggestAt = useCallback((text: string, caret: number) => suggest(text, caret, scope, fns), [scope, fns]);

  const sent = value.startsWith("=") ? value : `=${value}`;
  const offset = value.startsWith("=") ? 0 : 1;
  const debounced = useDebounced(sent, 500);
  const pq = useQuery({
    queryKey: ["dh-formula-preview", table.id, debounced, resultType, column?.key ?? null],
    queryFn: () => previewFormula(table.id, { formula: debounced, ...(resultType ? { result_type: resultType } : {}), ...(column ? { column: column.key } : {}) }),
    enabled: debounced.trim().length > 1,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 0,
  });
  const fresh = pq.data && debounced === sent;
  const issues = useMemo(() => (fresh && pq.data && !pq.data.ok ? pq.data.errors : []), [fresh, pq.data]);
  const insert = (text: string) => box.current?.insert(text);

  const resultLabel = RESULT_TYPES.find((r) => r.value === (pq.data?.result_type ?? ""))?.label;

  return (
    <div className="flex flex-col gap-2" data-field="formula">
      <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Công cụ công thức">
        <FunctionPicker fns={fns} loading={fq.isLoading} onPick={(f) => insert(f.max_args === 0 ? `${f.name}()` : `${f.name}(`)} />
        <RefPicker table={table} scope={scope} ensure={ensure} columnsOf={columnsOf} onInsert={insert} />
        <SamplePicker table={table} scope={scope} ensure={ensure} columnsOf={columnsOf} hasFormula={value.trim().replace(/^=/, "") !== ""} onUse={(f) => box.current?.replace(f)} />
      </div>

      <FormulaBox
        ref={box}
        id={id}
        value={value}
        onChange={onChange}
        fns={fns}
        suggest={suggestAt}
        onNeeds={ensure}
        issues={issues}
        offset={offset}
        error={error}
        placeholder={'=IF([Doanh thu] > 1000000000, "Trên 1 tỷ", "Dưới 1 tỷ")'}
        emptyPrefix="="
        help="Bắt đầu bằng dấu =. Gõ [ để chọn cột, bảng hoặc datahub; gõ tên hàm để xem gợi ý."
      />

      <div className="flex flex-col gap-3 rounded-lg border border-border-soft bg-muted/50 p-3.5 text-[13px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[12px] font-semibold"><span aria-hidden className="size-2 rounded-full bg-ok" />Xem trước 5 dòng đầu</span>
          <label className="flex items-center gap-2 text-xs">
            <span>Kiểu kết quả</span>
            <Select aria-label="Kiểu kết quả" value={resultType} onChange={(e) => onResultType(e.target.value)} className="!w-auto">
              <option value="">Tự nhận biết{resultLabel && !resultType ? ` (${resultLabel})` : ""}</option>
              {RESULT_TYPES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </label>
        </div>
        {debounced.trim().length <= 1 ? (
          <p className="text-muted-foreground">Nhập công thức để xem kết quả.</p>
        ) : pq.isLoading || (pq.isFetching && !fresh) ? (
          <div className="flex flex-col gap-1">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-6" />)}</div>
        ) : pq.error ? (
          <p role="alert" className="text-bad">Chưa xem trước được lúc này. Công thức vẫn được kiểm tra khi lưu.</p>
        ) : pq.data && !pq.data.ok ? (
          <p className="text-muted-foreground">Công thức chưa đúng nên chưa có kết quả. Sửa theo lỗi ở trên.</p>
        ) : pq.data && pq.data.rows.length === 0 ? (
          <p className="text-muted-foreground">Bảng chưa có dòng nào nên chưa xem trước được.</p>
        ) : pq.data ? (
          <table className="w-full text-left">
            <caption className="sr-only">Kết quả trên 5 dòng đầu</caption>
            <thead className="text-xs text-muted-foreground">
              <tr><th scope="col" className="w-20 py-1 font-medium">Dòng</th><th scope="col" className="py-1 font-medium">Kết quả</th></tr>
            </thead>
            <tbody>
              {pq.data.rows.map((r) => (
                <tr key={r.row_id} className="border-t border-border">
                  <td className="py-1 pr-2">#{r.row_no}</td>
                  <td className={cn("py-1 [overflow-wrap:anywhere]", r.error ? "text-bad" : ["number", "percent"].includes(pq.data!.result_type ?? "") && "text-right")}>
                    {r.error ? `${r.error}. ${r.error_message ?? ""}` : previewText(pq.data!.result_type, r.value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {pq.data?.ok && pq.data.reads.tables.length > 0 && <p className="text-xs text-muted-foreground">Đọc dữ liệu từ bảng: {pq.data.reads.tables.join(", ")}. Cột này do máy chủ tính lại khi dữ liệu nguồn đổi.</p>}
      </div>
    </div>
  );
}

// ---- insert a function --------------------------------------------------------------------------------------------------------------

function FunctionPicker({ fns, loading, onPick }: { fns: FnInfo[]; loading: boolean; onPick: (f: FnInfo) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const n = nameKey(q);
    return n ? fns.filter((f) => nameKey(f.name).includes(n) || nameKey(f.description).includes(n)) : fns;
  }, [fns, q]);
  const groups = [...new Set(shown.map((f) => f.group))];
  return (
    <Popover label="Chèn hàm" fixedSide open={open} onOpenChange={setOpen} width="w-[30rem]" trigger={<Button variant="secondary"><Sigma size={16} aria-hidden /> Chèn hàm</Button>}>
      <Input aria-label="Tìm hàm" placeholder="Tìm hàm theo tên hoặc việc cần làm" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      <div className="contain-scroll-y mt-2 max-h-72 overflow-y-auto">
        {loading && <Skeleton className="h-24" />}
        {!loading && shown.length === 0 && <p className="px-2 py-3 text-muted-foreground">Không có hàm nào khớp.</p>}
        {groups.map((g) => (
          <div key={g} className="mb-2">
            <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{g}</p>
            {shown.filter((f) => f.group === g).map((f) => (
              <button key={f.name} type="button" onClick={() => { onPick(f); setOpen(false); setQ(""); }} className="flex min-h-11 w-full flex-col items-start justify-center rounded px-2 py-1 text-left hover:bg-muted sm:min-h-9">
                <span className="font-medium [overflow-wrap:anywhere]">{f.syntax}</span>
                <span className="text-xs text-muted-foreground">{f.description}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </Popover>
  );
}

// ---- insert a reference -------------------------------------------------------------------------------------------------------------

type Scope = ReturnType<typeof useFormulaScope>["scope"];
interface PickerProps {
  table: TableDetail;
  scope: Scope;
  ensure: (tableId: string) => void;
  columnsOf: (tableId: string) => Column[] | null;
}

function RefPicker({ table, scope, ensure, columnsOf, onInsert }: PickerProps & { onInsert: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const all = [scope.datahub, ...scope.others];
  const [dhId, setDhId] = useState(scope.datahub.id);
  const dh = all.find((d) => d.id === dhId) ?? scope.datahub;
  const [tableId, setTableId] = useState(table.id);
  const t = dh.tables.find((x) => x.id === tableId) ?? dh.tables[0];
  const [colName, setColName] = useState("");
  useEffect(() => {
    if (open && t) ensure(t.id);
  }, [open, t, ensure]);
  const cols = t ? (t.id === table.id ? columnsOf(table.id) : columnsOf(t.id)) : null;
  const names = (cols ?? []).map((c) => c.name);
  const col = names.includes(colName) ? colName : (names[0] ?? "");
  const sameDh = dh.id === scope.datahub.id;
  const ref = !t || !col ? "" : sameDh && t.id === table.id ? `[${col}]` : sameDh ? `[${t.name}].[${col}]` : `[${dh.name}].[${t.name}].[${col}]`;
  const meaning = !ref ? "" : sameDh && t?.id === table.id ? "Giá trị của cột này ở dòng đang tính." : "Cả cột của bảng đó, dùng trong hàm tra cứu và tổng hợp như SUMIFS, XLOOKUP.";
  return (
    <Popover label="Chèn cột hoặc bảng" fixedSide open={open} onOpenChange={setOpen} width="w-[24rem]" trigger={<Button variant="secondary"><Braces size={16} aria-hidden /> Chèn cột hoặc bảng</Button>}>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-medium">Datahub</span>
          <Select value={dh.id} onChange={(e) => { setDhId(e.target.value); setTableId(""); setColName(""); }}>
            {all.map((d) => <option key={d.id} value={d.id}>{d.name}{d.id === scope.datahub.id ? " (hiện tại)" : ""}</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">Bảng</span>
          <Select value={t?.id ?? ""} onChange={(e) => { setTableId(e.target.value); setColName(""); }}>
            {dh.tables.map((x) => <option key={x.id} value={x.id}>{x.name}{x.id === table.id ? " (bảng này)" : ""}</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">Cột</span>
          <Select value={col} onChange={(e) => setColName(e.target.value)} disabled={cols === null || names.length === 0}>
            {cols === null && <option value="">Đang tải…</option>}
            {cols !== null && names.length === 0 && <option value="">Bảng chưa có cột</option>}
            {names.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </label>
        {ref && (
          <p className="rounded-md bg-muted px-3 py-2 text-xs [overflow-wrap:anywhere]">
            <code className="font-medium">{ref}</code>
            <br />
            {meaning}
          </p>
        )}
        <Button disabled={!ref} onClick={() => { onInsert(ref); setOpen(false); }}>Chèn vào công thức</Button>
      </div>
    </Popover>
  );
}

// ---- sample library -----------------------------------------------------------------------------------------------------------------

function SamplePicker({ table, scope, ensure, columnsOf, hasFormula, onUse }: PickerProps & { hasFormula: boolean; onUse: (formula: string) => void }) {
  const [open, setOpen] = useState(false);
  const [sample, setSample] = useState<Sample | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const others = scope.datahub.tables.filter((t) => t.id !== table.id);

  // Every blank starts with the first column that fits, so a click on "Dùng mẫu này" already gives a working formula when the table has them.
  const resolved = useMemo(() => {
    if (!sample) return {};
    const out: Record<string, string> = {};
    const used = new Set<string>();
    const colsFor = (slot: SampleSlot): Column[] => {
      const types = "types" in slot ? slot.types : undefined;
      const list = slot.kind === "col" ? table.columns : slot.kind === "tcol" ? (columnsOf(others.find((t) => t.name === out[slot.of])?.id ?? "") ?? []) : [];
      return list.filter((c) => !types || types.includes(c.type));
    };
    for (const slot of sample.slots) {
      if (picks[slot.id] !== undefined) {
        out[slot.id] = picks[slot.id]!;
        continue;
      }
      if (slot.kind === "table") out[slot.id] = others[0]?.name ?? "";
      else {
        const scopeKey = slot.kind === "col" ? "this" : out[slot.of];
        const first = colsFor(slot).find((c) => !used.has(`${scopeKey}:${c.name}`));
        out[slot.id] = first?.name ?? "";
        if (first) used.add(`${scopeKey}:${first.name}`);
      }
    }
    return out;
  }, [sample, picks, table.columns, others, columnsOf]);

  const tableName = sample?.slots.find((s) => s.kind === "table") ? resolved[sample.slots.find((s) => s.kind === "table")!.id] : undefined;
  useEffect(() => {
    const id = others.find((t) => t.name === tableName)?.id;
    if (id) ensure(id);
  }, [tableName, others, ensure]);

  const optionsFor = (slot: SampleSlot): string[] => {
    if (slot.kind === "table") return others.map((t) => t.name);
    const types = slot.types;
    const list = slot.kind === "col" ? table.columns : (columnsOf(others.find((t) => t.name === resolved[slot.of])?.id ?? "") ?? []);
    return list.filter((c) => !types || types.includes(c.type)).map((c) => c.name);
  };

  return (
    <Popover label="Công thức mẫu" fixedSide open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSample(null); }} width="w-[32rem]" trigger={<Button variant="secondary"><BookOpen size={16} aria-hidden /> Công thức mẫu</Button>}>
      {!sample ? (
        <ul className="flex flex-col gap-1">
          {FORMULA_SAMPLES.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => { setSample(s); setPicks({}); }} className="flex min-h-11 w-full flex-col items-start justify-center rounded px-2 py-1 text-left hover:bg-muted sm:min-h-9">
                <span className="font-medium">{s.title}</span>
                <span className="text-xs text-muted-foreground">{s.description}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-3">
          <div>
            <p className="font-medium">{sample.title}</p>
            <p className="text-xs text-muted-foreground">{sample.description}</p>
          </div>
          {sample.slots.map((slot) => {
            const opts = optionsFor(slot);
            return (
              <label key={slot.id} className="flex flex-col gap-1">
                <span className="font-medium">{slot.label}</span>
                <Select value={opts.includes(resolved[slot.id] ?? "") ? resolved[slot.id] : ""} onChange={(e) => setPicks((p) => ({ ...p, [slot.id]: e.target.value }))} disabled={opts.length === 0}>
                  {opts.length === 0 && <option value="">{slot.kind === "table" ? "Datahub chưa có bảng nào khác" : "Chưa có cột phù hợp"}</option>}
                  {opts.map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
              </label>
            );
          })}
          <code className="rounded-md bg-muted px-3 py-2 text-xs [overflow-wrap:anywhere]">{fillSample(sample, resolved)}</code>
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="secondary" onClick={() => setSample(null)}>Chọn mẫu khác</Button>
            <Button disabled={!sampleReady(sample, resolved)} onClick={() => { onUse(fillSample(sample, resolved)); setOpen(false); setSample(null); }}>{hasFormula ? "Thay công thức bằng mẫu này" : "Dùng mẫu này"}</Button>
          </div>
        </div>
      )}
    </Popover>
  );
}
