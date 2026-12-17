import { describe, expect, it } from "vitest";
import type { FormConfig, Question } from "../src/pages/form/model";
import {
  GAME_LIMITS, acceptedOf, addOption, canAddOption, canRemoveOption, changeKind, clampText, duplicateQuestion, imageProblem, kindOf, moveQuestion, reorderQuestion, newQuestion, pointsOf, removeOption, rightIds, saveBlocker, setAccepted, setLabel, setOptionLabel, setPoints, setTime, tidy, tidyConfig, timeOf, toggleRight,
} from "../src/pages/game/model";

const cfg = (...blocks: Question[]): FormConfig => ({ title: "G", description: "", appearance: {}, blocks });

describe("kinds of question", () => {
  it("a new question of each kind has the defaults and tells its own kind", () => {
    for (const k of ["quiz", "multi", "true_false", "poll", "type_answer"] as const) expect(kindOf(newQuestion(k))).toBe(k);
    const quiz = newQuestion("quiz");
    expect(quiz.input).toBe("single_select");
    expect(quiz.options).toHaveLength(2);
    expect(timeOf(quiz)).toBe(20);
    expect(pointsOf(quiz)).toBe(1000);
  });
  it("true/false has the two fixed options Đúng and Sai", () => {
    const q = newQuestion("true_false");
    expect(q.options!.map((o) => o.label)).toEqual(["Đúng", "Sai"]);
    expect(canAddOption(q)).toBe(false);
    expect(canRemoveOption(q)).toBe(false);
  });
  it("a poll has no points and no right answer; a typed answer has an empty accepted answer and at least 20 seconds", () => {
    const poll = newQuestion("poll");
    expect(pointsOf(poll)).toBe(0);
    expect(poll.answer).toBeUndefined();
    const typed = newQuestion("type_answer");
    expect(typed.input).toBe("text");
    expect(acceptedOf(typed)).toEqual([""]);
    expect(typed.options).toBeUndefined();
    expect(timeOf(typed)).toBeGreaterThanOrEqual(20);
  });
  it("a quiz at 0 points without a right answer yet stays a quiz (the editor marks the kind)", () => {
    expect(kindOf(setPoints(newQuestion("quiz"), 0))).toBe("quiz");
  });
  it("an unmarked question is told by its input, answer and points like the server does", () => {
    expect(kindOf({ id: "a", type: "question", input: "single_select", label: "x", options: [{ id: "1", label: "A" }, { id: "2", label: "B" }], answer: "1" })).toBe("quiz");
    expect(kindOf({ id: "a", type: "question", input: "single_select", label: "x", options: [{ id: "1", label: "A" }, { id: "2", label: "B" }], points_mode: 0 })).toBe("poll");
    expect(kindOf({ id: "a", type: "question", input: "multi_select", label: "x", options: [{ id: "1", label: "A" }, { id: "2", label: "B" }], answer: ["1"] })).toBe("multi");
    expect(kindOf({ id: "a", type: "question", input: "single_select", label: "x", options: [{ id: "1", label: "Đúng" }, { id: "2", label: "Sai" }], answer: "1" })).toBe("true_false");
  });
});

describe("switching the kind keeps what carries over", () => {
  it("quiz to multi keeps the text, the options and the right answer", () => {
    let q = setLabel(newQuestion("quiz"), "Câu hỏi?");
    const id = q.options![1]!.id!;
    q = toggleRight(q, id);
    const m = changeKind(q, "multi");
    expect(m.label).toBe("Câu hỏi?");
    expect(m.input).toBe("multi_select");
    expect(m.options).toEqual(q.options);
    expect(m.answer).toEqual([id]);
    expect(changeKind(m, "quiz").answer).toBe(id);
  });
  it("quiz to poll drops the answer and the points; poll back to quiz gives the points back", () => {
    let q = newQuestion("quiz");
    q = toggleRight(q, q.options![0]!.id!);
    const p = changeKind(q, "poll");
    expect(p.answer).toBeUndefined();
    expect(pointsOf(p)).toBe(0);
    expect(p.options).toEqual(q.options);
    expect(pointsOf(changeKind(p, "quiz"))).toBe(1000);
  });
  it("to a typed answer lifts the time to 20 seconds and drops the options; back gives two options", () => {
    const q = setTime(newQuestion("quiz"), 10);
    const t = changeKind(q, "type_answer");
    expect(timeOf(t)).toBe(20);
    expect(t.options).toBeUndefined();
    const back = changeKind(t, "quiz");
    expect(back.options).toHaveLength(2);
    expect(back.answer).toBeUndefined();
  });
  it("a quiz never keeps options named Đúng and Sai (they would read as true/false)", () => {
    const tf = newQuestion("true_false");
    const quiz = changeKind(tf, "quiz");
    expect(kindOf(quiz)).toBe("quiz");
    expect(quiz.options!.map((o) => o.label)).not.toEqual(["Đúng", "Sai"]);
  });
  it("to the same kind changes nothing", () => {
    const q = newQuestion("multi");
    expect(changeKind(q, "multi")).toBe(q);
  });
});

