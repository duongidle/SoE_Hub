import { useState } from "react";
import { Button, Modal } from "@/components/ui/form";
import { PeopleField } from "@/components/ui/people-field";
import { Switch } from "@/components/ui/switch";
import { put, useAct } from "../api";
import type { DocDetail } from "./model";

/**
 * The rights of one document (design module10 2.5): who is hidden from it although they open the list, people of the same tree outside the list who see only
 * this document, who may edit it, and the box that blocks the download. The lists sent replace the old ones; the server says why a person cannot be added.
 */
export function PermsDialog({ d, onClose }: { d: DocDetail; onClose: () => void }) {
  const act = useAct();
  const ids = (x: { user_id: string }[] | undefined) => (x ?? []).map((p) => p.user_id);
  const [block, setBlock] = useState(d.block_download);
  const [hidden, setHidden] = useState(ids(d.perms?.hidden));
  const [viewers, setViewers] = useState(ids(d.perms?.viewers));
  const [editors, setEditors] = useState(ids(d.perms?.editors));
  const [busy, setBusy] = useState(false);
  const taken = (own: string[]) => [...hidden, ...viewers, ...editors].filter((x) => !own.includes(x));
  const save = async () => {
    setBusy(true);
    try {
      const r = await act(() => put(`/workspace/docs/${d.id}/perms`, { block_download: block, hidden, viewers, editors }));
      if (r) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Quyền của tài liệu" open onClose={onClose} dirty={false}>
      <div className="flex flex-col gap-4" data-testid="doc-perms-dialog">
        <p className="text-sm text-muted-foreground">Mặc định mọi người xem được list đều xem được tài liệu này.</p>
        <Switch label="Chặn tải về" hint="Người xem chỉ xem trước trên web. Người tải lên và Quản lý list vẫn tải được." checked={block} onChange={setBlock} testid="perm-block" />
        <PeopleField label="Ẩn với (dù xem được list)" value={hidden} onChange={setHidden} excludeIds={taken(hidden)} teams={false} testid="perm-hidden" />
        <PeopleField label="Thêm người ngoài list xem riêng tài liệu" value={viewers} onChange={setViewers} excludeIds={taken(viewers)} teams={false} testid="perm-viewers" />
        <PeopleField label="Người được sửa tài liệu" value={editors} onChange={setEditors} excludeIds={taken(editors)} teams={false} testid="perm-editors" />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Đóng</Button>
          <Button loading={busy} onClick={() => void save()} data-testid="perm-save">Lưu quyền</Button>
        </div>
      </div>
    </Modal>
  );
}
