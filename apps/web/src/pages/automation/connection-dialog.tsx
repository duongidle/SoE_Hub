import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AutomationKind } from "@soe/shared";
import { Button, ErrorText, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { auKeys, type ConnectionBrief } from "./api";

const AUTH_LABEL: Record<ConnectionBrief["auth_kind"], string> = { api_key_header: "API key ở header", bearer: "Bearer token", basic: "Basic (tên:mật khẩu)" };

/**
 * Create or change an API key (the "Connection" of the server) from the HTTP step. The scope comes from the automation that is open
 * (`kind`, and for a tree the Manager who owns it), so the person is not asked. The saved key is never shown again: on change, an empty box keeps it.
 */
export function ConnectionDialog({ edit, kind, treeManagerId, onClose, onSaved }: { edit: ConnectionBrief | null; kind: AutomationKind; treeManagerId: string | null; onClose: () => void; onSaved?: (id: string) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(edit?.name ?? "");
  const [auth, setAuth] = useState<ConnectionBrief["auth_kind"]>(edit?.auth_kind ?? "api_key_header");
  const [header, setHeader] = useState(edit?.header_name ?? "X-API-Key");
  const [secret, setSecret] = useState("");
  const m = useMutation({
    mutationFn: () =>
      edit
        ? api<ConnectionBrief>("PATCH", `/automation-connections/${edit.id}`, { version: edit.version, name: name.trim(), ...(edit.auth_kind === "api_key_header" ? { header_name: header.trim() } : {}), ...(secret ? { secret } : {}) })
        : api<ConnectionBrief>("POST", "/automation-connections", { kind, name: name.trim(), auth_kind: auth, ...(auth === "api_key_header" ? { header_name: header.trim() } : {}), secret, ...(kind === "tree" && treeManagerId ? { tree_manager_id: treeManagerId } : {}) }),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: auKeys.connections }); notify.ok("Đã lưu khoá API"); onSaved?.(c.id); onClose(); },
  });
  const type = edit?.auth_kind ?? auth;
  const ready = !!name.trim() && (edit ? true : !!secret) && (type !== "api_key_header" || !!header.trim());
  return (
    <Modal title={edit ? "Sửa khoá API" : "Thêm khoá API"} open onClose={onClose} dirty={!!secret || name !== (edit?.name ?? "")}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (ready) m.mutate(); }} data-testid="connection-form">
        <Field label="Tên khoá" required><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="conn-name" autoFocus /></Field>
        <Field label="Kiểu xác thực">
          <Select value={type} disabled={!!edit} onChange={(e) => setAuth(e.target.value as ConnectionBrief["auth_kind"])} aria-label="Kiểu xác thực" data-testid="conn-auth">
            {(Object.keys(AUTH_LABEL) as ConnectionBrief["auth_kind"][]).map((k) => <option key={k} value={k}>{AUTH_LABEL[k]}</option>)}
          </Select>
        </Field>
        {type === "api_key_header" && <Field label="Tên header" required><Input value={header} maxLength={60} onChange={(e) => setHeader(e.target.value)} data-testid="conn-header" /></Field>}
        <Field label={edit ? "Giá trị khoá (để trống nếu không đổi)" : "Giá trị khoá"} required={!edit}>
          <Input type="password" autoComplete="new-password" value={secret} maxLength={4000} placeholder={edit ? "••••••••" : undefined} onChange={(e) => setSecret(e.target.value)} data-testid="conn-secret" />
        </Field>
        <ErrorText error={m.error} />
        <div><Button type="submit" loading={m.isPending} disabled={!ready} data-testid="conn-submit">{edit ? "Lưu" : "Thêm"}</Button></div>
      </form>
    </Modal>
  );
}
