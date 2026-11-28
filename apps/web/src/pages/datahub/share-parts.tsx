import { ChevronDown, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type * as React from "react";
import { Button } from "@/components/ui/form";
import { Menu, MenuCheckItem, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { PeoplePicker } from "@/components/ui/people-picker";
import { PersonChip, usePersonInfo, type PersonInfo } from "@/components/ui/person";
import { Popover } from "@/components/ui/popover";

/** The width of both share boxes (datahub and dashboard). */
export const SHARE_WIDTH = "max-w-[560px]";

/**
 * The add row of a share box: one field "Thêm người hoặc team" that opens the people picker; once someone is chosen the chips and one row
 * of extra fields (children) with the main button show up. Nothing is shown for an empty choice.
 */
export function AddPeopleRow({ people, onPeople, excludeIds, children, submitLabel, onSubmit, pending, error, pickedTestid, submitTestid }: {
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

/** The list heading and the scroll box of the rows (about 6 rows high, then it scrolls). */
export function AccessList({ children, testid }: { children: ReactNode; testid?: string }) {
  return (
    <section aria-label="Người đang được chia sẻ" className="flex flex-col gap-1">
      <h3 className="text-[13px] font-semibold">Người có quyền truy cập</h3>
      <ul className="-mx-2 flex max-h-[280px] flex-col gap-1 overflow-y-auto" data-testid={testid}>{children}</ul>
    </section>
  );
}

/** The owner always opens the list; no menu, nothing to change. */
export function OwnerRow({ id, name }: { id: string; name?: string | null }) {
  const info = usePersonInfo(id, !name);
  const full = name ?? info.data?.full_name ?? "…";
  return (
    <li className="flex min-h-12 items-center gap-2 rounded-lg px-2" data-testid="share-owner">
      <PersonChip person={{ id, full_name: full }} avatarClassName="size-7" className="text-[13px] font-medium" />
      <span className="ml-auto shrink-0 px-2 text-[13px] text-muted-foreground">Chủ sở hữu</span>
    </li>
  );
}

type PermOption<P extends string> = { value: P; label: string };

function PermMenu<P extends string>({ permission, permissions, menuLabel, busy, onPermission, onRevoke }: { permission: P; permissions: PermOption<P>[]; menuLabel: string; busy?: boolean; onPermission: (p: P) => void; onRevoke: () => void }) {
  const cur = permissions.find((x) => x.value === permission)?.label ?? permission;
  return (
    <Menu trigger={<MenuButton label={menuLabel} disabled={busy}>{cur}</MenuButton>}>
      {permissions.map((p) => (
        <MenuCheckItem key={p.value} checked={p.value === permission} onSelect={() => p.value !== permission && onPermission(p.value)}>{p.label}</MenuCheckItem>
      ))}
      <MenuSeparator />
      <MenuItem danger onSelect={onRevoke}>Thu hồi quyền</MenuItem>
    </Menu>
  );
}

const MenuButton = ({ label, disabled, children, ...rest }: { label: string; disabled?: boolean; children: ReactNode } & React.ComponentProps<"button">) => (
  <button type="button" aria-label={label} disabled={disabled} className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-primary-soft hover:text-foreground disabled:opacity-50 sm:min-h-8" {...rest}>
    {children}
    <ChevronDown size={14} aria-hidden />
  </button>
);

const ROW = "flex min-h-12 items-center gap-2 rounded-lg px-2 py-1 hover:bg-muted/60";

/** One grant of a person: scope name and its permission menu. */
export interface Grant<P extends string> {
  id: string;
  scope: string;
  permission: P;
  menuLabel: string;
  busy?: boolean;
  onPermission: (p: P) => void;
  onRevoke: () => void;
}

/**
 * One person, one row. One grant: "email · scope" and the permission menu. Several grants: "email · 3 bảng" and a button (with the shared
 * permission when all are equal) that unfolds the grants in place, each indented with its own permission menu.
 */
export function PersonAccess<P extends string>({ person, grants, permissions, testid, scopeNoun = "bảng" }: { person: PersonInfo; grants: Grant<P>[]; permissions: PermOption<P>[]; testid: string; scopeNoun?: string }) {
  const [open, setOpen] = useState(false);
  const name = person.full_name;
  const email = person.email ?? "";
  const first = grants[0]!;
  if (grants.length === 1) {
    const sub = first.scope ? `${email} · ${first.scope}` : email;
    return (
      <li className={ROW} data-testid={testid}>
        <div className="min-w-0 flex-1">
          <PersonChip person={person} avatarClassName="size-7" className="text-[13px] font-medium" />
          <div className="mt-0.5 truncate pl-9 text-xs text-muted-foreground" title={sub}>{sub}</div>
        </div>
        <PermMenu permission={first.permission} permissions={permissions} menuLabel={first.menuLabel} busy={first.busy} onPermission={first.onPermission} onRevoke={first.onRevoke} />
      </li>
    );
  }
  const hasAll = grants.some((g) => g.scope === ALL_SCOPE);
  const sub = `${email} · ${hasAll ? ALL_SCOPE : `${grants.length} ${scopeNoun}`}`;
  const same = grants.every((g) => g.permission === first.permission);
  const count = `${grants.length} ${hasAll ? "phạm vi" : scopeNoun}`;
  const summary = same ? `${permissions.find((x) => x.value === first.permission)?.label ?? first.permission} · ${count}` : count;
  return (
    <li className="flex flex-col" data-testid={testid}>
      <div className={ROW}>
        <div className="min-w-0 flex-1">
          <PersonChip person={person} avatarClassName="size-7" className="text-[13px] font-medium" />
          <div className="mt-0.5 truncate pl-9 text-xs text-muted-foreground" title={sub}>{sub}</div>
        </div>
        <MenuButton label={`${name}: ${count}`} aria-expanded={open} onClick={() => setOpen(!open)}>{summary}</MenuButton>
      </div>
      {open && (
        <ul className="flex flex-col">
          {grants.map((g) => (
            <li key={g.id} className="flex min-h-10 items-center gap-2 rounded-lg py-0.5 pl-11 pr-2 hover:bg-muted/60" data-testid={`${testid}-grant`}>
              <span className="min-w-0 flex-1 truncate text-[13px]" title={g.scope}>{g.scope}</span>
              <PermMenu permission={g.permission} permissions={permissions} menuLabel={g.menuLabel} busy={g.busy} onPermission={g.onPermission} onRevoke={g.onRevoke} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The scope text of a share that covers the whole datahub. */
export const ALL_SCOPE = "Cả datahub";
