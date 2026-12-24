import { describe, expect, it } from "vitest";
import {
  PEER_REVIEW_ONLY,
  assignPeerRosterMembers,
  buildPeerRosterPayload,
  createPeerRosterAssignments,
  filterPeerRosterMembers,
  getPeerRosterProgress,
  hasPeerRosterChanges,
} from "@/domain/peerRoster";

const projectId = "9007199254740993";
const groupA = "9007199254740995";
const groupB = "9007199254740996";
const studentA = "9007199254740997";
const studentB = "9007199254740998";
const revision = "9007199254740999";

function roster() {
  return {
    projectId,
    enabled: true,
    revision,
    editable: true,
    groups: [
      { groupId: groupA, name: "作品甲" },
      { groupId: groupB, name: "作品乙" },
    ],
    members: [
      { userId: studentA, username: "demo-a", name: "测试甲", groupId: groupA, reviewOnly: false },
      { userId: studentB, username: "demo-b", name: "测试乙", groupId: null, reviewOnly: false },
    ],
  };
}

describe("教师互评名单", () => {
  it("使用已保存的项目成员与作品组，并保留大整数 ID 和版本的字符串", () => {
    const saved = roster();
    const draft = createPeerRosterAssignments(saved);
    draft.set(studentB, groupB);

    expect(saved.members[1].groupId).toBeNull();
    expect(hasPeerRosterChanges(saved, draft)).toBe(true);
    expect(buildPeerRosterPayload(saved, draft)).toEqual({
      revision,
      groupIds: [groupA, groupB],
      members: [
        { userId: studentA, groupId: groupA, reviewOnly: false },
        { userId: studentB, groupId: groupB, reviewOnly: false },
      ],
    });

    draft.set(studentB, null);
    expect(hasPeerRosterChanges(saved, draft)).toBe(false);
  });

  it("统计未分组和失效组，并按姓名或账号筛选整个名单", () => {
    const saved = roster();
    const draft = createPeerRosterAssignments(saved);
    draft.set(studentB, "8000000000000001");

    expect(getPeerRosterProgress(saved, draft)).toEqual({
      total: 2,
      assigned: 1,
      reviewOnly: 0,
      unassigned: 1,
    });
    expect(filterPeerRosterMembers(saved, draft, " 测试 ", true)).toEqual([saved.members[1]]);
    expect(filterPeerRosterMembers(saved, draft, " DEMO-A ", false)).toEqual([saved.members[0]]);
    expect(filterPeerRosterMembers(saved, draft, "DEMO-A", true)).toEqual([]);
  });

  it("拒绝漏分成员、跨项目小组、额外成员和重复成员", () => {
    const saved = roster();
    const draft = createPeerRosterAssignments(saved);
    expect(buildPeerRosterPayload(saved, draft)).toBeNull();

    draft.set(studentB, "8000000000000001");
    expect(buildPeerRosterPayload(saved, draft)).toBeNull();

    draft.set(studentB, groupB);
    draft.set("8000000000000002", groupA);
    expect(buildPeerRosterPayload(saved, draft)).toBeNull();

    draft.delete("8000000000000002");
    saved.members[1].available = false;
    expect(buildPeerRosterPayload(saved, draft)).toBeNull();
    saved.members[1].available = true;
    saved.members.push({ ...saved.members[0] });
    expect(buildPeerRosterPayload(saved, draft)).toBeNull();
  });

  it("首次开启提交版本 0，要求至少两个作品组与一个有效成员", () => {
    const saved = { ...roster(), enabled: false, revision: "0" };
    const draft = createPeerRosterAssignments(saved);
    draft.set(studentB, groupA);

    expect(buildPeerRosterPayload(saved, draft)?.revision).toBe("0");
    expect(buildPeerRosterPayload({ ...saved, groups: [saved.groups[0]] }, draft)).toBeNull();
    expect(buildPeerRosterPayload({ ...saved, members: [] }, new Map())).toBeNull();
    expect(buildPeerRosterPayload({ ...saved, editable: false }, draft)).toBeNull();
  });

  it("已标记仅评审的成员可评全部组并从未配置名单中移除", () => {
    const saved = roster();
    saved.members[1].reviewOnly = true;
    const draft = createPeerRosterAssignments(saved);

    expect(getPeerRosterProgress(saved, draft)).toEqual({
      total: 2,
      assigned: 1,
      reviewOnly: 1,
      unassigned: 0,
    });
    expect(filterPeerRosterMembers(saved, draft, "", true)).toEqual([]);
    expect(hasPeerRosterChanges(saved, draft)).toBe(false);
    expect(buildPeerRosterPayload(saved, draft)?.members[1]).toEqual({
      userId: studentB,
      groupId: null,
      reviewOnly: true,
    });
  });

  it("单项和批量分配均支持仅评审，切回作品组会清除仅评审状态", () => {
    const saved = roster();
    const draft = createPeerRosterAssignments(saved);

    assignPeerRosterMembers(saved, draft, [studentB], PEER_REVIEW_ONLY);
    expect(hasPeerRosterChanges(saved, draft)).toBe(true);
    expect(buildPeerRosterPayload(saved, draft)?.members[1]).toEqual({
      userId: studentB,
      groupId: null,
      reviewOnly: true,
    });

    assignPeerRosterMembers(saved, draft, [studentA, studentB], PEER_REVIEW_ONLY);
    expect(buildPeerRosterPayload(saved, draft)?.members).toEqual([
      { userId: studentA, groupId: null, reviewOnly: true },
      { userId: studentB, groupId: null, reviewOnly: true },
    ]);

    assignPeerRosterMembers(saved, draft, [studentA], groupB);
    expect(buildPeerRosterPayload(saved, draft)?.members[0]).toEqual({
      userId: studentA,
      groupId: groupB,
      reviewOnly: false,
    });

    assignPeerRosterMembers(saved, draft, [studentB], null);
    expect(buildPeerRosterPayload(saved, draft)).toBeNull();
  });
});
