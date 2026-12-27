import { describe, expect, it } from "vitest";
import {
  createReviewRequests,
  hasCurrentReviewBasis,
  revalidatedReview,
  reviewGroups,
  reviewErrorText,
} from "@/pages/admin/project/statistic/detail/composables/submissionReviewState";

const basis = {
  projectId: "9007199254740992",
  groupId: "9007199254740994",
  version: "v1",
  count: 3,
  eligible: true,
};

describe("submission review", () => {
  it("复核结果截断时明确说明原因，其他错误保留原提示", () => {
    const truncated = { data: { errorCode: "AI_OUTPUT_TRUNCATED" } };
    expect(reviewErrorText({ response: { status: 422, data: truncated } }, "失败")).toContain("截断");
    expect(reviewErrorText(truncated, "失败")).toContain("截断");
    expect(reviewErrorText({ code: 409 }, "失败")).toContain("重新查询样本范围");
    expect(reviewErrorText(new Error("内部消息"), "失败")).toBe("失败");
  });

  it("requires an exact capability and at least one string-ID group", () => {
    const groups = [{ groupId: basis.groupId, groupName: "合成作品组" }];
    expect(reviewGroups({ submissionReview: true }, groups)).toEqual(groups);
    expect(reviewGroups({ submissionReview: "true" }, groups)).toEqual([]);
    expect(reviewGroups({ submissionReview: true }, [])).toEqual([]);
    expect(reviewGroups({ submissionReview: true }, [{ ...groups[0], groupId: 7 }])).toEqual([]);
  });

  it("only displays a result matching the current eligible group and version", () => {
    expect(hasCurrentReviewBasis(basis, basis)).toBe(true);
    expect(hasCurrentReviewBasis({ ...basis, version: "v2" }, basis)).toBe(false);
    expect(hasCurrentReviewBasis({ ...basis, eligible: false, count: null }, basis)).toBe(false);
    expect(hasCurrentReviewBasis({ ...basis, count: 4 }, basis)).toBe(false);
    expect(hasCurrentReviewBasis({ ...basis, projectId: "9007199254740993" }, basis)).toBe(false);
    expect(hasCurrentReviewBasis({ ...basis, groupId: "9007199254740995" }, basis)).toBe(false);
    expect(hasCurrentReviewBasis(null, basis)).toBe(false);
  });
});

describe("submission review request lifecycle", () => {
  it("discards a late response after cancelling", () => {
    const requests = createReviewRequests();
    const cancelled = requests.start();

    requests.invalidate();

    expect(cancelled.signal.aborted).toBe(true);
    expect(requests.isCurrent(cancelled)).toBe(false);
  });

  it("discards a previous project's response and preserves the new request", () => {
    const requests = createReviewRequests();
    const previousProject = requests.start();
    requests.invalidate();
    const nextProject = requests.start();

    requests.finish(previousProject);

    expect(previousProject.signal.aborted).toBe(true);
    expect(requests.isCurrent(previousProject)).toBe(false);
    expect(requests.isCurrent(nextProject)).toBe(true);
    expect(nextProject.signal.aborted).toBe(false);
    requests.finish(nextProject);
    expect(requests.isCurrent(nextProject)).toBe(false);
  });

  it("retains a visible result only when the refreshed status confirms its basis", () => {
    const result = { ...basis, points: [{ key: "range", text: "合成核对点" }] };
    expect(revalidatedReview(basis, result)).toBe(result);
    expect(revalidatedReview({ ...basis, version: "v2" }, result)).toBeNull();
    expect(revalidatedReview({ ...basis, eligible: false, count: null }, result)).toBeNull();
    expect(revalidatedReview(null, result)).toBeNull();
  });
});
