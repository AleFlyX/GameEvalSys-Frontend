// 本地的 componentCode -> 组件 映射表
// 后端返回的 componentCode 应当映射到这里的条目
// 未命中的 componentCode 会返回 404 页面作为兜底，避免运行时报错，并输出可定位的诊断日志
import { isPageAgentAvailable } from '@/domain/pageAgent/config';
const NotFound = () => import('@/pages/public/404/NotFound.vue');

// 标记 404 兜底组件，供 converter 识别“未知组件”并在 meta 上做诊断标记（不依赖模块互相导入）
const ROUTE_FALLBACK_COMPONENT_FLAG = Symbol.for('gameeval.dynamicRoute.componentFallback');
Object.defineProperty(NotFound, ROUTE_FALLBACK_COMPONENT_FLAG, {
  value: true,
  enumerable: false,
  configurable: false,
  writable: false,
});

export const routeMap = {
  // 后端应使用这些 componentCode 与前端约定
  'public-login': () => import('@/pages/public/login/LoginPage.vue'),
  'public-notfound': () => import('@/pages/public/404/NotFound.vue'),
  'normal-home': () => import('@/pages/normal/home/HomePage.vue'),
  // 学生端提交界面
  'normal-submission': () => import('@/pages/normal/submission/index.vue'),
  'normal-scoring-list': () => import('@/pages/normal/scoring/list/index.vue'),
  'normal-project-scoring': () => import('@/pages/normal/scoring/groups/index.vue'),

  // 管理员提交评分界面
  'admin-submission': () => import('@/pages/admin/submission/index.vue'),
  'admin-project-list': () => import('@/pages/admin/project/list/index.vue'),
  'admin-project-edit': () => import('@/pages/admin/project/edit/index.vue'),
  'admin-project-group': () => import('@/pages/admin/project-group/index.vue'),
  'admin-reviewer-group': () => import('@/pages/admin/reviewer-group/ReviewerGroupList.vue'),
  'admin-reviewer-group-upsert': () => import('@/pages/admin/reviewer-group/upsert/index.vue'),
  'admin-scoring-stds': () => import('@/pages/admin/scoring-std/index.vue'),
  'admin-user': () => import('@/pages/admin/user/index.vue'),

  'admin-statistic': () => import('@/pages/admin/statistic/StatisticPannel.vue'),
  'admin-project-statistic': () => import('@/pages/admin/project/statistic/index.vue'),
  'admin-project-statistic-detail': () => import('@/pages/admin/project/statistic/detail/index.vue'),

  // 测试提交界面
  'scoring-submission': () => import('@/pages/scoring/submission/index.vue'),
  'super-monitor-online': () => import('@/pages/super-admin/monitor/online/index.vue'),
  'super-monitor-server': () => import('@/pages/super-admin/monitor/server/index.vue'),
  'super-menu-management': () => import('@/pages/super-admin/menu/index.vue'),
  'super-ai-settings': () => import('@/pages/super-admin/ai-settings/index.vue'),
};

if (import.meta.env.VITE_SHOW_TEST_ROUTES === 'true') {
  const testDialog = () => import('@/test/pages/testDialog.vue')
  const testAgent = () => import('@/test/pages/agent.vue')
  const loginTest = () => import("@/test/pages/LoginTest.vue")
  const uploadFile = () => import("@/test/pages/uploadFile/uploadFileSingleThread.vue")
  routeMap['test-router-tree'] = () => import('@/test/pages/routerTreeData.vue');
  routeMap['test-dialog'] = testDialog;
  // 实验性 Page Agent 默认关闭：关闭时不注册测试入口，避免加载测试页/外部端点
  if (isPageAgentAvailable()) {
    routeMap['test-agent'] = testAgent;
  }
  routeMap['login-test'] = loginTest;
  routeMap['upload-file'] = uploadFile;
  routeMap['testChunkedUploader'] = () => import("@/test/pages/testChunkedUploader.vue")
  routeMap.submission = routeMap['normal-submission'];
}

const DIAGNOSTIC_VALUE_MAX_LENGTH = 120;

/**
 * 冲洗诊断字段：仅输出白名单字段，截断超长值，避免把完整后端节点或敏感数据写入日志
 * @param {*} value
 * @returns {string}
 */
function formatDiagnosticValue(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return text.length > DIAGNOSTIC_VALUE_MAX_LENGTH
    ? `${text.slice(0, DIAGNOSTIC_VALUE_MAX_LENGTH)}...`
    : text;
}

/**
 * 判断 componentCode 是否在本地映射表中
 * @param {string} componentCode
 * @returns {boolean}
 */
export function isKnownComponentCode(componentCode) {
  if (!componentCode) return false;
  return Object.prototype.hasOwnProperty.call(routeMap, componentCode);
}

/**
 * 判断组件是否为 404 兜底组件
 * @param {*} component
 * @returns {boolean}
 */
export function isFallbackComponent(component) {
  return Boolean(component && component[ROUTE_FALLBACK_COMPONENT_FLAG] === true);
}

/**
 * 输出未知 componentCode 的可定位诊断日志
 * 仅包含 componentCode / menuCode / routeName / path，便于定位后端菜单配置与前端映射不一致。
 * @param {string} componentCode
 * @param {object} [context]
 */
export function warnUnknownComponentCode(componentCode, context = {}) {
  const details = [
    `componentCode=${formatDiagnosticValue(componentCode)}`,
    context?.menuCode ? `menuCode=${formatDiagnosticValue(context.menuCode)}` : '',
    context?.routeName ? `routeName=${formatDiagnosticValue(context.routeName)}` : '',
    context?.path ? `path=${formatDiagnosticValue(context.path)}` : '',
  ].filter(Boolean);
  console.warn(
    `[routeMap] Unknown componentCode, falling back to NotFound${details.length ? `: ${details.join(', ')}` : ''}`,
  );
}

/**
 * 将后端 componentCode 映射为本地组件加载器
 * - 未提供 componentCode 返回 null
 * - 未知 componentCode 输出诊断日志并回退到 404 组件
 * @param {string} componentCode
 * @param {{menuCode?: string, routeName?: string, path?: string}} [context] 诊断上下文（来自后端节点）
 * @returns {Function|null}
 */
export function mapComponent(componentCode, context = {}) {
  if (!componentCode) return null;
  if (isKnownComponentCode(componentCode)) return routeMap[componentCode];
  warnUnknownComponentCode(componentCode, context);
  return NotFound;
}

export default { routeMap, mapComponent };
