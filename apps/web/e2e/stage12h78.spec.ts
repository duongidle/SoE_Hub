import { toShort } from "@soe/shared";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/** 12H-78: short addresses. An old address with UUIDs still opens and is replaced by the short one. Desktop only. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const PASSWORD = () => `Kiem-thu-12h78-${p}-8842`;
const RUN = Date.now().toString(36);
const email = (who: string) => `${p}.s${who}${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");

let owner: Session;
let hubId = "";
let tableId = "";
let dashId = "";
const DASH = `Doanh thu ${RUN}`;
let sessions: Session[] = [];

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "12H-78 chỉ chạy ở desktop");
  const adm = await createAdmin(API, email("admin"), `Admin 12H78 ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, adm, [
      { email: email("mgr"), name: `Manager 12H78 ${RUN}`, roles: ["manager"] },
      { email: email("owner"), name: `Minh An ${RUN}`, roles: ["user"], manager: email("mgr") },
    ], PASSWORD());
  const api = await new ApiClient(API).login(email("owner"), PASSWORD());
  hubId = (await api.call<{ id: string }>("POST", "/datahubs", { name: `Lead ${RUN}` })).id;
  tableId = (await api.call<{ id: string }>("POST", `/datahubs/${hubId}/tables`, { name: "Deals" })).id;
  await api.call("POST", `/tables/${tableId}/columns`, { name: "Số tiền", type: "number" });
  dashId = (await api.call<{ id: string }>("POST", `/datahubs/${hubId}/dashboards`, { name: DASH })).id;
  owner = await Session.open(browser, p, "owner");
  sessions = [owner];
  await owner.login(email("owner"), PASSWORD());
  await expect(owner.page.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
});

test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

test("link cũ dạng UUID của bảng, datahub và dashboard về dạng ngắn và trang hiện đúng", async () => {
  const pg = owner.page;
  // table: /datahub/<uuid>/<uuid> -> /datahub/bang/<22>
  await pg.goto(`/datahub/${hubId}/${tableId}`);
  await expect(pg).toHaveURL(new RegExp(`/datahub/bang/${toShort(tableId)}$`));
  await expect(pg.getByRole("tab", { name: "Deals" })).toBeVisible();
  // the short address opens by itself (reload)
  await pg.reload();
  await expect(pg).toHaveURL(new RegExp(`/datahub/bang/${toShort(tableId)}$`));
  await expect(pg.getByRole("tab", { name: "Deals" })).toBeVisible();
  // datahub: /datahub/<uuid> -> /datahub/<22> -> opens its first table
  await pg.goto(`/datahub/${hubId}`);
  await expect(pg).toHaveURL(new RegExp(`/datahub/bang/${toShort(tableId)}$`));
  // dashboard inside a datahub: /datahub/<uuid>/dashboard/<uuid> -> /datahub/dashboard/<22>
  await pg.goto(`/datahub/${hubId}/dashboard/${dashId}`);
  await expect(pg).toHaveURL(new RegExp(`/datahub/dashboard/${toShort(dashId)}$`));
  await expect(pg.getByRole("tab", { name: DASH })).toBeVisible();
  // /datahub/<uuid>/dashboard -> short, then the first dashboard
  await pg.goto(`/datahub/${hubId}/dashboard`);
  await expect(pg).toHaveURL(new RegExp(`/datahub/dashboard/${toShort(dashId)}$`));
  // a short datahub address with /dashboard
  await pg.goto(`/datahub/${toShort(hubId)}/dashboard`);
  await expect(pg).toHaveURL(new RegExp(`/datahub/dashboard/${toShort(dashId)}$`));
});
