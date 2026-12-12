import { useState } from "react";
import { Button, Field, Input, Modal } from "@/components/ui/form";
import { put, useAct, useInboxPrefs, type InboxPrefs } from "./api";
import { AdvancedChip, AdvancedFilter } from "./filters";
import type { FilterNode } from "@soe/shared";

/**
 * "Đổi tên và tiêu chí thêm" of my Inbox (design module10 2.1, V1-S2). The Inbox is always the minimum (a task with no list, priority, deadline or receiver) plus the extra
 * criteria chosen here; they only widen it. The server keeps both per person and checks the filter.
 */
export function InboxPrefsDialog({ me, onClose }: { me: string; onClose: () => void }) {
  const q = useInboxPrefs();
  const p = q.data;
  return (
    <Modal title="Đổi tên và tiêu chí thêm của Inbox" open onClose={onClose}>
      {p ? <Body me={me} prefs={p} onClose={onClose} /> : <p className="text-sm text-muted-foreground">Đang tải…</p>}
    </Modal>
  );
}

function Body({ me, prefs, onClose }: { me: string; prefs: InboxPrefs; onClose: () => void }) {
  const act = useAct();
  const [name, setName] = useState(prefs.name);
  const [filter, setFilter] = useState<FilterNode | undefined>(prefs.filter ?? undefined);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== prefs.name || JSON.stringify(filter ?? null) !== JSON.stringify(prefs.filter);
  const save = async () => {
    setBusy(true);
    const r = await act(() => put<InboxPrefs>("/workspace/inbox/prefs", { name: name.trim() === prefs.default_name ? null : name.trim(), filter: filter ?? null, version: prefs.version || undefined }));
    setBusy(false);
    if (r) onClose();
  };
  return (
    <form className="flex flex-col gap-4" data-testid="inbox-prefs" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save(); }}>
      <Field label="Tên" hint={`Tối đa 40 ký tự. Để trống hoặc "${prefs.default_name}" là tên mặc định.`}><Input autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label="Tên Inbox" data-testid="inbox-name" placeholder={prefs.default_name} /></Field>
      <Field label="Tiêu chí thêm" hint="Việc khớp tiêu chí này cũng hiện trong Inbox, ngoài việc thiếu list, ưu tiên, hạn hoặc người nhận.">
        <div className="flex flex-wrap items-center gap-2">
          <AdvancedFilter value={filter} onChange={setFilter} fields={[]} meId={me} />
          <AdvancedChip value={filter} onClear={() => setFilter(undefined)} />
          {!prefs.valid && <span className="text-xs text-warn">Tiêu chí đã lưu không còn dùng được, chọn lại.</span>}
        </div>
      </Field>
      <div className="flex justify-between gap-2">
        <Button type="button" variant="ghost" onClick={() => { setName(prefs.default_name); setFilter(undefined); }}>Về mặc định</Button>
        <span className="flex gap-2"><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!dirty || !name.trim()} data-testid="inbox-prefs-save">Lưu</Button></span>
      </div>
    </form>
  );
}
