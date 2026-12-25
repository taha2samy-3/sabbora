import { describe, expect, it } from "vitest";
import { diffNewMentions, extractMentionUserIds } from "./mentions.ts";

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
