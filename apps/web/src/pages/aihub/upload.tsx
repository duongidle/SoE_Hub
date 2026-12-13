import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, Folder, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, ErrorText, Field, Input, Modal, Select, Textarea } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import { CLIENT_LABEL, GROUP_LABEL, IssueList, issuesOf, type CheckResult } from "../library/common";

type Pkg = { kind: "zip"; name: string; zip_base64: string } | { kind: "files"; name: string; files: { path: string; content: string; encoding: "utf8" | "base64" }[] };
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

const toBase64 = (buf: ArrayBuffer) => {
  let s = "";
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
async function readFiles(list: { path: string; file: File }[]): Promise<Pkg> {
  // A folder is dropped as "<folder>/SKILL.md": the folder name is not part of the package.
  const roots = new Set(list.map((x) => x.path.split("/")[0]));
  const strip = roots.size === 1 && list.every((x) => x.path.includes("/"));
  const files = await Promise.all(
    list.map(async ({ path, file }) => {
      const p = strip ? path.split("/").slice(1).join("/") : path;
      return IMAGE.test(p) ? { path: p, content: toBase64(await file.arrayBuffer()), encoding: "base64" as const } : { path: p, content: await file.text(), encoding: "utf8" as const };
    }),
  );
  return { kind: "files", name: `${[...roots][0] ?? "thư mục"} (${files.length} file)`, files };
}
type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?: (cb: (f: File) => void) => void; createReader?: () => { readEntries: (cb: (e: Entry[]) => void) => void } };
async function walk(entry: Entry, prefix: string, out: { path: string; file: File }[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res) => entry.file!(res));
    out.push({ path: prefix + entry.name, file });
  } else if (entry.isDirectory) {
    const reader = entry.createReader!();
    for (;;) {
      const batch = await new Promise<Entry[]>((res) => reader.readEntries(res));
      if (!batch.length) break;
      for (const e of batch) await walk(e, `${prefix}${entry.name}/`, out);
    }
  }
}

/**
 * Dialog to upload a skill (zip, folder, or dropped folder), run the check and send it (mockup soe_hub_ai_hub_popup_tai_len_skill: frame only, the body follows Module 8).
 * `id` sends a new package for an existing skill of mine. After a send it refreshes the lists (`aihub`, `skill`), calls `onDone` and closes.
 */
