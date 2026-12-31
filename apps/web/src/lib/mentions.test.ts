import { describe, expect, it } from "vitest";
import {
  diffNewMentions,
  extractMentionUserIds,
  newMentionsOnEdit,
  replyRecipients,
} from "./mentions.ts";

const ALICE = "usr_aaaaaaaaaaaaaaaaaaaa";
const BOB = "usr_bbbbbbbbbbbbbbbbbbbb";

describe("mentions helper", () => {
  it("extracts unique user ids from markdown profile links", () => {
    const md = `Hi [@Alice](/u/${ALICE}) and [@Bob](/u/${BOB}) plus [@Alice](/u/${ALICE})`;
    expect(extractMentionUserIds(md)).toEqual([ALICE, BOB]);
    expect(extractMentionUserIds("no mentions or /u/invalid")).toEqual([]);
  });

  it("diffs only newly added mentions to avoid spamming on autosave", () => {
    const prev = `Already told [@Alice](/u/${ALICE}).`;
    const next = `Already told [@Alice](/u/${ALICE}) and [@Bob](/u/${BOB}).`;
    expect(diffNewMentions(prev, next)).toEqual([BOB]);
    expect(diffNewMentions(next, next)).toEqual([]);
  });
});

describe("comment notification recipients", () => {
  it("notifies earlier thread participants about a reply, not the replier or the mentioned", () => {
    expect(replyRecipients(["a", "b", "c", "a", ""], ["c"], "b")).toEqual(["a"]);
    expect(replyRecipients(["me"], [], "me")).toEqual([]);
  });

  it("notifies only mentions added by an edit", () => {
    expect(newMentionsOnEdit(["a"], ["a", "b", "b"])).toEqual(["b"]);
    expect(newMentionsOnEdit(["a", "b"], ["a"])).toEqual([]);
  });
});
