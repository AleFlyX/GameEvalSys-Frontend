import service from "@/utils/request";
import { generateRequestId } from "@/utils/requestId";

const rubricDraftPath = "/ai/scoring-standards/drafts";
const draftRequestConfig = (idempotencyKey, signal) => ({
  timeout: 35000,
  headers: { "Idempotency-Key": idempotencyKey },
  signal,
  handleErrorLocally: true,
});

export const getAiCapabilities = (signal) =>
  service.get("/ai/capabilities", { params: {}, signal, handleErrorLocally: true });

export const generateRubricDraft = (params, idempotencyKey = generateRequestId(), signal, asTask = false) =>
  service.post(asTask ? `${rubricDraftPath}/async` : rubricDraftPath, params, draftRequestConfig(idempotencyKey, signal));

export const reviseRubricDraft = (params, idempotencyKey = generateRequestId(), signal, asTask = false) =>
  service.post(`${rubricDraftPath}/revise${asTask ? "/async" : ""}`, params, draftRequestConfig(idempotencyKey, signal));

export const getRubricDraftTask = (taskId, signal) =>
  service.get(`${rubricDraftPath}/tasks/${encodeURIComponent(taskId)}`, {
    params: {},
    signal,
    handleErrorLocally: true,
  });

/**
 * 打分模块 API 集合
 * 所有接口路径均基于 /api/v1 基础路径
 */

/**
 * @description 获取打分标准详细内容.
 * @return {Promise}
 */
export const getScoringStandardsDetails = (standardId) => {
  return service.get(`/scoring-standards/${standardId}`);
};

/**
 * @description admin 创建打分标准
 * @param {Object} params
 * @param {string} params.name -打分标准名
 * @param {Array} params.categories -分类列表
 * @param {string} params.categories[].name -分类名称
 * @param {string} [params.categories[].description] -分类描述
 * @param {Array} params.categories[].indicators -分类下指标列表
 * @param {string} params.categories[].indicators[].name -指标名
 * @param {string} [params.categories[].indicators[].description] -指标描述
 * @param {number} params.categories[].indicators[].minScore -指标最小分值
 * @param {number} params.categories[].indicators[].maxScore -指标最大分值
 * @returns {Promise}
 */
export const createScoringStandards = (params) => {
  return service.post("/scoring-standards", params);
};

/**
 * @description admin 编辑打分标准
 * @param {string} standardId 打分标准ID
 * @param {Object} params
 * @param {string} params.name -打分标准名
 * @param {Array} params.categories -分类列表
 * @param {string} [params.categories[].id] -分类ID
 * @param {string} params.categories[].name -分类名称
 * @param {string} [params.categories[].description] -分类描述
 * @param {Array} params.categories[].indicators -分类下指标列表
 * @param {string} [params.categories[].indicators[].id] -指标ID
 * @param {string} params.categories[].indicators[].name -指标名
 * @param {string} [params.categories[].indicators[].description] -指标描述
 * @param {number} params.categories[].indicators[].minScore -指标最小分值
 * @param {number} params.categories[].indicators[].maxScore -指标最大分值
 * @returns {Promise}
 */
export const updateScoringStandards = (standardId, params) => {
  return service.put(`/scoring-standards/${standardId}`, params);
};

/**
 * admin 获取打分标准列表
 * @param {Object} params
 * @param {Number} params.page
 * @param {Number} params.size
 * @param {String} params.keyWords
 * @returns
 */
export const getScoringStandardsList = (params = {}) => {
  const defaultParams = { page: 1, size: 10, ...params };
  return service.get("/scoring-standards", { params: defaultParams });
};

/**
 * 获取打分标准概览统计
 * @returns {Promise}
 */
export const getScoringStandardsOverview = () => {
  return service.get('/scoring-standards/overview');
};

/**
 * @description 提交/修改打分
 * @param {number} projectId 项目id
 * @param {number} groupId 被打分组id
 * @param {array} scores 各个指标打分
 * @param {number} scores[].indicatorId 指标id
 * @param {number} scores[].score 指标打分值
 * @return {Promise}
 */
export const submitScoring = (params, isSessionCurrent) => {
  return service.post(`/scoring/records`, params, { isSessionCurrent });
};

/**
 * @description 获取用户对指定小组的打分记录
 * @param {*} projectId
 * @param {*} groupId
 * @returns
 */
export const getScoringRecord = (groupId, projectId, isSessionCurrent) => {
  // return service.get(`/scoring/records/${groupId}/${projectId}`);
  return service.get(`/scoring/records`, { params: { projectId, groupId }, isSessionCurrent });
};

/**
 * 获取用户对当前项目的所有打分记录
 * @param {*} params
 * @returns
 */
export const getProjectScoringRecds = (projectId, params = { page: 1, size: 10 }, isSessionCurrent) => {
  return service.get(`/projects/${projectId}/records`, { params, isSessionCurrent })
}

/**
 * @description 获取用户打分概览数据统计
 * @returns {Promise} 返回用户打分统计数据，包含总项目数、进行中、已完成、待完成
 */
export const getScoringOverview = () => {
  return service.get(`/scoring/overview`);
};

export const ScoringApi = {
  getAiCapabilities,
  generateRubricDraft,
  reviseRubricDraft,
  getRubricDraftTask,
  getScoringStandardsDetails,
  createScoringStandards,
  updateScoringStandards,
  getScoringStandardsList,
  getScoringStandardsOverview,
  submitScoring,
  getScoringRecord,
  getProjectScoringRecds,
  getScoringOverview,
};
// export const adminScoringApi = {
//   createScoringStandards,
// };
