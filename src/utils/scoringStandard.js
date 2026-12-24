const DEFAULT_CATEGORY_NAME = '默认分类';

const normalizeText = (text) => (typeof text === 'string' ? text.trim() : '');

// Legacy responses can still contain safe numeric IDs. Keep decimal strings exact.
export const normalizeScoringId = (rawId) => {
  if (typeof rawId === 'string' && /^[1-9]\d*$/.test(rawId)) return rawId;
  return Number.isSafeInteger(rawId) && rawId > 0 ? String(rawId) : null;
};

const copyRubricLevels = (levels) => Array.isArray(levels)
  ? levels.map((level) => ({
    label: level?.label,
    minScore: level?.minScore,
    maxScore: level?.maxScore,
    description: level?.description,
  }))
  : levels;

export const isIndicatorScoreRangeValid = ({ minScore, maxScore }) =>
  Number.isSafeInteger(minScore) && Number.isSafeInteger(maxScore) && minScore < maxScore;

export const countRubricCharacters = (value) => Array.from(value).length;

const hasTextLength = (value, min, max) => {
  if (typeof value !== 'string') return false;
  const length = countRubricCharacters(value.trim());
  return length >= min && length <= max;
};

export const isRubricText = (value, min, max) =>
  hasTextLength(value, min, max) && !/[<>]/.test(value);

const isManualLevelText = (value, max) => hasTextLength(value, 1, max) && !/<\s*(?:\/?[a-zA-Z]|[!?])[^>]*>/.test(value);

export const getRubricRangeError = ({ minScore, maxScore, rubricLevels: levels }) => {
  if (levels == null || (Array.isArray(levels) && levels.length === 0)) return '';
  if (!Array.isArray(levels) || levels.length < 2 || levels.length > 5) return '分档需要 2 至 5 档';
  for (const [index, level] of levels.entries()) {
    if (!Number.isSafeInteger(level?.minScore) || !Number.isSafeInteger(level?.maxScore) ||
        level.minScore > level.maxScore) {
      return `第 ${index + 1} 档分值须为整数，且下限不能大于上限`;
    }
    if (index > 0 && level.minScore !== levels[index - 1].maxScore + 1) {
      return `第 ${index + 1} 档须与上一档按整数连续衔接`;
    }
  }
  if (levels[0].minScore !== minScore || levels.at(-1).maxScore !== maxScore) {
    return '分档须覆盖指标的最小分和最大分';
  }
  return '';
};

export const getRubricLevelsError = (indicator) => {
  const rangeError = getRubricRangeError(indicator);
  if (rangeError) return rangeError;
  for (const [index, level] of (indicator.rubricLevels ?? []).entries()) {
    if (!isManualLevelText(level.label, 30)) return `第 ${index + 1} 档名称须为 1 至 30 字的纯文本`;
    if (!isManualLevelText(level.description, 200)) return `第 ${index + 1} 档说明须为 1 至 200 字的纯文本`;
  }
  return '';
};

export const getRubricInterval = (levels, index) => {
  const level = levels[index];
  const closed = index === levels.length - 1;
  return { lower: level.minScore, upper: closed ? level.maxScore : level.maxScore + 1, closed };
};

export const formatRubricInterval = (levels, index) => {
  const { lower, upper, closed } = getRubricInterval(levels, index);
  return `${lower} ≤ 分数 ${closed ? '≤' : '<'} ${upper}`;
};

export const getStandardTotal = ({ categories }) => categories.reduce((total, category) =>
  category.indicators.reduce((subtotal, indicator) => subtotal + (indicator.maxScore ?? 0), total), 0);

/**
 * 标准化指标数据结构
 * @description 将后端返回的指标数据结构标准化为前端使用的格式
 * @param {Object} indicator
 * @param {Object} options
 * @returns {Object}
 */
const normalizeIndicatorItem = (indicator = {}, options = {}) => {
  const {
    includeCategoryMeta = false,
    categoryId = null,
    categoryName = '',
    categoryDescription = '',
    fallbackDescription = '',
  } = options;
  const normalizedId = normalizeScoringId(indicator?.id);
  const indicatorDescription = normalizeText(indicator?.description);
  const normalized = {
    ...(normalizedId ? { id: normalizedId } : {}),
    name: indicator?.name || '',
    description: indicatorDescription || normalizeText(fallbackDescription),
    minScore: Number(indicator?.minScore ?? 0),
    maxScore: Number(indicator?.maxScore ?? 0),
    ...(indicator?.rubricLevels !== undefined ? { rubricLevels: copyRubricLevels(indicator.rubricLevels) } : {}),
  };

  if (includeCategoryMeta) {
    const normalizedCategoryId = normalizeScoringId(indicator?.categoryId) || normalizeScoringId(categoryId);
    if (normalizedCategoryId) {
      normalized.categoryId = normalizedCategoryId;
    }
    if (categoryName) {
      normalized.categoryName = categoryName;
    }
    if (normalizeText(categoryDescription)) {
      normalized.categoryDescription = normalizeText(categoryDescription);
    }
  }

  return normalized;
};

