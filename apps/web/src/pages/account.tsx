import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar } from "@/components/ui/person";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, ErrorText, Field, Input, Modal, Notice, PageTitle, Select, Table } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { AVATAR_TYPES, avatarErrorText, prepareAvatar, refreshAvatar, useAvatarUrl } from "@/lib/avatars";
import { uploadFile } from "@/lib/datahub/api";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-rows";
import { StatusDot } from "@/components/ui/v2";
import { formatRelative } from "@soe/shared";
import { api, ApiError, fmtTime } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { roleLabels } from "@/lib/people";
import { useMe, type Me } from "@/lib/session";
import { GoogleCard } from "./google-card";

/** The rule the server enforces (`assertPasswordPolicy`): 6 to 128 characters, no composition rules, common passwords refused. */
export const PASSWORD_RULE = "Từ 6 đến 128 ký tự, không dùng mật khẩu quá phổ biến.";

/** Cài đặt → Tài khoản: who I am, how I sign in, where I am signed in. */
export function AccountPage() {
  const me = useMe().data;
  return (
    <div className="flex max-w-[720px] flex-col gap-5">
      <PageTitle>Tài khoản</PageTitle>
      {me && (
        <>
          <ProfileCard me={me} />
          <SettingsSection title="Thông tin cá nhân">
            <SettingsRow label="Họ và tên"><span>{me.user.full_name}</span></SettingsRow>
            <SettingsRow label="Số điện thoại"><span className={me.user.phone ? "" : "text-muted-foreground"}>{me.user.phone || "Chưa có"}</span></SettingsRow>
            <SettingsRow label="Chức danh" hint="Quản trị viên đặt"><span className={me.user.title ? "" : "text-muted-foreground"}>{me.user.title || "Chưa có"}</span></SettingsRow>
            <SettingsRow label="Vai trò"><span>{roleLabels(me.user.roles)}</span></SettingsRow>
          </SettingsSection>
        </>
      )}
      <Security />
      <GoogleCard />
      <Devices />
    </div>
  );
}

/** Who I am, with my photo: I change or remove it myself (the server takes only my own photo). */
function ProfileCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const photo = useAvatarUrl(me.user.id);
  const picker = useRef<HTMLInputElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const failed = (e: unknown) => notify.error(e instanceof ApiError ? (avatarErrorText(e.code, e.details?.reason) ?? e.message) : e instanceof Error ? e.message : "Không đổi được ảnh đại diện. Thử lại sau ít phút.");
  const set = useMutation({
    mutationFn: async (source: File) => {
      const file = await prepareAvatar(source);
      const uploaded = await uploadFile(file, file.type);
      try {
        return await api<{ avatar_file_id: string }>("PUT", "/me/avatar", { file_id: uploaded.id });
      } catch (e) {
        // Refused: the uploaded file is of no use, send it to the trash. Best effort; the refusal is what the person sees.
        await api("DELETE", `/files/${uploaded.id}?version=${uploaded.version}`).catch(() => undefined);
        throw e;
      }
    },
    onSuccess: async () => {
      await refreshAvatar(qc, me.user.id);
      notify.ok("Đã đổi ảnh đại diện");
    },
    onError: failed,
  });
  const clear = useMutation({
    mutationFn: () => api<{ avatar_file_id: null }>("DELETE", "/me/avatar"),
    onSuccess: async () => {
      setConfirmClear(false);
      await refreshAvatar(qc, me.user.id);
      notify.ok("Đã gỡ ảnh đại diện");
    },
    onError: (e) => {
      setConfirmClear(false);
      failed(e);
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-card bg-card p-[18px] shadow-surface" data-testid="account-profile">
      <Avatar name={me.user.full_name} id={me.user.id} size="md" className="!size-14 !text-xl" />
      <div className="min-w-0 flex-1 basis-60">
        <div className="text-[17px] font-semibold [overflow-wrap:anywhere]">{me.user.full_name}</div>
        <div className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{[me.user.email, me.user.title].filter(Boolean).join(", ")}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          ref={picker}
          type="file"
          accept={AVATAR_TYPES.join(",")}
          hidden
          data-testid="avatar-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) set.mutate(file);
          }}
        />
        <Button variant="secondary" loading={set.isPending} disabled={clear.isPending} onClick={() => picker.current?.click()} data-testid="avatar-change">Đổi ảnh</Button>
        {photo && (
          <Button variant="ghost" disabled={set.isPending} onClick={() => setConfirmClear(true)} data-testid="avatar-clear">Gỡ ảnh</Button>
        )}
      </div>
      {confirmClear && <ConfirmDialog title="Gỡ ảnh đại diện?" message="Mọi nơi sẽ hiện chữ cái đầu tên bạn thay cho ảnh." confirmLabel="Gỡ ảnh" busy={clear.isPending} onConfirm={() => clear.mutate()} onClose={() => setConfirmClear(false)} />}
    </div>
  );
}

