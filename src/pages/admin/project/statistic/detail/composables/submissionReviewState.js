export function reviewErrorText(error, fallback) {
  if (Number(error?.response?.status ?? error?.code) === 409) {
    return "当前复核请求无法继续。请重新查询样本范围。";
  }
  return (error?.response?.data ?? error)?.data?.errorCode === "AI_OUTPUT_TRUNCATED"
    ? "AI 复核输出已截断，请联系管理员检查复核输出上限。"
    : fallback;
}

export function reviewGroups(capabilities, data) {
  if (capabilities?.submissionReview !== true || !Array.isArray(data)) return [];
  return data.filter(
    (group) =>
      typeof group?.groupId === "string" &&
      group.groupId.length > 0 &&
      typeof group.groupName === "string",
  );
}

export function hasCurrentReviewBasis(current, result) {
  return Boolean(
    current?.eligible === true &&
    result &&
    typeof current.version === "string" &&
    current.version.length > 0 &&
    Number.isInteger(current.count) &&
    current.count >= 0 &&
    current.projectId === result.projectId &&
    current.groupId === result.groupId &&
    current.version === result.version &&
    current.count === result.count,
  );
}

export function createReviewRequests() {
  let active;

  function invalidate() {
    const previous = active;
    active = undefined;
    previous?.abort();
  }

  return {
    start() {
      invalidate();
      active = new AbortController();
      return active;
    },
    isCurrent(request) {
      return request === active;
    },
    finish(request) {
      if (request === active) active = undefined;
    },
    invalidate,
  };
}

export function revalidatedReview(current, previous) {
  return hasCurrentReviewBasis(current, previous) ? previous : null;
}
