import {
  getRubricLevelsError,
  getStandardTotal,
  isIndicatorScoreRangeValid,
  isRubricText,
} from '@/utils/scoringStandard';

const hasOnlyFields = (record, allowed) => record !== null && typeof record === 'object' &&
  !Array.isArray(record) && Object.keys(record).every((key) => allowed.includes(key));

export const LEGACY_BRIEF_MAX_CHARS = 2000;

export function rubricDraftCapabilities(data) {
  const limit = data?.rubricBriefMaxChars;
  const enabled = data?.rubricDraft === true;
  return {
    enabled,
    asTask: enabled && data.rubricAsync === true,
    briefMaxChars: Number.isInteger(limit) && limit >= 20 && limit <= 8000 ? limit : LEGACY_BRIEF_MAX_CHARS,
  };
}

export function readRubricTask(task, expectedId) {
  const { taskId, status, result } = task ?? {};
  if (typeof taskId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(taskId) ||
      (expectedId !== undefined && expectedId !== taskId) ||
      (status !== 'PENDING' && status !== 'READY') ||
      (status === 'READY' && (!result || typeof result !== 'object'))) {
    throw new Error('草稿任务状态无效');
  }
  return task;
}

export function isValidRubricDraft(draft, { totalScore, includeRubricLevels }) {
  if (!Number.isInteger(totalScore) || totalScore < 1 || totalScore > 100 ||
      !hasOnlyFields(draft, ['name', 'categories']) || !isRubricText(draft.name, 1, 30) ||
      !Array.isArray(draft.categories) || draft.categories.length < 1 || draft.categories.length > 10) return false;

  const categoryNames = new Set();
  let indicatorCount = 0;
  for (const category of draft.categories) {
    if (!hasOnlyFields(category, ['name', 'description', 'indicators']) ||
        !isRubricText(category.name, 1, 50) || !isRubricText(category.description, 0, 200) ||
        !Array.isArray(category.indicators) || !category.indicators.length ||
        categoryNames.has(category.name.trim())) return false;

    categoryNames.add(category.name.trim());
    indicatorCount += category.indicators.length;
    if (indicatorCount > 30) return false;

    const indicatorNames = new Set();
    for (const indicator of category.indicators) {
      if (!hasOnlyFields(indicator, ['name', 'description', 'minScore', 'maxScore', 'rubricLevels']) ||
          !isRubricText(indicator.name, 1, 50) || !isRubricText(indicator.description, 0, 200) ||
          indicatorNames.has(indicator.name.trim()) || !isIndicatorScoreRangeValid(indicator) ||
          indicator.minScore < 0 || indicator.maxScore > 100) return false;

      indicatorNames.add(indicator.name.trim());
      const levels = indicator.rubricLevels;
      if (!Array.isArray(levels) || (includeRubricLevels ? levels.length < 2 : levels.length !== 0) ||
          levels.some((level) => !hasOnlyFields(level, ['label', 'description', 'minScore', 'maxScore']) ||
            !isRubricText(level.label, 1, 30) || !isRubricText(level.description, 1, 200)) ||
          getRubricLevelsError(indicator)) return false;
    }
  }
  return getStandardTotal(draft) === totalScore;
}

export function isValidRubricDraftResult(result, options) {
  if (typeof result?.generationId !== 'string' || !/^[1-9]\d*$/.test(result.generationId) ||
      !isValidRubricDraft(result.draft, options)) return false;

  const { validation, draft } = result;
  const count = draft.categories.reduce((total, category) => total + category.indicators.length, 0);
  return validation?.totalMaxScore === options.totalScore && validation?.indicatorCount === count &&
    validation?.rubricLevelsValid === true && Array.isArray(validation.warnings) &&
    validation.warnings.every((warning) => typeof warning === 'string');
}

function diffNamedItems(before, after) {
  const afterByName = new Map(after.map((item) => [item.name, item]));
  const pairs = before.map((item) => [item, afterByName.get(item.name)]);
  const beforeNames = new Set(before.map((item) => item.name));
  for (const item of after) {
    if (!beforeNames.has(item.name)) pairs.push([undefined, item]);
  }
  return pairs;
}

