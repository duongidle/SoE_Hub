// /play: where a player enters a room. 14E fills this in (PIN, nickname, the phone screens); for now the frame holds the PIN box.
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button, Field, Input, PageTitle } from "@/components/ui/form";

export function PlayPage() {
  const nav = useNavigate();
  const search = useSearch({ strict: false }) as { pin?: string };
  const [pin, setPin] = useState(/^\d{6}$/.test(search.pin ?? "") ? search.pin! : "");
  const ok = /^\d{6}$/.test(pin);
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 py-8">
      <PageTitle>Vào phòng</PageTitle>
      <form className="flex flex-col gap-3 rounded-card bg-card p-5 shadow-surface" onSubmit={(e) => { e.preventDefault(); if (ok) void nav({ to: "/play", search: { pin } as never, replace: true }); }}>
        <Field label="Mã PIN"><Input value={pin} inputMode="numeric" autoComplete="off" maxLength={6} placeholder="000000" onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="play-pin" autoFocus /></Field>
        <div><Button type="submit" disabled={!ok} data-testid="play-submit">Tiếp tục</Button></div>
      </form>
    </div>
  );
}
