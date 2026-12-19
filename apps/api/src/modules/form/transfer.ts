import { sql } from "drizzle-orm";
import { registerTransferHandler, type TransferHandler } from "../transfer";

type Raw = Record<string, unknown>;

/**
 * Data transfer (design module1 section 8, module7 9): the forms of the source account (live and in the trash) change owner together with
 * their datahubs, so a form keeps writing to a table its owner still owns. The names the owner had named as graders stay as they are.
 * The keys of "API bên ngoài" sources are deleted. The confirmations of what a public form shows from its sources are cleared (the new owner confirms again at the next publish). A source whose table the new owner does not own stops at run time (`sourceTable`).
 */
export const formTransferHandler: TransferHandler = {
  key: "forms",
  label: "Form",
  async preview(ex, from) {
    const res = await ex.execute(sql`SELECT id, name, deleted_at FROM forms WHERE /*scope:system*/ owner_id = ${from}::uuid ORDER BY created_at`);
    return (res.rows as Raw[]).map((r) => ({ type: "form", id: r.id as string, label: `${r.name as string}${r.deleted_at ? " (trong thùng rác)" : ""}`, action: "move" as const }));
  },
  async execute(ex, from, to, _opts, actor) {
    const res = await ex.execute(sql`SELECT id, name, deleted_at FROM forms WHERE /*scope:system*/ owner_id = ${from}::uuid ORDER BY created_at FOR UPDATE`);
    const items = [];
    for (const r of res.rows as Raw[]) {
      await ex.execute(sql`UPDATE forms SET owner_id = ${to}::uuid, version = version + 1, exposure_acks = '{}'::text[], updated_at = now(), updated_by = ${actor.userId}::uuid WHERE /*scope:system*/ id = ${r.id as string}::uuid`);
      // The new owner is no longer a co-organiser (and needs no share of the tables they own now); the other co-organisers stay (design module14 8a).
      // The keys of the old owner stay with the old owner: the new one enters their own.
      await ex.execute(sql`/*scope:system*/ DELETE FROM form_source_credentials WHERE form_id = ${r.id as string}::uuid`);
      await ex.execute(sql`/*scope:system*/ DELETE FROM form_editors WHERE form_id = ${r.id as string}::uuid AND user_id = ${to}::uuid`);
      await ex.execute(sql`/*scope:system*/ DELETE FROM dh_shares WHERE source_form_id = ${r.id as string}::uuid AND grantee_id = ${to}::uuid`);
      items.push({ type: "form", id: r.id as string, label: `${r.name as string}${r.deleted_at ? " (trong thùng rác)" : ""}`, action: "move" as const });
    }
    return items;
  },
};

registerTransferHandler(formTransferHandler);
