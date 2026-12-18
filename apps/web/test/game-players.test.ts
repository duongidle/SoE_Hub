import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { boxesOfIssue, doorErrors, fieldError, fieldsFrom, infoToSend, kindOfField, moveRow, rowProblems, rowsFrom } from "../src/pages/game/players";
import { joinProblem, loginHref } from "../src/pages/game/play-model";

const err = (status: number, details: Record<string, unknown>, message = "m") => new ApiError(status, { error: { code: "x", message, details } } as never);

describe("rows of the door (editor)", () => {
  it("lists all seven: the boxes the game has in its order, then the ones that are off", () => {
    const rows = rowsFrom([{ key: "email", required: true }, { key: "extra1", label: "Lớp", required: false }]);
    expect(rows.map((r) => r.key)).toEqual(["email", "extra1", "full_name", "phone", "company", "extra2", "extra3"]);
    expect(rows.map((r) => r.on)).toEqual([true, true, false, false, false, false, false]);
    expect(rows[0]).toMatchObject({ label: "Email", required: true });
  });
  it("saves only the boxes that are on, in order; an own box keeps its name, a standard box has none", () => {
    const rows = moveRow(rowsFrom([{ key: "email", required: true }, { key: "extra1", label: " Lớp  10 ", required: false }]), 1, 0);
    expect(fieldsFrom(rows)).toEqual([{ key: "extra1", label: "Lớp 10", required: false }, { key: "email", required: true }]);
  });
  it("going off and on again keeps the name of an own box (the row stays in the list)", () => {
    const rows = rowsFrom([{ key: "extra2", label: "Lớp", required: true }]);
    const off = rows.map((r) => (r.key === "extra2" ? { ...r, on: false, required: false } : r));
    expect(fieldsFrom(off)).toEqual([]);
    expect(off.find((r) => r.key === "extra2")!.label).toBe("Lớp");
  });
  it("moves a row; an impossible move changes nothing", () => {
    const rows = rowsFrom([]);
    expect(moveRow(rows, 0, 2).map((r) => r.key).slice(0, 3)).toEqual(["email", "phone", "full_name"]);
    expect(moveRow(rows, 0, 9)).toBe(rows);
  });
  it("tells which own box is wrong: no name, a column of the result table, the same name twice", () => {
    const rows = rowsFrom([{ key: "extra1", label: "", required: false }, { key: "extra2", label: "Điểm", required: false }, { key: "extra3", label: "Lớp", required: false }]);
    expect(rowProblems(rows)).toEqual({ extra1: "Đặt tên cho ô.", extra2: "Tên này đã dùng cho một cột khác." });
    expect(rowProblems(rowsFrom([{ key: "extra1", label: "Lớp", required: false }, { key: "extra2", label: "lớp", required: false }]))).toEqual({ extra2: "Tên này đã dùng cho một cột khác." });
    expect(rowProblems(rowsFrom([{ key: "extra1", label: "Họ tên", required: false }]))).toEqual({ extra1: "Tên này đã dùng cho một cột khác." });
  });
  it("points a publish error at the box it names", () => {
    const rows = rowsFrom([{ key: "extra1", label: "Lớp", required: false }, { key: "extra2", label: "Khối", required: false }]);
    expect(boxesOfIssue('Thông tin người chơi: tên ô "Khối" trùng một cột có sẵn của bảng kết quả hoặc một ô khác.', rows)).toEqual(["extra2"]);
    expect(boxesOfIssue("Thông tin người chơi: tên ô tự đặt gồm 1-40 ký tự.", rowsFrom([{ key: "extra1", label: "", required: false }]))).toEqual(["extra1"]);
  });
});

describe("form of the phone", () => {
  const fields = [{ key: "full_name", label: "Họ tên", required: true }, { key: "email", label: "Email", required: false }, { key: "phone", label: "Số điện thoại", required: false }];
  it("picks the keyboard and the autofill by box", () => {
    expect(kindOfField("email")).toEqual({ type: "email", inputMode: "email", autoComplete: "email" });
    expect(kindOfField("phone")).toEqual({ type: "tel", inputMode: "tel", autoComplete: "tel" });
    expect(kindOfField("full_name").autoComplete).toBe("name");
    expect(kindOfField("company").autoComplete).toBe("organization");
    expect(kindOfField("extra1").autoComplete).toBe("off");
  });
  it("checks like the server: required, email shape, phone shape, length", () => {
    expect(fieldError(fields[0]!, "  ")).toBe("Điền Họ tên.");
    expect(fieldError(fields[1]!, "")).toBeNull();
    expect(fieldError(fields[1]!, "abc")).toBe("Email chưa đúng dạng.");
    expect(fieldError(fields[1]!, "a@example.com")).toBeNull();
    expect(fieldError(fields[2]!, "12")).toBe("Số điện thoại chưa đúng.");
    expect(fieldError(fields[2]!, "0909 123 456")).toBeNull();
    expect(fieldError(fields[0]!, "x".repeat(201))).toBe("Họ tên tối đa 200 ký tự.");
  });
  it("collects every error by box and sends only the filled boxes, trimmed", () => {
    expect(doorErrors(fields, "", { email: "x" })).toEqual({ nickname: "Điền biệt danh.", full_name: "Điền Họ tên.", email: "Email chưa đúng dạng." });
    expect(doorErrors(fields, "Vy", { full_name: "A" })).toEqual({});
    expect(infoToSend(fields, { full_name: "  Nguyễn  Văn A ", email: " ", phone: "0909" })).toEqual({ full_name: "Nguyễn Văn A", phone: "0909" });
  });
});

describe("join errors", () => {
  it("puts the error of a box at the box", () => {
    expect(joinProblem(err(400, { reason: "field_required", field: "full_name" }, "Điền Họ tên."))).toEqual({ message: "Điền Họ tên.", field: "full_name" });
    expect(joinProblem(err(409, { reason: "nickname_taken" }))).toEqual({ message: "Biệt danh đã có người dùng.", field: "nickname" });
    expect(joinProblem(err(409, { reason: "locked" })).field).toBeNull();
    expect(joinProblem(err(429, { reason: "pin_rate" })).message).toBe("Nhập sai nhiều lần. Thử lại sau ít phút.");
  });
  it("sends a person back to the same PIN after the sign-in", () => {
    expect(loginHref("123456")).toBe("/dang-nhap?next=%2Fplay%3Fpin%3D123456");
  });
});
