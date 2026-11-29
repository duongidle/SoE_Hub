import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Dựng lại toàn bộ hệ thống test từ đầu (design/du-lieu-he-thong-test.md): làm sạch DB, tài khoản, deal/com/thanh toán/chốt kỳ (phần A, ~25-40 phút),
 * rồi onboarding, form, datahub, Knowledge, AI Hub, thông báo (phần B, ~1 phút). Xác định: seed cố định, chạy lại cho ra cùng dữ liệu.
 *   pnpm --filter @soe/api test-system:all
 * Cần dừng worker trước nếu muốn nhanh (worker đang chạy thì phần A chậm hơn, xem progress.md). Sao lưu DB trước: pg_dump ra ../SoE_hub_backups/.
 */
const dir = fileURLToPath(new URL("./", import.meta.url));
const run = (script: string, args: string[]): void => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "--env-file-if-exists=../../.env", dir + script, ...args], { stdio: "inherit", cwd: fileURLToPath(new URL("../../", import.meta.url)) });
  if (r.status !== 0) throw new Error(script + " thoát với mã " + r.status);
};
const t0 = Date.now();
run("test-system-seed.ts", ["--reset", ...process.argv.slice(2)]);
run("test-system-b.ts", []);
console.log("Toàn hệ thống test dựng xong sau " + ((Date.now() - t0) / 60000).toFixed(1) + " phút.");