export function SkillUploadDialog({ id: initialId, name, onClose, onDone }: { id?: string; name?: string; onClose: () => void; onDone?: (postId: string) => void }) {
  const qc = useQueryClient();
  const [id, setId] = useState(initialId);
  const [pkg, setPkg] = useState<Pkg | null>(null);
  const [form, setForm] = useState({ group: "", tags: "", clients: [] as string[], version: "1.0.0", change_note: "", replaces: "" });
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const folder = useRef<HTMLInputElement>(null);
  const zipIn = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const meId = useMe().data?.user.id;
  const published = useQuery({ queryKey: ["aihub", "published-names", meId], queryFn: () => api<{ id: string; name: string }[]>("GET", `/aihub/search?limit=50&sort=newest&author_id=${meId}`), enabled: !!meId });
  const skillName = useQuery({ queryKey: ["aihub", "skill", initialId], queryFn: () => api<{ name: string; display_name: string | null }>("GET", `/aihub/skills/${initialId}`), enabled: !!initialId, retry: false });
  const shownName = name ?? skillName.data?.name;
  const [dn, setDn] = useState<string | null>(null); // null: chưa sửa, giữ tên hiển thị đang có
  const displayName = dn ?? skillName.data?.display_name ?? "";
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const body = () => ({
    ...(pkg ? (pkg.kind === "zip" ? { zip_base64: pkg.zip_base64 } : { files: pkg.files }) : {}),
    ...(dn !== null ? { display_name: dn.trim() || null } : {}),
    group: form.group || null,
    tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
    clients: form.clients,
    version: form.version,
    change_note: form.change_note,
    replaces: form.replaces || null,
  });
  const pick = async (fn: () => Promise<Pkg>) => {
    setReadErr(null);
    try { setPkg(await fn()); setCheck(null); } catch (e) { setReadErr(e instanceof Error ? e.message : "Không đọc được gói."); }
  };
  const onZip = (f: File) => void pick(async () => ({ kind: "zip", name: f.name, zip_base64: toBase64(await f.arrayBuffer()) }));
  const dry = useMutation({
    mutationFn: () => api<{ ok: boolean } & CheckResult>("POST", "/aihub/skills/submit", { id, check_only: true, ...body() }),
    onSuccess: (r) => setCheck(r),
  });
  const send = useMutation({
    mutationFn: () => api<{ post_id: string; published: boolean; check: CheckResult }>("POST", "/aihub/skills/submit", { id, ...body() }),
    onSuccess: (r) => {
      setId(r.post_id);
      notify.ok(r.published ? "Đã xuất bản" : "Đã gửi duyệt");
      void qc.invalidateQueries({ queryKey: ["aihub"] });
      void qc.invalidateQueries({ queryKey: ["skill"] });
      onDone?.(r.post_id);
      onClose();
    },
    onError: (e) => setCheck(issuesOf(e)),
  });
  useEffect(() => { if (check) result.current?.scrollIntoView({ block: "nearest" }); }, [check]);
  const ready = !!pkg || !!id;
  const busy = dry.isPending || send.isPending;
  const title = initialId ? "Gửi bản mới của skill" : "Tải lên skill";
  const lbl = "text-xs font-medium text-foreground";
  const clientCard = (k: string, v: string) => {
    const on = form.clients.includes(k);
    return (
      <label key={k} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] leading-tight transition-colors", on ? "border-primary-border bg-primary-soft" : "border-border bg-card hover:bg-primary-soft/50")}>
        <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={on} onChange={(e) => set({ clients: e.target.checked ? [...form.clients, k] : form.clients.filter((c) => c !== k) })} />
        {v}
      </label>
    );
  };
  const summary = check && (check.errors.length ? <><CircleX size={16} aria-hidden className="shrink-0 text-bad" />{check.errors.length} lỗi, {check.warnings.length} cảnh báo</> : check.warnings.length ? <><TriangleAlert size={16} aria-hidden className="shrink-0 text-warn" />Đạt, {check.warnings.length} cảnh báo</> : <><CircleCheck size={16} aria-hidden className="shrink-0 text-ok" />Đạt kiểm tra tự động</>);
  return (
    <Modal
      title={title}
      open
      onClose={onClose}
      maxWidth="max-w-[640px]"
      headerNode={
        <span className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-primary-soft text-primary"><Upload size={20} aria-hidden /></span>
          <span className="min-w-0">
            <span className="block text-base font-semibold leading-tight">{title}{initialId && shownName ? <span className="font-mono"> {shownName}</span> : null}</span>
            <span className="mt-0.5 block text-[13px] font-normal text-muted-foreground">Đóng gói tệp <code className="rounded bg-primary-soft px-1 font-mono text-[12px] text-primary">SKILL.md</code> để chia sẻ cho đội ngũ trên AI Hub</span>
          </span>
        </span>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            {check ? <span className="flex items-center gap-1.5 text-foreground">{summary}</span> : <span>Chọn gói rồi bấm <b className="font-semibold text-foreground">"Kiểm tra"</b> trước khi gửi duyệt.</span>}
          </p>
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button variant="secondary" className="!border-primary-border !bg-primary-soft !text-primary" loading={dry.isPending} disabled={!ready || send.isPending} onClick={() => dry.mutate()} data-testid="check">Kiểm tra</Button>
          <Button loading={send.isPending} disabled={!ready || busy} onClick={() => send.mutate()} data-testid="submit">Gửi duyệt</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div
          className="flex gap-3 rounded-card border border-dashed border-primary-border bg-primary-soft/40 p-4 text-sm"
          data-testid="dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const items = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry() as Entry | null).filter((x): x is Entry => !!x);
            const zip = [...e.dataTransfer.files].find((f) => /\.zip$/i.test(f.name));
            if (zip) return onZip(zip);
            void pick(async () => { const out: { path: string; file: File }[] = []; for (const en of items) await walk(en, "", out); return readFiles(out); });
          }}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-card text-primary"><Upload size={20} aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Gói skill<span className="text-bad" aria-hidden> *</span></div>
            <p className="mt-1 text-[13px] text-muted-foreground">Chọn file zip, chọn thư mục, hoặc kéo thả vào đây. Thư mục có <b className="font-semibold text-foreground">SKILL.md</b> ở gốc, đầu file có <code className="font-mono text-[12px] text-primary">name</code> và <code className="font-mono text-[12px] text-primary">description</code>.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input ref={zipIn} type="file" accept=".zip" aria-label="Chọn file zip" data-testid="zip-input" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onZip(f); e.target.value = ""; }} />
              <Button type="button" variant="secondary" onClick={() => zipIn.current?.click()}><Upload size={14} aria-hidden />{pkg ? "Đổi file zip" : "Chọn file zip"}</Button>
              <Button type="button" variant="secondary" onClick={() => folder.current?.click()}><Folder size={14} aria-hidden />Chọn thư mục</Button>
              <input
                ref={folder}
                type="file"
                className="hidden"
                aria-label="Chọn thư mục"
                // @ts-expect-error webkitdirectory is not in the React types
                webkitdirectory=""
                multiple
                onChange={(e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) void pick(() => readFiles(fs.map((file) => ({ path: (file as File & { webkitRelativePath: string }).webkitRelativePath || file.name, file })))); e.target.value = ""; }}
              />
              {pkg ? <span className="min-w-0 text-[13px] font-medium [overflow-wrap:anywhere]" data-testid="pkg-name">Đã chọn: {pkg.name}</span> : <span className="text-[13px] text-muted-foreground">{initialId ? "Không chọn gói mới thì chỉ lưu và gửi lại các trường bên dưới." : "Chưa có tệp nào được chọn"}</span>}
            </div>
            {readErr && <p role="alert" className="mt-2 text-[13px] text-bad">{readErr}</p>}
          </div>
        </div>
        <div className="flex flex-col gap-4 rounded-card bg-card p-4 shadow-surface">
          <Field label="Tên hiển thị" hint="Tiếng Việt có dấu, tối đa 80 ký tự. Để trống thì hiện tên skill."><Input maxLength={80} placeholder="Ví dụ: Tính com dự kiến" value={displayName} onChange={(e) => setDn(e.target.value)} data-testid="f-display-name" /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nhóm" required>
              <Select value={form.group} onChange={(e) => set({ group: e.target.value })} data-testid="f-group">
                <option value="">Chọn nhóm phân hệ...</option>
                {Object.entries(GROUP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Phiên bản" required><Input value={form.version} onChange={(e) => set({ version: e.target.value })} data-testid="f-version" /></Field>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2"><span className={lbl}>Thẻ</span><span className="text-xs text-muted-foreground">Cách nhau dấu phẩy</span></div>
            <Input aria-label="Thẻ" placeholder="Ví dụ: bant, deal, hoa-hong..." value={form.tags} onChange={(e) => set({ tags: e.target.value })} data-testid="f-tags" />
          </div>
          <fieldset>
            <legend className={cn(lbl, "mb-1.5")}>Client dùng được</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.entries(CLIENT_LABEL).map(([k, v]) => clientCard(k, v))}</div>
          </fieldset>
          {(published.data?.length || form.replaces) ? <Field label="Phiên bản mới của skill đã có" hint="Chọn nếu đây là bản cập nhật: skill cũ được lưu trữ khi bản này xuất bản">
            <Select value={form.replaces} onChange={(e) => set({ replaces: e.target.value })} data-testid="f-replaces">
              <option value="">Không, đây là skill mới</option>
              {published.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field> : null}
          <Field label="Ghi chú thay đổi"><Textarea rows={3} placeholder="Mô tả ngắn gọn tính năng chính hoặc điểm cải tiến trong phiên bản này..." value={form.change_note} onChange={(e) => set({ change_note: e.target.value })} /></Field>
        </div>
        <div ref={result} className="flex flex-col gap-2 empty:hidden" aria-label="Kết quả kiểm tra" role="region">
          <IssueList check={check} all />
          <ErrorText error={dry.error ?? (issuesOf(send.error) ? null : send.error)} />
        </div>
      </div>
    </Modal>
  );
}
