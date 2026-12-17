import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { activeCall, applySuggestion, segments, syntaxParts, type FnInfo, type FormulaIssue, type SuggestResult } from "@/lib/datahub/formula-assist";
import { cn } from "@/lib/utils";

const BOX = "w-full rounded-xl border px-3.5 py-3 font-mono text-base leading-6 sm:text-[12px] [overflow-wrap:anywhere] whitespace-pre-wrap";
const ZW = String.fromCharCode(0x200b);

export interface FormulaBoxHandle {
  /** Puts text at the caret (or over the selection) and leaves the caret after it. */
  insert: (text: string) => void;
  /** Replaces the whole text and puts the caret at its end. */
  replace: (text: string) => void;
}

export interface FormulaBoxProps {
  value: string;
  onChange: (v: string) => void;
  /** The functions the box knows (the catalogue of `packages/formula`). */
  fns: FnInfo[];
  /** What to suggest at the caret: the caller decides what a `[name]` can be (columns of a table, outputs of the steps above); functions come from the shared `suggest`. */
  suggest: (text: string, caret: number) => SuggestResult | null;
  /** Called when a suggestion answer needs data that is not loaded yet (columns of another table). */
  onNeeds?: (id: string) => void;
  /** Problems to underline; positions refer to the text as sent, `offset` is how many characters a leading "=" shifts them. */
  issues: FormulaIssue[];
  offset?: number;
  error?: string | null;
  id: string;
  placeholder: string;
  /** The line under the box while the caret is not inside a function call. */
  help: React.ReactNode;
  /** When the box is empty, inserted text gets this in front (the "=" of the Datahub). */
  emptyPrefix?: string;
  minHeight?: string;
  /** A control in the right corner inside the box (the "{ }" button of an automation). */
  corner?: React.ReactNode;
  invalid?: boolean;
  /** The `aria-label` of the textarea. */
  label?: string;
  readOnly?: boolean;
}

/**
 * The formula box of the app (design module2 6.3), shared by the Datahub column editor and the automation panel: a textarea that grows with its
 * text, suggestions for functions and `[names]` while typing (arrows, Enter or Tab to take, Esc to close), the syntax of the function the
 * caret is in, and the problems found, underlined where they are with the sentence under the box. It only shows; what is suggested and what is
 * wrong comes from the caller.
 */
