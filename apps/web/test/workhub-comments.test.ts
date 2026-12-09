import { describe, expect, it } from "vitest";
import { activeMentions, mentionQuery, splitMentions, threadsOf } from "../src/pages/workhub/comment-model";

describe("mentionQuery", () => {
  it("finds the word after @ before the caret", () => {
    expect(mentionQuery("gửi @li", 7)).toEqual({ start: 4, query: "li" });
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
  });
  it("is null away from an @ or in the middle of a word", () => {
    expect(mentionQuery("gửi linh", 8)).toBeNull();
    expect(mentionQuery("a@b", 3)).toBeNull();
    expect(mentionQuery("@linh xong", 10)).toBeNull();
  });
});

describe("activeMentions", () => {
  const picks = [{ id: "1", name: "Linh" }, { id: "2", name: "Phúc" }, { id: "1", name: "Linh" }];
  it("keeps only people still in the text, once each", () => {
    expect(activeMentions("@Linh xem giúp", picks)).toEqual([{ id: "1", name: "Linh" }]);
    expect(activeMentions("không nhắc ai", picks)).toEqual([]);
  });
});

describe("splitMentions", () => {
  it("cuts at the names, longest first", () => {
    expect(splitMentions("@An Nguyen và @An ok", ["An", "An Nguyen"])).toEqual([
      { text: "@An Nguyen", mention: true },
      { text: " và ", mention: false },
      { text: "@An", mention: true },
      { text: " ok", mention: false },
    ]);
  });
  it("leaves plain text and an unknown @ alone", () => {
    expect(splitMentions("a @b", [])).toEqual([{ text: "a @b", mention: false }]);
    expect(splitMentions("a @b", ["Linh"])).toEqual([{ text: "a @b", mention: false }]);
    expect(splitMentions("", ["Linh"])).toEqual([]);
  });
});

describe("threadsOf", () => {
  it("groups replies under their root", () => {
    const items = [{ id: "a", parent_id: null }, { id: "b", parent_id: "a" }, { id: "c", parent_id: null }, { id: "d", parent_id: "a" }, { id: "e", parent_id: "gone" }];
    expect(threadsOf(items).map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([["a", ["b", "d"]], ["c", []], ["e", []]]);
  });
});
