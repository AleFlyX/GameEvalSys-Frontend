import service from "@/utils/request";
/**
 * 平台数据统计模块 API 集合
 * 所有接口路径均基于 /api/v1 基础路径
 */

/**
 * @description 获取平台全局统计数据（汇总所有项目）
 * 返回字段：totalProjects(项目总数) / totalScores(评分总数) / averageScore(平均得分) /
 * projectTrend(项目数趋势) / scoreTrend(得分趋势) / rateTrend(通过率趋势)
 * @returns {Promise} 平台全局统计数据
 */
export const getPlatformStatistics = () => {
  return service.get(`/statistics/platform`);
};

/**
 * @description 获取项目打分数据统计
 * @param {number} projectId - 项目ID
 * @returns {Promise} 项目打分统计数据，包含:
 *   - groupAverage: 各小组平均得分
 *   - indicatorAverage: 各指标平均得分
 *   - scorerDistribution: 评分人分布
 * 处理口径说明：
 *   - rawAverageScore 包含恶意评分
 *   - processedAverageScore 会剔除按项目规则标记为恶意的评分
 *   - 项目规则来自项目配置（AUTO/MAD 或 THRESHOLD）

 */
export const getProjectScoringStatistic = (projectId) => {
  return service.get(`/projects/${projectId}/statistics`);
};

/**
 * @description 获取项目内指定小组的指标平均分明细
 * @param {number} projectId - 项目ID
 * @param {number} groupId - 小组ID
 * @returns {Promise} 小组指标平均分数据
 */
export const getProjectGroupIndicatorStatistic = (projectId, groupId) => {
  return service.get(`/projects/${projectId}/statistics/groups/${groupId}`);
};

/**
 * @description 导出项目打分数据
 * @param {number} projectId - 项目ID
 * @param {string} format - 导出格式（excel/csv，默认excel）
 * @returns {Promise} 文件流
 */
export const exportProjectStatisticData = (projectId, format = 'excel') => {
  return service.get(`/projects/${projectId}/export`, {
    params: {
      format
    },
    responseType: 'blob' // 返回二进制数据
  });
};

/**
 * 导出项目内指定小组的指标平均分数据
 * @param {*} projectId
 * @param {*} format
 * @returns
 */
export const exportProjectGroupIndicatorsData = (projectId, format = 'excel') => {
  return service.get(`/projects/${projectId}/export/group-indicator-items`, {
    params: {
      format
    },
    responseType: 'blob'
  });
};

/**
 * 导出项目内恶意评分数据（按项目规则标记）
 * @param {*} projectId
 * @returns
 */
export const exportProjectAbnormalScores = (projectId) => {
  return service.get(`/projects/${projectId}/export/abnormal-scores`, {
    responseType: 'blob'
  })
}

const reportConfig = (signal) => ({ signal, handleErrorLocally: true });
const reportsPath = (projectId) => `/projects/${projectId}/ai-reports`;
const reportPath = (projectId, reportId) => `${reportsPath(projectId)}/${reportId}`;

export const listAiReports = (projectId, page, size, signal) =>
  service.get(reportsPath(projectId), { ...reportConfig(signal), params: { page, size } });

export const getAiReport = (projectId, reportId, signal) =>
  service.get(reportPath(projectId, reportId), { ...reportConfig(signal), params: {} });

export const createAiReport = (projectId, key, signal) =>
  service.post(reportsPath(projectId), undefined, {
    ...reportConfig(signal),
    headers: { "Idempotency-Key": key },
  });

export const retryAiReport = (projectId, reportId, key, signal) =>
  service.post(`${reportPath(projectId, reportId)}/retry`, undefined, {
    ...reportConfig(signal),
    headers: { "Idempotency-Key": key },
  });

export const exportAiReport = (projectId, reportId, format, signal) =>
  service.get(`${reportPath(projectId, reportId)}/export`, {
    ...reportConfig(signal),
    params: { format },
    responseType: "blob",
  });

const scoreReviewsPath = (projectId) => `/projects/${projectId}/score-reviews`;
const scoreReviewPath = (projectId, groupId) => `${scoreReviewsPath(projectId)}/${groupId}`;
const scoreReviewConfig = (signal) => ({ signal, handleErrorLocally: true });

export const listScoreReviewGroups = (projectId, signal) =>
  service.get(scoreReviewsPath(projectId), { ...scoreReviewConfig(signal), params: {} });

export const getScoreReviewBasis = (projectId, groupId, signal) =>
  service.get(scoreReviewPath(projectId, groupId), { ...scoreReviewConfig(signal), params: {} });

export const generateScoreReview = (projectId, groupId, version, key, signal) =>
  service.post(scoreReviewPath(projectId, groupId), { version }, {
    ...scoreReviewConfig(signal),
    timeout: 35000,
    headers: { "Idempotency-Key": key },
  });