export const FormulaBox = forwardRef<FormulaBoxHandle, FormulaBoxProps>(function FormulaBox({ value, onChange, fns, suggest, onNeeds, issues, offset = 0, error, id, placeholder, help, emptyPrefix = "", minHeight = "min-h-20", corner, invalid, label = "Công thức", readOnly }, handle) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(value.length);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [mark, setMark] = useState({ i: 0, key: "" });

  const sug = useMemo(() => (focused && !dismissed ? suggest(value, caret) : null), [focused, dismissed, value, caret, suggest]);
  useEffect(() => {
    if (sug?.needs) onNeeds?.(sug.needs);
  }, [sug?.needs, onNeeds]);
  const sugKey = `${sug?.from}:${sug?.items.length}`;
  const active = mark.key === sugKey ? mark.i : 0;
  const setActive = (f: number | ((a: number) => number)) => setMark({ i: typeof f === "function" ? f(active) : f, key: sugKey });
  const call = useMemo(() => activeCall(value, caret), [value, caret]);
  const callFn = call ? fns.find((f) => f.name === call.name) : undefined;

  // The box grows with its text, so the underlay (same text, same size) lines up with it.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);

  const parts = useMemo(() => segments(value, issues, offset), [value, issues, offset]);

  // The caret goes to `pos` only while the box still holds `text` (what was put in). If the person has typed since (a slow frame), moving the caret would scramble what they typed.
  const focusLater = (pos: number, text: string) =>
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el || el.value !== text) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });

  const pick = (i: number) => {
    if (!sug || !sug.items[i]) return;
    const r = applySuggestion(value, sug, sug.items[i]!);
    onChange(r.text);
    setDismissed(false);
    focusLater(r.caret, r.text);
  };

  useImperativeHandle(handle, () => ({
    insert: (text: string) => {
      const el = area.current;
      const a = el?.selectionStart ?? value.length;
      const b = el?.selectionEnd ?? value.length;
      const empty = value.trim() === "";
      const base = empty ? emptyPrefix : value;
      const from = empty ? emptyPrefix.length : a;
      const to = empty ? emptyPrefix.length : b;
      const next = base.slice(0, from) + text + base.slice(to);
      onChange(next);
      focusLater(from + text.length, next);
    },
    replace: (text: string) => {
      onChange(text);
      focusLater(text.length, text);
    },
  }));

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (sug && sug.items.length) {
      if (e.key === "ArrowDown") setActive((a) => Math.min(sug.items.length - 1, a + 1));
      else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
      else if (e.key === "Enter" || e.key === "Tab") pick(active);
      else if (e.key === "Escape") setDismissed(true);
      else return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // A formula is one line of thought but may be laid out on several lines; Enter breaks the line like in the spreadsheet.
  };

  const listId = `${id}-sug`;
  return (
    <div className="flex flex-col gap-2" data-field="formula">
      <div className="relative">
        <div aria-hidden className={cn(BOX, "pointer-events-none absolute inset-0 overflow-hidden border-transparent text-transparent", corner && "pr-10")}>
          {parts.map((s, i) =>
            s.issue ? <mark key={i} className="bg-bad/15 text-transparent underline decoration-bad decoration-wavy underline-offset-4">{s.text}</mark> : <span key={i}>{s.text}</span>,
          )}
          {ZW}
        </div>
        <textarea
          ref={area}
          id={id}
          rows={2}
          value={value}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-label={label}
          aria-invalid={!!error || issues.length > 0 || !!invalid}
          aria-autocomplete="list"
          aria-controls={sug ? listId : undefined}
          aria-describedby={`${id}-help`}
          placeholder={placeholder}
          readOnly={readOnly}
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart);
            setDismissed(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
          onClick={(e) => setCaret(e.currentTarget.selectionStart)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onKeyDown={onKeyDown}
          data-testid="formula-box"
          className={cn(BOX, minHeight, "relative block resize-none overflow-hidden bg-transparent outline-none", corner && "pr-10", error || issues.length || invalid ? "border-bad" : "border-border")}
        />
        {corner && <div className="absolute right-1.5 top-1.5">{corner}</div>}
      </div>

      {sug && (
        <div className="rounded-md border border-border bg-card text-sm shadow-sm" data-testid="formula-suggest">
          {sug.items.length === 0 ? (
            <p className="px-3 py-2 text-muted-foreground">Đang tải danh sách cột…</p>
          ) : (
            <ul id={listId} role="listbox" aria-label="Gợi ý" className="contain-scroll-y max-h-48 overflow-y-auto p-1">
              {sug.items.map((s, i) => (
                <li key={`${s.kind}-${s.group ?? ""}-${s.label}`} role="option" aria-selected={i === active}>
                  {s.group && s.group !== sug.items[i - 1]?.group && <p className="px-2 pb-0.5 pt-1.5 text-xs font-medium text-muted-foreground">{s.group}</p>}
                  <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)} onMouseMove={() => setActive(i)} className={cn("flex min-h-9 w-full items-baseline gap-2 rounded px-2 py-1 text-left", i === active && "bg-muted")}>
                    <span className="shrink-0 font-medium [overflow-wrap:anywhere]">{s.label}</span>
                    {s.detail && <span className="min-w-0 truncate text-xs text-muted-foreground">{s.detail}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div id={`${id}-help`} className="flex flex-col gap-1 text-xs text-muted-foreground">
        {callFn && call ? (
          <p>
            <span className="font-medium text-foreground">
              {syntaxParts(callFn.syntax, call.arg).map((p, i) => (p.active ? <b key={i} className="rounded bg-selected px-0.5">{p.text}</b> : <span key={i}>{p.text}</span>))}
            </span>{" "}
            {callFn.description} Ví dụ: <code>{callFn.example}</code>
          </p>
        ) : (
          <p>{help}</p>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
      {issues.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 text-sm text-bad" data-testid="formula-issues">
          {issues.map((i, k) => (
            <li key={k} className="[overflow-wrap:anywhere]">{i.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
});
