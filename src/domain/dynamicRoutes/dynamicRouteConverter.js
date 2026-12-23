import { RouterView } from 'vue-router';

// 与 router/routeMap.js 约定：404 兜底组件带有该 Symbol 标记，供 converter 识别“未知组件”
const ROUTE_FALLBACK_COMPONENT_FLAG = Symbol.for('gameeval.dynamicRoute.componentFallback');
const DIAGNOSTIC_VALUE_MAX_LENGTH = 120;

function isFallbackComponent(component) {
  return Boolean(component && component[ROUTE_FALLBACK_COMPONENT_FLAG] === true);
}

function formatDiagnosticValue(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return text.length > DIAGNOSTIC_VALUE_MAX_LENGTH
    ? `${text.slice(0, DIAGNOSTIC_VALUE_MAX_LENGTH)}...`
    : text;
}

function buildComponentDiagnosticContext(node, fullPath) {
  return {
    menuCode: node?.menuCode || '',
    routeName: node?.routeName || node?.name || '',
    path: fullPath || '',
  };
}

function formatDiagnosticDetails(componentCode, context) {
  const details = [
    `componentCode=${formatDiagnosticValue(componentCode)}`,
    context?.menuCode ? `menuCode=${formatDiagnosticValue(context.menuCode)}` : '',
    context?.routeName ? `routeName=${formatDiagnosticValue(context.routeName)}` : '',
    context?.path ? `path=${formatDiagnosticValue(context.path)}` : '',
  ].filter(Boolean);
  return details.length ? `: ${details.join(', ')}` : '';
}

function markUnknownComponent(meta, componentCode) {
  meta.unknownComponent = true;
  meta.componentCode = String(componentCode);
}

function warnUnknownComponent(componentCode, context) {
  // 仅输出白名单诊断字段（componentCode/menuCode/routeName/path），不输出完整后端节点
  console.warn(
    `[dynamicRouteConverter] Unknown componentCode, falling back to RouterView${formatDiagnosticDetails(componentCode, context)}`,
  );
}

/**
 * Normalize a route name to a safe string (alphanumeric, underscore, dash).
 * @param {object|string} route - Route-like object or string used to derive a name.
 * @returns {string} normalized route name
 */
function normalizeRouteName(route) {
  const rawName = route?.name || route?.path || 'dynamic-route';
  return String(rawName).replace(/[^\w-]+/g, '_');
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((role) => String(role || '').trim())
    .filter(Boolean)
    .filter((role, index, list) => list.indexOf(role) === index);
}

/**
 * Resolve route roles directly from the backend payload.
 * Frontend no longer infers role scope from route path or menuCode.
 * @param {object} node - backend node
 * @returns {string[]} allowed roles
 */
function resolveRouteRoles(node) {
  const primaryRoles = Array.isArray(node?.roles) && node.roles.length ? node.roles : node?.roleCodes;
  return normalizeStringList(primaryRoles);
}

/**
 * Resolve permission codes directly from the backend payload.
 * @param {object} node - backend node
 * @returns {string[]} permission codes
 */
function resolvePermissionCodes(node) {
  return normalizeStringList(node?.permissionCodes);
}

/**
 * Normalize to an absolute-ish path string. Returns empty string for falsy input.
 * @param {string} value
 * @returns {string}
 */
