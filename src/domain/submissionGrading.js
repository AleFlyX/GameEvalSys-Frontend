export const scoreText = (value) => value === undefined || value === null || value === '' ? '—' : String(value);

export function groupDimensions(dimensions) {
  const groups = new Map();
  for (const item of dimensions ?? []) {
    const key = item.categoryId ? 'id:' + item.categoryId : 'name:' + (item.categoryName || '');
    if (!groups.has(key)) {
      groups.set(key, {
        key, name: item.categoryName || '未分组', description: item.categoryDescription || '',
        items: [], score: 0, maxScore: 0,
      });
    }
    const group = groups.get(key);
    group.items.push(item);
    group.score = Number((group.score + Number(item.score || 0)).toFixed(2));
    group.maxScore = Number((group.maxScore + Number(item.maxScore || 0)).toFixed(2));
  }
  return [...groups.values()];
}

export function gradePayload(form) {
  return {
    totalScore: form.totalScore,
    comment: form.comment,
    dimensionScores: (form.dimensionScores || []).map((item) => ({
      dimensionId: item.dimensionId,
      dimensionName: item.dimensionName,
      score: item.score,
      minScore: item.minScore,
      maxScore: item.maxScore,
      comment: item.comment,
      aiEvidence: item.aiEvidence,
    })),
  };
}

export const gradingStatuses = [
  { key: 'pending', label: '待评分', type: 'warning' },
  { key: 'scoring', label: '评分中', type: 'primary' },
  { key: 'scored', label: '已评分', type: 'success' },
  { key: 'returned', label: '已打回', type: 'danger' },
];

export const gradingStatus = (value) =>
  gradingStatuses.find(status => status.key === value) || { label: '未知', type: 'info' };

export function nextProjectPage(loaded, total) {
  const size = 200;
  return loaded >= total ? null : { page: Math.floor(loaded / size) + 1, size };
}