/**
 * 标准化分类数据结构
 * @description 将后端返回的分类数据结构标准化为前端使用的格式
 * @param {Object} category
 * @returns {Object}
 */
const normalizeCategoryItem = (category = {}) => {
  const normalizedId = normalizeScoringId(category?.id);
  const categoryName = category?.name || DEFAULT_CATEGORY_NAME;
  const indicators = Array.isArray(category?.indicators)
    ? category.indicators.map((indicator) => normalizeIndicatorItem(indicator))
    : [];

  return {
    ...(normalizedId ? { id: normalizedId } : {}),
    name: categoryName,
    description: category?.description || '',
    indicators,
  };
};

/**
 * 从打分标准详情中提取分类列表
 * @param {Object} standardDetail
 * @returns {Array}
 */
export const getCategoriesFromStandard = (standardDetail = {}) => {
  if (Array.isArray(standardDetail?.categories) && standardDetail.categories.length > 0) {
    return standardDetail.categories.map((category) => normalizeCategoryItem(category));
  }

  const flatIndicators = Array.isArray(standardDetail?.indicators)
    ? standardDetail.indicators.map((indicator) => normalizeIndicatorItem(indicator))
    : [];

  if (!flatIndicators.length) {
    return [];
  }

  return [
    {
      name: DEFAULT_CATEGORY_NAME,
      description: '',
      indicators: flatIndicators,
    },
  ];
};

/**
 * 从打分标准详情中提取指标列表
 * @param {Object} standardDetail
 * @returns {Array}
 */
export const getIndicatorsFromStandard = (standardDetail = {}) => {
  const legacyIndicators = Array.isArray(standardDetail?.indicators)
    ? standardDetail.indicators
    : [];

  const legacyDescriptionById = new Map();
  const legacyDescriptionByName = new Map();
  legacyIndicators.forEach((item) => {
    const legacyDescription = normalizeText(item?.description);
    if (!legacyDescription) return;

    const normalizedId = normalizeScoringId(item?.id);
    if (normalizedId) {
      legacyDescriptionById.set(normalizedId, legacyDescription);
    }

    const normalizedName = normalizeText(item?.name);
    if (normalizedName && !legacyDescriptionByName.has(normalizedName)) {
      legacyDescriptionByName.set(normalizedName, legacyDescription);
    }
  });

  if (Array.isArray(standardDetail?.categories) && standardDetail.categories.length > 0) {
    return standardDetail.categories.flatMap((category) => {
      const categoryName = category?.name || DEFAULT_CATEGORY_NAME;
      const categoryId = category?.id;
      const categoryDescription = normalizeText(category?.description);
      const indicators = Array.isArray(category?.indicators) ? category.indicators : [];

      return indicators.map((indicator) => {
        const normalizedIndicatorId = normalizeScoringId(indicator?.id);
        const normalizedIndicatorName = normalizeText(indicator?.name);

        const fallbackDescription =
          (normalizedIndicatorId ? legacyDescriptionById.get(normalizedIndicatorId) : '') ||
          (normalizedIndicatorName ? legacyDescriptionByName.get(normalizedIndicatorName) : '');

        return normalizeIndicatorItem(indicator, {
          includeCategoryMeta: true,
          categoryId,
          categoryName,
          categoryDescription,
          fallbackDescription,
        });
      });
    });
  }

  if (Array.isArray(standardDetail?.indicators)) {
    return standardDetail.indicators.map((indicator) =>
      normalizeIndicatorItem(indicator, {
        includeCategoryMeta: true,
      })
    );
  }

  return [];
};

/**
 * 构建打分标准提交数据
 * @param {Object} formData
 * @returns {Object}
 */
export const buildScoringStandardPayload = (formData = {}) => {
  return {
    name: (formData?.name || '').trim(),
    categories: getCategoriesFromStandard(formData),
  };
};

export { DEFAULT_CATEGORY_NAME };
