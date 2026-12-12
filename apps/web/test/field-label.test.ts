import { expect, it } from "vitest";
import { fieldLabel } from "../src/lib/dashboard/field-label";

it("turns a role key into its label and keeps other names", () => {
  expect(fieldLabel("role:doanh_thu_duoc_tinh")).toBe("Doanh thu được tính");
  expect(fieldLabel("role:khong_biet")).toBe("Khong biet");
  expect(fieldLabel("Doanh thu")).toBe("Doanh thu");
});
