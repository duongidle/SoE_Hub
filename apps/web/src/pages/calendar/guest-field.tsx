import { X } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/form";
import { usePeopleSearch } from "./api";
import { isEmail } from "./event-model";

export interface Guest { email: string; optional: boolean }

/** The guests of an event: type a name or an email; the directory suggests while typing, and anyone outside the company is added by the full email. */
export function GuestField({ guests, onChange, ownerEmail }: { guests: Guest[]; onChange: (g: Guest[]) => void; ownerEmail?: string | null }) {
  const [text, setText] = useState("");
  const found = usePeopleSearch(text);
  const have = new Set(guests.map((g) => g.email.toLowerCase()));
  const add = (email: string) => {
    const e = email.trim().toLowerCase();
    if (!isEmail(e) || have.has(e) || e === ownerEmail?.toLowerCase()) { setText(""); return; }
    onChange([...guests, { email: e, optional: false }]);
    setText("");
  };
  const suggestions = (found.data?.items ?? []).filter((p) => !have.has(p.email.toLowerCase())).slice(0, 6);
  return (
    <div className="flex flex-col gap-2" data-testid="guest-field">
      <div className="relative">
        <Input value={text} placeholder="Thêm khách: tên hoặc email" aria-label="Thêm khách" autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); if (isEmail(text)) add(text); else if (suggestions[0]) add(suggestions[0].email); } }} />
        {text.trim().length >= 2 && (suggestions.length > 0 || isEmail(text)) && (
          <ul role="listbox" aria-label="Gợi ý khách" className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-card py-1 shadow-lg">
            {suggestions.map((p) => (
              <li key={p.email} role="option" aria-selected={false}>
                <button type="button" className="flex w-full flex-col px-3 py-1.5 text-left text-sm hover:bg-primary-soft" onClick={() => add(p.email)}>
                  <span className="truncate">{p.name || p.email}</span>
                  {p.name && <span className="truncate text-xs text-muted-foreground">{p.email}</span>}
                </button>
              </li>
            ))}
            {isEmail(text) && !suggestions.some((p) => p.email.toLowerCase() === text.trim().toLowerCase()) && (
              <li role="option" aria-selected={false}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-primary-soft" onClick={() => add(text)}>Thêm {text.trim()}</button></li>
            )}
          </ul>
        )}
      </div>
      {guests.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Khách">
          {guests.map((g) => (
            <li key={g.email} className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3 pr-1 text-xs" data-testid="guest-chip">
              <span className="truncate">{g.email}</span>
              <button type="button" aria-label={`Bỏ ${g.email}`} className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-border" onClick={() => onChange(guests.filter((x) => x.email !== g.email))}><X size={12} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