export function describeDraftChanges(before, after) {
  const changes = [];
  if (before.name !== after.name) changes.push(`标准名称：${before.name} → ${after.name}`);
  for (const [oldCategory, newCategory] of diffNamedItems(before.categories, after.categories)) {
    if (!oldCategory || !newCategory) {
      changes.push(`${oldCategory ? '移除' : '新增'}分类：${(oldCategory ?? newCategory).name}`);
      continue;
    }
    if (oldCategory.description !== newCategory.description) changes.push(`${newCategory.name}：分类说明已更新`);
    for (const [oldIndicator, newIndicator] of diffNamedItems(oldCategory.indicators, newCategory.indicators)) {
      const itemName = `${newCategory.name} / ${(oldIndicator ?? newIndicator).name}`;
      if (!oldIndicator || !newIndicator) {
        changes.push(`${oldIndicator ? '移除' : '新增'}指标：${itemName}`);
        continue;
      }
      const details = [];
      if (oldIndicator.minScore !== newIndicator.minScore || oldIndicator.maxScore !== newIndicator.maxScore) {
        details.push(`${oldIndicator.minScore}–${oldIndicator.maxScore} 分 → ${newIndicator.minScore}–${newIndicator.maxScore} 分`);
      }
      if (oldIndicator.description !== newIndicator.description) details.push('说明已更新');
      const bandsChanged = oldIndicator.rubricLevels.length !== newIndicator.rubricLevels.length ||
        oldIndicator.rubricLevels.some((level, index) => {
          const updated = newIndicator.rubricLevels[index];
          return level.label !== updated.label || level.minScore !== updated.minScore ||
            level.maxScore !== updated.maxScore || level.description !== updated.description;
        });
      if (bandsChanged) details.push('分档已更新');
      if (details.length) changes.push(`${itemName}：${details.join('、')}`);
    }
    if (orderChanged(oldCategory.indicators, newCategory.indicators)) changes.push(`${newCategory.name}：指标顺序已调整`);
  }
  if (orderChanged(before.categories, after.categories)) changes.push('分类顺序已调整');
  return changes;
}

function orderChanged(before, after) {
  const beforeNames = new Set(before.map((item) => item.name));
  const afterNames = new Set(after.map((item) => item.name));
  const preservedOrder = before.filter((item) => afterNames.has(item.name));
  const currentOrder = after.filter((item) => beforeNames.has(item.name));
  return preservedOrder.some((item, index) => item.name !== currentOrder[index].name);
}

export function getRubricDraftFailure(error) {
  const status = error?.response?.status ?? error?.code;
  const result = error?.response?.data ?? error;
  const code = result?.data?.errorCode;
  if (status === 'ECONNABORTED' || status === 'ETIMEDOUT' || code === 'AI_TIMEOUT') {
    return '草稿请求超时。请稍后重新发起。';
  }
  if (status === 429 || code === 'AI_QUOTA_EXCEEDED') return 'AI 草稿额度已用完或请求过于频繁，请稍后再试。';
  if (code === 'AI_OUTPUT_TRUNCATED') return 'AI 草稿输出已截断。请精简简述、关闭分档说明，或联系管理员提高草稿输出上限。';
  if (status === 422 || code === 'AI_OUTPUT_INVALID') return 'AI 输出未通过草稿校验，请修改输入后再试。';
  if (status === 403) return '当前账号无法使用 AI 草稿功能。';
  if (status === 404) return '草稿任务已过期或不可用，请重新生成。';
  if (status === 409 || result?.code === 409) {
    return result?.retryable === true
      ? '该草稿请求仍在处理中，请稍候。'
      : '该草稿请求已处理，结果无法重放。请确认后重新生成。';
  }
  if (status === 503 || code === 'AI_UNAVAILABLE') return 'AI 服务暂时不可用，请稍后再试。';
  if (status === 400) return '草稿请求未通过校验，请检查输入后再试。';
  return '草稿请求失败，请稍后再试。';
}
