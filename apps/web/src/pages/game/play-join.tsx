// The door of the phone (design module14 14.2): the PIN, the screen "needs sign-in" of an internal game, and the form of a room: the nickname and, in a public
// game, the boxes its owner chose, all on one screen. What was typed stays when a box is wrong; nothing of it is written to the browser's storage.
import { ArrowLeft, LogIn } from "lucide-react";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { type DoorField, doorErrors, fieldError, infoToSend, kindOfField } from "./players";
import { cleanNickname, cleanPin, isPin, type JoinProblem, loginHref, NICKNAME_MAX } from "./play-model";
import { Bar, NoticeScreen, PBtn } from "./play-screens";

export function PinStep({ value, error, busy, onChange, onSubmit }: { value: string; error: string | null; busy: boolean; onChange: (v: string) => void; onSubmit: () => void }) {
  return (
    <>
      <Bar left={<>SoE Play</>} right="" />
      <form className="gp-form gp-entry" onSubmit={(e) => { e.preventDefault(); if (isPin(value) && !busy) onSubmit(); }}>
        <label className="gp-label" htmlFor="play-pin">Mã PIN</label>
        <input id="play-pin" className="gp-input pin" value={value} inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={6} placeholder="000000" autoFocus aria-invalid={!!error} aria-describedby={error ? "play-pin-error" : undefined} onChange={(e) => onChange(cleanPin(e.target.value))} data-testid="play-pin" />
        {error && <p id="play-pin-error" className="gp-err" role="alert" data-testid="play-error">{error}</p>}
        <PBtn primary type="submit" disabled={!isPin(value) || busy} data-testid="play-submit">Tiếp tục</PBtn>
      </form>
    </>
  );
}

/** An internal game asked by a person who is not signed in. */
export function LoginScreen({ pin, onBack }: { pin: string; onBack: () => void }) {
  return (
    <NoticeScreen
      icon={<LogIn aria-hidden />}
      title="Game này cần đăng nhập SoE Hub"
      testid="play-login"
      action={
        <>
          <a className="gp-btn p" href={loginHref(pin)} data-testid="play-login-go">Đăng nhập</a>
          <PBtn onClick={onBack} data-testid="play-change-pin">Đổi mã PIN</PBtn>
        </>
      }
    />
  );
}

interface FieldProps { id: string; label: string; required: boolean; value: string; error: string | null; kind: ReturnType<typeof kindOfField>; maxLength: number; autoFocus?: boolean; onChange: (v: string) => void; onBlur: () => void; testid: string }
const Box = React.forwardRef<HTMLInputElement, FieldProps>(function Box({ id, label, required, value, error, kind, maxLength, autoFocus, onChange, onBlur, testid }, ref) {
  return (
    <div className="gp-field">
      <label className="gp-label" htmlFor={id}>{label}{required && <span aria-hidden> *</span>}</label>
      <input ref={ref} id={id} className="gp-input" type={kind.type} inputMode={kind.inputMode} autoComplete={kind.autoComplete} value={value} maxLength={maxLength} required={required} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} data-testid={testid} />
      {error && <p id={`${id}-error`} className="gp-ferr" role="alert" data-testid={`${testid}-error`}>{error}</p>}
    </div>
  );
});
export interface DoorProps {
  pin: string;
  fields: DoorField[];
  /** Name and email of the signed-in person: they fill the boxes of their own. */
  account: { full_name: string; email: string | null } | null;
  busy: boolean;
  /** The problem of the last try (a box, or the whole form). */
  problem: JoinProblem | null;
  onBack: () => void;
  onJoin: (nickname: string, info: Record<string, string>) => void;
}

export function DoorForm({ pin, fields, account, busy, problem, onBack, onJoin }: DoorProps) {
  const [nick, setNick] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const touched = useRef(new Set<string>());
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  const set = (key: string, v: string) => { touched.current.add(key); setValues((m) => ({ ...m, [key]: v })); };

  // A signed-in person has the name and the email filled in, unless they already typed there.
  useEffect(() => {
    if (!account) return;
    setValues((m) => {
      const next = { ...m };
      if (!touched.current.has("full_name") && !next.full_name) next.full_name = account.full_name;
      if (!touched.current.has("email") && !next.email && account.email) next.email = account.email;
      return next;
    });
  }, [account]);

  // The server's answer about a box is shown at that box and takes the focus.
  const [seen, setSeen] = useState<JoinProblem | null>(null);
  if (problem !== seen) {
    setSeen(problem);
    if (problem?.field) setErrors((m) => ({ ...m, [problem.field!]: problem.message }));
  }
  useEffect(() => {
    if (problem?.field) refs.current[problem.field]?.focus();
  }, [problem]);

  const name = cleanNickname(nick);
  const long = fields.length > 0;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const found = doorErrors(fields, nick, values);
    setErrors(found);
    const first = ["nickname", ...fields.map((f) => f.key)].find((k) => found[k]);
    if (first) { refs.current[first]?.focus(); return; }
    onJoin(name, infoToSend(fields, values));
  };
  const leave = (f: DoorField) => () => setErrors((m) => { const e = fieldError(f, values[f.key] ?? ""); const n = { ...m }; if (e) n[f.key] = e; else delete n[f.key]; return n; });

  return (
    <>
      <div className="gp-bar gp-bar-back">
        <button type="button" className="gp-back" onClick={onBack} aria-label="Quay lại" data-testid="play-change-pin"><ArrowLeft aria-hidden /></button>
        <span className="gp-chip">{`PIN ${pin.slice(0, 3)} ${pin.slice(3)}`}</span>
      </div>
      <form className={`gp-form gp-entry${long ? " long" : ""}`} noValidate onSubmit={submit} data-testid="play-door">
        <Box ref={(el) => { refs.current.nickname = el; }} id="play-nick" label="Biệt danh" required value={nick} error={errors.nickname ?? null} kind={{ type: "text", inputMode: "text", autoComplete: "nickname" }} maxLength={NICKNAME_MAX} autoFocus
          onChange={(v) => { setNick(v); if (errors.nickname) setErrors((m) => { const n = { ...m }; delete n.nickname; return n; }); }} onBlur={() => undefined} testid="play-nickname" />
        {fields.map((f) => (
          <Box key={f.key} ref={(el) => { refs.current[f.key] = el; }} id={`play-field-${f.key}`} label={f.label} required={f.required} value={values[f.key] ?? ""} error={errors[f.key] ?? null} kind={kindOfField(f.key)} maxLength={200}
            onChange={(v) => { set(f.key, v); if (errors[f.key]) setErrors((m) => { const n = { ...m }; delete n[f.key]; return n; }); }} onBlur={leave(f)} testid={`play-field-${f.key}`} />
        ))}
        {fields.length > 0 && <p className="gp-note" data-testid="play-note">Người dẫn phòng xem được thông tin này.</p>}
        {problem && !problem.field && <p className="gp-err" role="alert" data-testid="play-error">{problem.message}</p>}
        {/* The mouse-down keeps the focus where it is: a box checked as it loses the focus would show its error, push the button down and lose the tap. */}
        <PBtn primary type="submit" disabled={!name || busy} onMouseDown={(e) => e.preventDefault()} data-testid="play-join">Vào phòng</PBtn>
      </form>
    </>
  );
}
