import path from "node:path";
import { expect, test, type Request } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Bấm liên tục Trạng thái và Ưu tiên trong chi tiết việc (Dương, 19/12/2026): trước đây mỗi lần bấm tải lại cả Workhub, đủ để chạm trần 300 request mỗi phút
 * và ngăn chi tiết biến thành "Không tải được việc. Gọi quá nhanh". Chạy với trần thật: `RATE_LIMIT_MAX=300 E2E_DB_NAME=soe_hub_e2e_rl E2E_API_PORT=3190 E2E_WEB_PORT=5290 ...`.
 * Số request trong lúc bấm và sau đó được in ra dòng "BURST".
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-burst-${p}-4417`;
const email = (who: string) => `${p}.burst${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let lead: ApiClient;
let leadS: Session;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Chỉ cần desktop");
  const admin = await createAdmin(API, email("admin"), `Admin Burst ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager Burst ${RUN}`, roles: ["manager"] },
      { email: email("lead"), name: `Leader Burst ${RUN}`, roles: ["leader"], manager: email("mgr") },
    ],
    PASSWORD(),
  );
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  leadS = await Session.open(browser, p, "lead");
  await leadS.login(email("lead"), PASSWORD());
});
test.afterAll(async () => {
  await leadS?.close();
});

test("bấm Trạng thái và Ưu tiên 30 lượt liền: không lỗi, không 429, giá trị cuối đúng sau khi tải lại", async () => {
  const me = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  const t = await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: `Việc bấm liền ${RUN}`, assignee_id: me });
  const page = leadS.page;
  await page.goto(`/workhub?viec=${idToPath(t.id)}`);
  const panel = page.getByTestId("task-panel");
  await expect(panel.getByRole("radio", { name: "Cần làm" })).toBeVisible();

  // Mạng thật có độ trễ: mỗi lệnh ghi mất 300 ms, các lần bấm trong lúc đó phải gộp lại.
  await page.route("**/api/v1/workspace/tasks/**", async (route) => {
    if (route.request().method() !== "GET") await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  const reqs: string[] = [];
  const on = (r: Request) => {
    if (r.url().includes("/api/v1/") && !r.url().includes("/api/v1/events")) reqs.push(`${r.method()} ${new URL(r.url()).pathname.replace("/api/v1", "")}`);
  };
  page.on("request", on);
  const prio = ["Cao", "Trung bình", "Thấp"];
  for (let i = 0; i < 30; i++) {
    await panel.getByRole("radio", { name: i % 2 === 0 ? "Đang làm" : "Cần làm" }).click();
    await panel.getByRole("button", { name: prio[i % 3]!, exact: true }).click();
    await expect(panel.getByText("Không tải được việc")).toBeHidden();
  }
  // Hết tín hiệu và lệnh ghi còn lại.
  await page.waitForTimeout(4000);
  page.off("request", on);
  const writes = reqs.filter((r) => !r.startsWith("GET"));
  const summary: Record<string, number> = {};
  for (const r of reqs) summary[r] = (summary[r] ?? 0) + 1;
  console.warn(`BURST total=${reqs.length} writes=${writes.length} ${JSON.stringify(summary)}`);

  await expect(panel.getByText("Không tải được việc")).toBeHidden();
  await expect(panel.getByRole("radio", { name: "Cần làm" })).toBeChecked();
  leadS.check(); // không có phản hồi 429 hay lỗi mạng nào
  expect(writes.length).toBeLessThan(40); // 60 lần bấm

  await page.reload();
  const panel2 = page.getByTestId("task-panel");
  await expect(panel2.getByRole("radio", { name: "Cần làm" })).toBeChecked();
  await expect(panel2.getByRole("button", { name: "Thấp", exact: true })).toHaveAttribute("aria-pressed", "true");
  leadS.check();
});