function Security() {
  const [open, setOpen] = useState(false);
  const hasPassword = useMe().data?.has_password ?? true;
  return (
    <SettingsSection title="Đăng nhập">
      <SettingsRow label="Mật khẩu" hint={PASSWORD_RULE}>
        <Button variant="secondary" onClick={() => setOpen(true)}>{hasPassword ? "Đổi mật khẩu" : "Đặt mật khẩu"}</Button>
      </SettingsRow>
      {open && <ChangePasswordDialog hasPassword={hasPassword} onClose={() => setOpen(false)} />}
    </SettingsSection>
  );
}

function ChangePasswordDialog({ hasPassword: initialHasPassword, onClose }: { hasPassword: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  // Frozen at open: the refetch of `me` after setting must not turn this dialog into "change" mid-way.
  const [hasPassword] = useState(initialHasPassword);
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const title = hasPassword ? "Đổi mật khẩu" : "Đặt mật khẩu";
  const m = useMutation({
    mutationFn: () =>
      hasPassword
        ? api<{ other_sessions_revoked: number }>("POST", "/auth/password", { current_password: cur, new_password: next })
        : api<{ other_sessions_revoked: number }>("POST", "/auth/password/set", { new_password: next }),
    onSuccess: () => {
      setCur("");
      setNext("");
      if (!hasPassword) void qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  return (
    <Modal title={title} open onClose={onClose} dirty={!m.data && (cur !== "" || next !== "")} maxWidth="max-w-[420px]">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {hasPassword && (
          <Field label="Mật khẩu hiện tại">
            <Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
          </Field>
        )}
        <Field label="Mật khẩu mới" hint={`${PASSWORD_RULE} Đổi xong, các thiết bị khác bị đăng xuất.`}>
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        </Field>
        <ErrorText error={m.error} />
        {m.data && <Notice>{hasPassword ? "Đã đổi mật khẩu." : "Đã đặt mật khẩu."} {m.data.other_sessions_revoked} thiết bị khác đã bị đăng xuất.</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {m.data ? "Đóng" : "Huỷ"}
          </Button>
          {!m.data && (
            <Button type="submit" disabled={m.isPending}>
              {title}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}

interface SessionRow {
  id: string;
  current: boolean;
  method: string;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
}

/** The latest devices shown first; the rest behind "Xem thêm". */
const DEVICE_LIMIT = 2;

function Devices() {
  const qc = useQueryClient();
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<SessionRow[]>("GET", "/auth/sessions") });
  const revoke = useMutation({ mutationFn: (id: string) => api("DELETE", `/auth/sessions/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }) });
  const rows = [...(q.data ?? [])].sort((x, y) => Number(y.current) - Number(x.current));
  const shown = all ? rows : rows.slice(0, DEVICE_LIMIT);
  const hidden = rows.length - DEVICE_LIMIT;
  return (
    <SettingsSection title={`Thiết bị đang đăng nhập${q.data ? ` (${rows.length})` : ""}`}>
      {(q.error || revoke.error) && <div className="px-[18px] py-3"><ErrorText error={q.error ?? revoke.error} /></div>}
      {shown.map((s) => (
        <SettingsRow key={s.id} label={<span className="block truncate" title={`Đăng nhập ${fmtTime(s.created_at)}`}>{s.user_agent ?? "Không rõ thiết bị"}</span>} hint={`${s.ip ?? "—"}, dùng gần nhất ${formatRelative(s.last_seen_at).toLowerCase()}`}>
          {s.current ? <StatusDot tone="ok">Thiết bị này</StatusDot> : <Button variant="ghost" onClick={() => revoke.mutate(s.id)}>Đăng xuất</Button>}
        </SettingsRow>
      ))}
      {hidden > 0 && (
        <div className="px-[18px] py-2">
          <Button variant="ghost" onClick={() => setAll((v) => !v)}>{all ? "Thu gọn" : `Xem thêm ${hidden} thiết bị`}</Button>
        </div>
      )}
    </SettingsSection>
  );
}

export interface TokenRow {
  id: string;
  user_name: string | null;
  user_email: string | null;
  kind: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  menus: Record<string, string>;
  status: "pending" | "active" | "rejected" | "revoked";
  expires_at: string;
  created_at: string;
  decided_by_name: string | null;
  decision_note: string | null;
  last_used_at: string | null;
}

export const TOKEN_STATUS: Record<TokenRow["status"], { label: string; tone: "ok" | "warn" | "bad" | "muted" }> = {
  pending: { label: "Chờ duyệt", tone: "warn" },
  active: { label: "Đang dùng", tone: "ok" },
  rejected: { label: "Bị từ chối", tone: "bad" },
  revoked: { label: "Đã thu hồi", tone: "muted" },
};

/** Menus a person can pick for a connection: only those with a module today (design module5 12). */
export const CONNECTION_MENUS = [
  { key: "deal", label: "Quản lý Deal", def: "write" },
  { key: "datahub", label: "Datahub", def: "write" },
  { key: "notify", label: "Thông báo và nhắc hẹn", def: "write" },
  // Opt-in: a new connection does not have it ticked (module13 13A-1).
  { key: "automation", label: "Automation", def: "write" },
  // Opt-in as well: the Lịch menu reads and writes the person's Google Calendar (10U).
  { key: "calendar", label: "Lịch", def: "write" },
] as const;
export const LEVELS = [
  { key: "read", label: "Xem" },
  { key: "write", label: "Sửa" },
  { key: "full", label: "Toàn quyền" },
] as const;
type Level = (typeof LEVELS)[number]["key"];
const MENU_NAME: Record<string, string> = { deal: "Quản lý Deal", datahub: "Datahub", notify: "Thông báo", form: "Form", knowledge: "Knowledge", aihub: "AI Hub", workspace: "Workspace", calendar: "Lịch", onboarding: "Onboarding", feedback: "Feedback", automation: "Automation", admin: "Quản trị" };
const LEVEL_NAME: Record<string, string> = { read: "Xem", write: "Sửa", full: "Toàn quyền" };
export const menusText = (m: Record<string, string> | undefined) => Object.entries(m ?? {}).map(([k, v]) => `${MENU_NAME[k] ?? k}: ${LEVEL_NAME[v] ?? v}`).join(", ");

/** Ready-to-paste install commands for a new token. `origin` is this site; the token is shown once. */
export function installCommands(origin: string, token: string) {
  return {
    "Claude Code": `claude mcp add --transport http soe ${origin}/mcp --header "Authorization: Bearer ${token}"`,
    Codex: `# ~/.codex/config.toml\n[mcp_servers.soe]\nurl = "${origin}/mcp"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
    REST: `curl -H "Authorization: Bearer ${token}" ${origin}/api/v1/datahubs`,
  } as Record<string, string>;
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-xs font-medium">
        {label}
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setDone(true), () => setDone(false));
          }}
        >
          {done ? "Đã sao chép" : "Sao chép"}
        </Button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs" data-testid={`cmd-${label}`}>
        {text}
      </pre>
    </div>
  );
}

export function TokensPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tokens"], queryFn: () => api<TokenRow[]>("GET", "/auth/tokens") });
  const [name, setName] = useState("");
  const [menus, setMenus] = useState<Record<string, Level>>(() => Object.fromEntries(CONNECTION_MENUS.filter((m) => m.key !== "automation" && m.key !== "calendar").map((m) => [m.key, m.def])));
  const [days, setDays] = useState(90);
  const create = useMutation({
    mutationFn: () => api<{ token: string }>("POST", "/auth/tokens", { name, menus, expires_in_days: days }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
  });
  const revoke = useMutation({ mutationFn: (id: string) => api("DELETE", `/auth/tokens/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["tokens"] }) });
  const [narrowing, setNarrowing] = useState<TokenRow | null>(null);
  const narrow = useMutation({
    mutationFn: (v: { id: string; menus: Record<string, string> }) => api("PATCH", `/auth/tokens/${v.id}`, { menus: v.menus }),
    onSuccess: () => {
      setNarrowing(null);
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
  });
  const chosen = Object.keys(menus).length;
  return (
    <div className="flex flex-col gap-6">
      <PageTitle>Kết nối AI</PageTitle>
      <SettingsSection title="Tạo kết nối" right={<a href="https://github.com/duongidle/SoE_Hub/blob/main/docs/ket-noi-ai.md" target="_blank" rel="noreferrer" className="text-[13px] text-primary hover:underline">Hướng dẫn kết nối AI</a>}>
        <div className="px-[18px] py-3.5">
          <p className="mb-3 text-xs text-muted-foreground">Dùng cho Claude Code, Codex, script. Token chỉ hiện một lần lúc tạo và phải được Admin duyệt mới dùng được. Kết nối không bao giờ rộng hơn quyền của bạn.</p>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Tên kết nối">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Claude Code máy công ty" required />
              </Field>
              <Field label="Hạn dùng (ngày)" hint="Mặc định 90, tối đa 365.">
                <Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} />
              </Field>
            </div>
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium">Menu và mức</legend>
              <div className="flex flex-col gap-1">
                {CONNECTION_MENUS.map((m) => (
                  <div key={m.key} className="flex items-center gap-2">
                    <label className="flex w-64 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={m.key in menus}
                        onChange={() =>
                          setMenus((cur) => {
                            const { [m.key]: _drop, ...rest } = cur;
                            return m.key in cur ? rest : { ...cur, [m.key]: m.def };
                          })
                        }
                      />
                      {m.label}
                    </label>
                    <Select aria-label={`Mức ${m.label}`} disabled={!(m.key in menus)} value={menus[m.key] ?? m.def} onChange={(e) => setMenus((cur) => ({ ...cur, [m.key]: e.target.value as Level }))}>
                      {LEVELS.map((l) => (
                        <option key={l.key} value={l.key}>
                          {l.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>
            </fieldset>
            <ErrorText error={create.error} />
            {create.data && (
              <div className="rounded-md border bg-muted/40 p-3 text-sm" role="status">
                <div className="flex flex-col gap-2" data-testid="new-connection">
                  <div>
                    Token mới (chỉ hiện một lần, lưu lại ngay): <code className="break-all font-mono">{create.data.token}</code>. Kết nối đang chờ Admin duyệt; dán lệnh dưới đây vào máy của bạn.
                  </div>
                  {Object.entries(installCommands(window.location.origin, create.data.token)).map(([k, v]) => (
                    <CopyBlock key={k} label={k} text={v} />
                  ))}
                </div>
              </div>
            )}
            <Button type="submit" disabled={create.isPending || chosen === 0}>
              Tạo kết nối
            </Button>
          </form>
        </div>
      </SettingsSection>
      <TokenTable
        rows={q.data ?? []}
        onRevoke={(id) => revoke.mutate(id)}
        actions={(t) =>
          t.status === "active" || t.status === "pending" ? (
            <Button variant="ghost" onClick={() => setNarrowing(t)}>
              Thu hẹp
            </Button>
          ) : null
        }
      />
      {narrowing && <NarrowForm row={narrowing} busy={narrow.isPending} error={narrow.error} onClose={() => setNarrowing(null)} onSave={(m) => narrow.mutate({ id: narrowing.id, menus: m })} />}
      <ErrorText error={q.error ?? revoke.error} />
    </div>
  );
}

/** Narrow a connection: drop menus or lower levels only (widening means a new connection). */
export function NarrowForm({ row, busy, error, onClose, onSave }: { row: TokenRow; busy: boolean; error: unknown; onClose: () => void; onSave: (m: Record<string, string>) => void }) {
  const [m, setM] = useState<Record<string, string>>({ ...row.menus });
  const rank = (l: string) => LEVELS.findIndex((x) => x.key === l);
  return (
    <Modal title={`Thu hẹp "${row.name}"`} open onClose={onClose}>
      <div className="flex flex-col gap-2 text-sm">
        {Object.entries(row.menus).map(([k, held]) => (
          <div key={k} className="flex items-center gap-2">
            <label className="flex w-56 items-center gap-2">
              <input
                type="checkbox"
                checked={k in m}
                onChange={() =>
                  setM((cur) => {
                    const { [k]: _d, ...rest } = cur;
                    return k in cur ? rest : { ...cur, [k]: held };
                  })
                }
              />
              {MENU_NAME[k] ?? k}
            </label>
            <Select aria-label={`Mức ${MENU_NAME[k] ?? k}`} disabled={!(k in m)} value={m[k] ?? held} onChange={(e) => setM((cur) => ({ ...cur, [k]: e.target.value }))}>
              {LEVELS.filter((l) => rank(l.key) <= rank(held)).map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                </option>
              ))}
            </Select>
          </div>
        ))}
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button disabled={busy || Object.keys(m).length === 0} onClick={() => onSave(m)}>
            Lưu
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function TokenTable({ rows, onRevoke, owner, actions }: { rows: TokenRow[]; onRevoke?: (id: string) => void; owner?: boolean; actions?: (t: TokenRow) => React.ReactNode }) {
  return (
    <Table>
      <thead>
        <tr>
          {owner && <th>Người dùng</th>}
          <th>Tên</th>
          <th>Token</th>
          <th>Menu và mức</th>
          <th>Trạng thái</th>
          <th>Hết hạn</th>
          <th>Dùng gần nhất</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.id}>
            {owner && (
              <td>
                {t.user_name}
                <div className="text-xs text-muted-foreground">{t.user_email}</div>
              </td>
            )}
            <td>{t.name}</td>
            <td className="font-mono text-xs">{t.token_prefix}</td>
            <td className="max-w-xs whitespace-normal text-xs">{Object.keys(t.menus ?? {}).length ? menusText(t.menus) : t.scopes.join(", ")}</td>
            <td>
              <Badge tone={TOKEN_STATUS[t.status].tone}>{TOKEN_STATUS[t.status].label}</Badge>
              {t.decision_note && <div className="text-xs text-muted-foreground">{t.decision_note}</div>}
            </td>
            <td>{fmtTime(t.expires_at)}</td>
            <td>{formatWhen(t.last_used_at)}</td>
            <td className="whitespace-nowrap">
              {actions?.(t)}
              {onRevoke && (t.status === "active" || t.status === "pending") && (
                <Button variant="ghost" onClick={() => onRevoke(t.id)}>
                  Thu hồi
                </Button>
              )}
            </td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={8} className="text-muted-foreground">
              Chưa có token.
            </td>
          </tr>
        )}
      </tbody>
    </Table>
  );
}