function normalizeAbsolutePath(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

function isAbsoluteLikePath(rawPath) {
  const path = String(rawPath || '').trim();
  if (!path) return false;
  if (path.startsWith('/')) return true;
  const firstSegment = path.split('/')[0];
  return ['admin', 'super-admin', 'scoring', 'home'].includes(firstSegment);
}

function buildFullPath(rawPath, parentFullPath) {
  const raw = String(rawPath || '').trim();
  if (!raw) return normalizeAbsolutePath(parentFullPath || '');
  if (raw.startsWith('/') || isAbsoluteLikePath(raw)) return normalizeAbsolutePath(raw);
  if (!parentFullPath) return normalizeAbsolutePath(raw);
  return normalizeAbsolutePath(`${normalizeAbsolutePath(parentFullPath)}/${raw}`);
}

function toChildPath(fullPath) {
  return String(fullPath || '').replace(/^\//, '');
}

function shouldRenderRoute(node) {
  if (node?.componentCode) return true;
  const hasChildren = Array.isArray(node?.children) && node.children.length > 0;
  return !hasChildren;
}

/**
 * Convert a backend node to a vue-router RouteRecord-like object.
 * @param {object} node - backend node
 * @param {string} fullPath - absolute full path for this node
 * @param {(code: string, context?: {menuCode?: string, routeName?: string, path?: string}) => any} mapComponent - function mapping componentCode -> component
 * @returns {object|null} route record
 */
function convertNode(node, fullPath, mapComponent) {
  if (!shouldRenderRoute(node)) return null;

  const path = toChildPath(fullPath);
  const name = node.routeName || node.menuCode || path || normalizeRouteName(node);
  const meta = {
    title: node.title || node.menuName || '',
    icon: node.icon || '',
    hidden: !!node.hidden,
    roles: resolveRouteRoles(node),
    permissionCodes: resolvePermissionCodes(node),
  };

  const record = { path, name, meta };
  const componentCode = node.componentCode;
  const hasMapper = typeof mapComponent === 'function';
  const context = buildComponentDiagnosticContext(node, fullPath);
  const comp = hasMapper ? mapComponent(componentCode, context) : null;

  if (comp) {
    record.component = comp;
    // mapper 返回了带兜底标记的 404 组件（如 routeMap 对未知 componentCode 的兜底）
    if (componentCode && isFallbackComponent(comp)) {
      markUnknownComponent(meta, componentCode);
    }
  } else if (componentCode) {
    record.component = RouterView;
    // 提供了 mapper 但无法解析该 componentCode：输出可定位日志并在 meta 上标记，仍回退 RouterView 不崩溃
    if (hasMapper) {
      markUnknownComponent(meta, componentCode);
      warnUnknownComponent(componentCode, context);
    }
  }

  return record;
}

function flattenBackendNodes(nodes, parentFullPath, mapComponent, out) {
  const list = Array.isArray(nodes) ? nodes : [];
  list.forEach((node) => {
    if (!node) return;
    const fullPath = buildFullPath(node.path || node.routePath || node.routeName || node.menuCode || '', parentFullPath);
    const record = convertNode(node, fullPath, mapComponent);
    if (record) out.push(record);
    if (Array.isArray(node.children) && node.children.length > 0) {
      flattenBackendNodes(node.children, fullPath, mapComponent, out);
    }
  });
}

/**
 * 扁平来自后端的路由节点数据为 vue-router RouteRecord 数组
 * - 对于没有 componentCode 的节点，如果它是一个分组（有 children），则不渲染路由（即不生成 RouteRecord），但会继续处理其子节点
 * - 对于没有 componentCode 的叶子节点，则使用 RouterView 作为组件的 fallback，以确保路由可访问但不渲染内容
 * - 对于有 componentCode 但 mapComponent 无法解析的节点，使用 RouterView 作为 fallback，输出含 componentCode/menuCode/routeName/path 的可定位警告，并在 meta 标记 unknownComponent/componentCode
 * - 当 mapComponent 返回带落底标记的 404 组件（如 routeMap 对未知 componentCode 的回退）时，同样在 meta 标记 unknownComponent
 * @param {Array} data - 后端节点数组
 * @param {(code: string, context?: {menuCode?: string, routeName?: string, path?: string}) => any} mapComponent - 可选的 componentCode 映射函数
 * @returns {Array} RouteRecord 数组
 */
export function convertBackendNodes(data = [], mapComponent) {
  if (!Array.isArray(data)) return [];
  if (mapComponent && typeof mapComponent !== 'function') {
    // defensive: if provided but not a function, warn and ignore

    console.warn('convertBackendNodes: mapComponent is not a function, ignoring it.');
    mapComponent = null;
  }
  const records = [];
  flattenBackendNodes(data, '', mapComponent, records);
  return records;
}

export default { convertBackendNodes };