describe("limits at the input", () => {
  it("cuts the question to 120, an option to 75, an accepted answer to 20", () => {
    expect(setLabel(newQuestion(), "x".repeat(200)).label).toHaveLength(GAME_LIMITS.label);
    const q = newQuestion();
    expect(setOptionLabel(q, q.options![0]!.id!, "y".repeat(100)).options![0]!.label).toHaveLength(GAME_LIMITS.option);
    expect(acceptedOf(setAccepted(newQuestion("type_answer"), ["z".repeat(50)]))[0]).toHaveLength(GAME_LIMITS.accepted);
    expect(clampText("abc", 5)).toBe("abc");
  });
  it("allows 2 to 6 options and 4 accepted answers", () => {
    let q = newQuestion("quiz");
    for (let i = 0; i < 10; i++) q = addOption(q);
    expect(q.options).toHaveLength(6);
    expect(canAddOption(q)).toBe(false);
    for (let i = 0; i < 10; i++) q = removeOption(q, q.options![0]!.id!);
    expect(q.options).toHaveLength(2);
    expect(acceptedOf(setAccepted(newQuestion("type_answer"), ["a", "b", "c", "d", "e"]))).toHaveLength(4);
  });
  it("time stays between 5 and 240 seconds (20 for a typed answer); a poll keeps 0 points", () => {
    expect(timeOf(setTime(newQuestion("quiz"), 1))).toBe(5);
    expect(timeOf(setTime(newQuestion("quiz"), 999))).toBe(240);
    expect(timeOf(setTime(newQuestion("type_answer"), 10))).toBe(20);
    expect(pointsOf(setPoints(newQuestion("poll"), 2000))).toBe(0);
    expect(pointsOf(setPoints(newQuestion("quiz"), 2000))).toBe(2000);
    expect(pointsOf(setPoints(newQuestion("quiz"), 1234))).toBe(1234);
    expect(pointsOf(setPoints(newQuestion("quiz"), 9999))).toBe(2000);
    expect(pointsOf(setPoints(newQuestion("quiz"), -5))).toBe(0);
    expect(pointsOf(setPoints(newQuestion("quiz"), Number.NaN))).toBe(1000);
  });
  it("only JPEG, PNG, WebP and GIF up to 5 MB are pictures", () => {
    expect(imageProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(imageProblem({ type: "image/gif", size: 5 * 1024 * 1024 })).toBeNull();
    expect(imageProblem({ type: "image/svg+xml", size: 1000 })).not.toBeNull();
    expect(imageProblem({ type: "image/jpeg", size: 5 * 1024 * 1024 + 1 })).not.toBeNull();
  });
});

describe("right answers", () => {
  it("a quiz holds one right answer, a multi quiz any number, a poll none", () => {
    let q = newQuestion("quiz");
    const [a, b] = q.options!.map((o) => o.id!);
    q = toggleRight(toggleRight(q, a!), b!);
    expect(rightIds(q)).toEqual([b]);
    expect(rightIds(toggleRight(q, b!))).toEqual([]);
    let m = newQuestion("multi");
    const [x, y] = m.options!.map((o) => o.id!);
    m = toggleRight(toggleRight(m, x!), y!);
    expect(rightIds(m)).toEqual([x, y]);
    expect(rightIds(toggleRight(m, x!))).toEqual([y]);
    const p = newQuestion("poll");
    expect(toggleRight(p, p.options![0]!.id!)).toBe(p);
  });
  it("removing an option removes it from the right answers", () => {
    let m = newQuestion("multi");
    m = addOption(m);
    const ids = m.options!.map((o) => o.id!);
    m = toggleRight(toggleRight(m, ids[0]!), ids[2]!);
    expect(rightIds(removeOption(m, ids[0]!))).toEqual([ids[2]]);
  });
});

describe("before saving", () => {
  it("tidy cuts what is too long and keeps a poll free of answers and points", () => {
    const q = newQuestion("quiz");
    const long = { ...q, label: "a".repeat(300), time_limit: 1, options: q.options!.map((o) => ({ ...o, label: "b".repeat(120) })) } as Question;
    const t = tidy(long);
    expect(t.label).toHaveLength(120);
    expect(t.options![0]!.label).toHaveLength(75);
    expect(t.time_limit).toBe(5);
    const poll = tidy({ ...newQuestion("poll"), points_mode: 1000 } as Question);
    expect(poll.answer).toBeUndefined();
    expect(poll.points_mode).toBe(0);
  });
  it("tidy drops a right answer that no longer matches an option and trims accepted answers", () => {
    const q = { ...newQuestion("quiz"), answer: "gone" } as Question;
    expect(tidy(q).answer).toBeUndefined();
    const t = tidy({ ...newQuestion("type_answer"), answer: ["  ARR  ", "MRR"] } as Question);
    expect(t.answer).toEqual(["ARR", "MRR"]);
  });
  it("tidyConfig keeps only questions", () => {
    const c = { ...cfg(newQuestion("quiz")), blocks: [{ id: "h", type: "heading", text: "x" }, newQuestion("quiz")] } as unknown as FormConfig;
    expect(tidyConfig(c).blocks).toHaveLength(1);
  });
  it("an empty option stops the save and names the question", () => {
    const a = newQuestion("quiz");
    const bad = { ...newQuestion("quiz") } as Question;
    bad.options = [{ id: "o1", label: "" }, { id: "o2", label: "ok" }];
    expect(saveBlocker(cfg(a, bad))).toContain("Câu 2");
    expect(saveBlocker(cfg(a))).toBeNull();
  });
  it("moves a question up and down inside its list", () => {
    const [a, b, c] = [newQuestion(), newQuestion(), newQuestion()];
    const order = (x: FormConfig) => x.blocks.map((k) => k.id);
    expect(order(moveQuestion(cfg(a!, b!, c!), c!.id, -1))).toEqual([a!.id, c!.id, b!.id]);
    expect(order(moveQuestion(cfg(a!, b!, c!), a!.id, -1))).toEqual([a!.id, b!.id, c!.id]);
  });
});

describe("drag and drop, duplicate", () => {
  it("reorderQuestion puts the question in the place of the one it is dropped on", () => {
    const [a, b, c] = [newQuestion(), newQuestion(), newQuestion()];
    const order = (x: FormConfig) => x.blocks.map((k) => k.id);
    expect(order(reorderQuestion(cfg(a!, b!, c!), a!.id, c!.id))).toEqual([b!.id, c!.id, a!.id]);
    expect(order(reorderQuestion(cfg(a!, b!, c!), c!.id, a!.id))).toEqual([c!.id, a!.id, b!.id]);
    expect(order(reorderQuestion(cfg(a!, b!, c!), b!.id, b!.id))).toEqual([a!.id, b!.id, c!.id]);
  });
  it("duplicateQuestion makes new ids, the right answer follows its option, and the copy sits after the original", () => {
    const q = newQuestion("quiz");
    const own = toggleRight(q, q.options![1]!.id!);
    const { cfg: out, copy } = duplicateQuestion(cfg(own, newQuestion()), own.id);
    expect(out.blocks).toHaveLength(3);
    expect(out.blocks[1]).toBe(copy);
    expect(copy!.id).not.toBe(own.id);
    expect(copy!.options!.map((o) => o.id)).not.toEqual(own.options!.map((o) => o.id));
    expect(rightIds(copy!)).toEqual([copy!.options![1]!.id]);
    expect(copy!.label).toBe(own.label);
    const typed = newQuestion("type_answer");
    expect(duplicateQuestion(cfg(typed), typed.id).copy!.answer).toEqual(typed.answer);
    expect(duplicateQuestion(cfg(typed), "nope").copy).toBeNull();
  });
});
