import { ChevronDown, Users, X } from "lucide-react";
import { Children, useState, type ReactNode } from "react";
import type * as React from "react";
import { Button, Modal } from "@/components/ui/form";
import { Menu, MenuCheckItem, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { PeoplePicker } from "@/components/ui/people-picker";
import { PersonChip, usePersonInfo, type PersonInfo } from "@/components/ui/person";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** The width of both share boxes (datahub and dashboard). */
export const SHARE_WIDTH = "max-w-[600px]";

/** The frame of both share boxes (datahub and dashboard): fixed header, the body scrolls as a whole, sections stacked. */
export function ShareFrame({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal title={title} open onClose={onClose} maxWidth={SHARE_WIDTH} fixedHeader>
      <div className="flex flex-col gap-4">{children}</div>
    </Modal>
  );
}

/** A fold at the foot of a share box (row-level rights, Guest setting). Closed unless `defaultOpen`; the label is the button. */
export function FoldSection({ label, testid, defaultOpen, children }: { label: string; testid: string; defaultOpen?: boolean; children: ReactNode }) {
  const [folded, setFolded] = useState<boolean | null>(null);
  const open = folded ?? !!defaultOpen;
  return (
    <section aria-label={label} className="border-t border-border-soft pt-2" data-testid={testid}>
      <button type="button" aria-expanded={open} onClick={() => setFolded(!open)} className="flex min-h-11 w-full cursor-pointer items-center justify-between rounded-md text-[13px] font-semibold hover:text-primary sm:min-h-9">
        {label}
        <ChevronDown size={16} aria-hidden className={cn("text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="flex flex-col gap-2 pt-1">{children}</div>}
    </section>
  );
}

/**
 * The add row of a share box: one field "Thêm người hoặc team" that opens the people picker; once someone is chosen the chips and one row
 * of extra fields (children) with the main button show up. Nothing is shown for an empty choice.
 */
export function AddPeopleRow({ people, onPeople, excludeIds, children, submitLabel, onSubmit, pending, error, pickedTestid, submitTestid, noted, teams, accept }: {
  people: PersonInfo[];
  onPeople: (p: PersonInfo[]) => void;
  excludeIds: readonly string[];
  children?: ReactNode;
  submitLabel: string;
  onSubmit: () => void;
  pending: boolean;
  error?: ReactNode;
  pickedTestid: string;
  submitTestid?: string;
  /** People who already have access here (id to the permission they have): shown in the picker as taken, not offered. */
  noted?: Record<string, string>;
  /** `false` = no "Chọn cả team" (a role that is for named people). */
  teams?: boolean;
  /** Drops people the role may not be given to. */
  accept?: (p: PersonInfo) => boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Thêm người" className="flex flex-col gap-2">
      <Popover
        label="Chọn người để chia sẻ"
        open={open}
        onOpenChange={setOpen}
        modal
        width="w-auto"
        trigger={
          <button type="button" aria-label="Chọn người" className="flex min-h-11 w-full cursor-pointer items-center rounded-[9px] border border-border bg-card px-3 text-left text-[13px] text-muted-foreground hover:border-primary-border sm:min-h-9">
            {people.length ? `Đã chọn ${people.length} người, sửa danh sách` : "Thêm người hoặc team"}
          </button>
        }
      >
        <PeoplePicker
          value={people}
          excludeIds={excludeIds}
          noted={noted}
          teams={teams}
          accept={accept}
          onDone={(list) => {
            onPeople(list);
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      </Popover>
      {people.length > 0 && (
        <>
          <ul aria-label="Người sẽ được chia sẻ" className="flex flex-wrap gap-1" data-testid={pickedTestid}>
            {people.map((p) => (
              <li key={p.id} className="inline-flex max-w-full items-center rounded-full bg-muted pr-1 text-[13px]">
                <PersonChip person={p} />
                <button type="button" aria-label={`Bỏ ${p.full_name}`} onClick={() => onPeople(people.filter((x) => x.id !== p.id))} className="inline-flex size-5 items-center justify-center rounded-full hover:bg-border"><X size={12} aria-hidden /></button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            {children}
            <Button onClick={onSubmit} loading={pending} data-testid={submitTestid} className="ml-auto">{submitLabel}</Button>
          </div>
        </>
      )}
      {error}
    </section>
  );
}

/** One line that counts the list below: "10 người truy cập được: 1 chủ sở hữu, 9 xem". The parts come from the list itself, so the numbers always match it. */
export function AccessSummary({ total, parts }: { total: number; parts: { n: number; label: string }[] }) {
  return (
    <div data-testid="share-summary" className="flex items-center gap-2.5 rounded-xl bg-muted px-3 py-2.5 text-[13px]">
      <Users size={16} aria-hidden className="shrink-0 text-muted-foreground" />
      <span>
        <b className="num">{total}</b> người truy cập được: {parts.map((p, i) => <span key={p.label}>{i > 0 && ", "}<b className="num">{p.n}</b> {p.label}</span>)}
      </span>
    </div>
  );
}

/** The list heading and the rows (the box scrolls as a whole, no inner scroll). A long list shows the first rows and "Xem thêm N người". */
export function AccessList({ children, testid, limit = 6 }: { children: ReactNode; testid?: string; limit?: number }) {
  const [all, setAll] = useState(false);
  const items = Children.toArray(children);
  const hidden = all ? 0 : Math.max(0, items.length - limit);
  return (
    <section aria-label="Người đang được chia sẻ" className="flex flex-col gap-1">
      <h3 className="text-[13px] font-semibold">Người có quyền truy cập</h3>
      <ul className="-mx-2 flex flex-col gap-1" data-testid={testid}>{hidden > 0 ? items.slice(0, limit) : children}</ul>
      {hidden > 0 && <button type="button" onClick={() => setAll(true)} className="self-start rounded px-1 py-1 text-xs text-primary hover:underline">Xem thêm {hidden} người</button>}
    </section>
  );
}

const ROW = "flex min-h-14 items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60";

/** The owner always opens the list; no menu, nothing to change. */
export function OwnerRow({ id, name }: { id: string; name?: string | null }) {
  const info = usePersonInfo(id, true);
  const full = name ?? info.data?.full_name ?? "…";
  const email = info.data?.email ?? "";
  return (
    <li className={cn(ROW, "hover:bg-transparent")} data-testid="share-owner">
      <div className="min-w-0 flex-1">
        <PersonChip person={{ id, full_name: full }} avatarClassName="size-7" className="text-[13px] font-medium" />
        {/* the email line is always there (even empty) so the owner row is as tall as the others */}
        <div className="min-h-4 truncate pl-9 text-xs text-muted-foreground" title={email}>{email}</div>
      </div>
      <span className="ml-auto shrink-0 px-2 text-[13px] text-muted-foreground">Chủ sở hữu</span>
    </li>
  );
}

type PermOption<P extends string> = { value: P; label: string };

function PermMenu<P extends string>({ permission, permissions, menuLabel, busy, onPermission, onRevoke, revokeLabel }: { permission: P; permissions: PermOption<P>[]; menuLabel: string; busy?: boolean; onPermission: (p: P) => void; onRevoke: () => void; revokeLabel?: string }) {
  const cur = permissions.find((x) => x.value === permission)?.label ?? permission;
  return (
    <Menu trigger={<MenuButton label={menuLabel} disabled={busy}>{cur}</MenuButton>}>
      {permissions.map((p) => (
        <MenuCheckItem key={p.value} checked={p.value === permission} onSelect={() => p.value !== permission && onPermission(p.value)}>{p.label}</MenuCheckItem>
      ))}
      <MenuSeparator />
      <MenuItem danger onSelect={onRevoke}>{revokeLabel ?? "Thu hồi quyền"}</MenuItem>
    </Menu>
  );
}

const MenuButton = ({ label, disabled, children, ...rest }: { label: string; disabled?: boolean; children: ReactNode } & React.ComponentProps<"button">) => (
  <button type="button" aria-label={label} disabled={disabled} className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-primary-soft hover:text-foreground disabled:opacity-50 sm:min-h-8" {...rest}>
    {children}
    <ChevronDown size={14} aria-hidden />
  </button>
);

/** The grant of one person: its permission menu. `inherited` = it comes from a wider scope: the permission is plain text, with that note. */
export interface Grant<P extends string> {
  permission: P;
  menuLabel: string;
  busy?: boolean;
  inherited?: string;
  /** A role that cannot be changed from here (no menu): its name as plain text. */
  readonly?: boolean;
  /** The text of the last menu item (default "Thu hồi quyền"). */
  revokeLabel?: string;
  /** The wider grant is stronger than this one, so the person really has it: shown as a small note. */
  stronger?: string;
  onPermission: (p: P) => void;
  onRevoke: () => void;
}

/** One person, one row: avatar, name above and email below on the left; the permission (a menu, or plain text when inherited) centred on the right. */
export function PersonAccess<P extends string>({ person, grant, permissions, testid }: { person: PersonInfo; grant: Grant<P>; permissions: PermOption<P>[]; testid: string }) {
  const label = permissions.find((x) => x.value === grant.permission)?.label ?? grant.permission;
  const email = person.email ?? "";
  return (
    <li className={ROW} data-testid={testid}>
      <div className="min-w-0 flex-1">
        <PersonChip person={person} avatarClassName="size-7" className="text-[13px] font-medium" />
        <div className="min-h-4 truncate pl-9 text-xs text-muted-foreground" title={email}>{email}</div>
      </div>
      {grant.inherited || grant.readonly ? (
        <div className="flex shrink-0 flex-col items-end px-2 text-[13px] text-muted-foreground">
          <span>{label}</span>
          {grant.inherited && <span className="text-[11px]">{grant.inherited}</span>}
        </div>
      ) : (
        <div className="flex shrink-0 flex-col items-end">
          <PermMenu permission={grant.permission} permissions={permissions} menuLabel={grant.menuLabel} busy={grant.busy} onPermission={grant.onPermission} onRevoke={grant.onRevoke} revokeLabel={grant.revokeLabel} />
          {grant.stronger && <span className="px-2 text-[11px] text-muted-foreground">{grant.stronger}</span>}
        </div>
      )}
    </li>
  );
}
