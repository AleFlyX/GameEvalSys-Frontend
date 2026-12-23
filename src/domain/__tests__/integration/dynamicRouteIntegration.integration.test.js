/**
 * 集成测试 - 动态路由模块
 *
 * 测试路由转换与状态管理的交互：
 * 1. convertBackendNodes → menuTree: 将后端路由转换为扁平路由记录
 * 2. dynamicRouteState: 菜单树的读取/写入/清除与状态同步
 * 3. 权限系统与路由的协同
 */
import { describe, expect, it } from 'vitest';
import { convertBackendNodes } from '../../dynamicRoutes/dynamicRouteConverter';
import {
  readStoredMenuTree,
  writeStoredMenuTree,
} from '../../dynamicRoutes/dynamicRouteMenu';
import {
  clearDynamicMenuTree,
  hydrateDynamicMenuTree,
  resetDynamicRouteState,
  setDynamicMenuTree,
} from '../../dynamicRoutes/dynamicRouteState';
import {
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
} from '../../auth/permission';

// 使用全局 setup 文件处理 localStorage 模拟，参见 vitest.config.js 的 globalSetup
// 这些测试依赖 localStorage，确保运行前已 mock

describe('[集成] 动态路由模块 - 跨模块交互', () => {
  /* ==================== 场景1: 后端菜单树 → 路由记录 → 权限校验 ==================== */
  it('场景1: 从后端数据生成路由并验证权限集成', () => {
    // Step 1: 模拟后端菜单树
    const backendMenuTree = [
      {
        menuCode: 'dashboard',
        path: '/dashboard',
        routeName: 'dashboard',
        title: '仪表盘',
        componentCode: 'normal-dashboard',
        icon: 'el-icon-data-board',
        roles: ['super_admin', 'admin'],
        permissionCodes: ['menu:dashboard:view'],
        children: [
          {
            menuCode: 'overview',
            path: 'overview',
            routeName: 'overview',
            title: '概览',
            componentCode: 'normal-overview',
            roles: ['admin'],
            permissionCodes: ['menu:overview:view'],
          },
        ],
      },
      {
        menuCode: 'publicPage',
        path: '/public',
        routeName: 'publicPage',
        title: '公共页面',
        componentCode: 'public-page',
        // 无 roles/permissionCodes 限制
      },
    ];

    // Step 2: 转换为路由记录
    const mapComponent = (code) => (code ? () => import.meta.env ? `component-${code}` : code : null);
    const records = convertBackendNodes(backendMenuTree, mapComponent);

    // Step 3: 验证路由结构
    expect(records).toHaveLength(3);
    const dashboardRoute = records.find((r) => r.name === 'dashboard');
    const overviewRoute = records.find((r) => r.name === 'overview');
    const publicRoute = records.find((r) => r.name === 'publicPage');

    expect(dashboardRoute).toBeDefined();
    expect(dashboardRoute.meta.roles).toEqual(['super_admin', 'admin']);
    expect(dashboardRoute.meta.permissionCodes).toEqual(['menu:dashboard:view']);

    expect(overviewRoute).toBeDefined();
    expect(overviewRoute.path).toBe('dashboard/overview');

    expect(publicRoute).toBeDefined();
    expect(publicRoute.meta.roles).toEqual([]);
    expect(publicRoute.meta.permissionCodes).toEqual([]);

    // Step 4: 权限校验集成
    // super_admin 可以访问 dashboard
    expect(canAccessRouteByRoles(dashboardRoute.meta.roles, 'super_admin')).toBe(true);
    // normal 不能访问 dashboard
    expect(canAccessRouteByRoles(dashboardRoute.meta.roles, 'normal')).toBe(false);
    // 公共页面所有人可访问
    expect(canAccessRouteByRoles(publicRoute.meta.roles, 'normal')).toBe(true);

    // 权限码校验
    expect(canAccessRouteByPermissions(dashboardRoute.meta.permissionCodes, ['menu:dashboard:view'])).toBe(true);
    expect(canAccessRouteByPermissions(dashboardRoute.meta.permissionCodes, ['menu:other:view'])).toBe(false);
  });

  /* ==================== 场景2: localStorage 持久化与状态恢复 ==================== */
  it('场景2: 菜单树持久化与状态管理的完整周期', () => {
    // Step 1: 初始状态 - 无数据
    expect(readStoredMenuTree()).toEqual([]);

    // Step 2: 写入菜单树
    const menuTree = [
      { id: 1, menuCode: 'home', title: '首页', children: [] },
    ];
    writeStoredMenuTree(menuTree);
    expect(readStoredMenuTree()).toEqual(menuTree);

    // Step 3: setDynamicMenuTree 写入持久化+设置响应式
    const expandedTree = [
      { id: 1, menuCode: 'home', title: '首页', children: [{ id: 2, menuCode: 'sub', title: '子页' }] },
    ];
    const result = setDynamicMenuTree(expandedTree);
    expect(result).toEqual(expandedTree);
    expect(readStoredMenuTree()).toEqual(expandedTree);

    // Step 4: hydrateDynamicMenuTree 从 localStorage 恢复
    const hydrated = hydrateDynamicMenuTree();
    expect(hydrated).toEqual(expandedTree);

    // Step 5: 清除
    clearDynamicMenuTree();
    expect(readStoredMenuTree()).toEqual([]);

    // Step 6: resetDynamicRouteState
    writeStoredMenuTree([{ id: 1 }]);
    resetDynamicRouteState();
    expect(readStoredMenuTree()).toEqual([]);
  });

  /* ==================== 场景3: 类绝对路径与相对路径的路由生成 ==================== */
  it('场景3: 复杂嵌套路径下路由记录的生成与权限集成', () => {
    const backendData = [
      {
        menuCode: 'scoringMgmt',
        path: '/scoring',
        routeName: 'scoringMgmt',
        title: '打分管理',
        roles: ['super_admin', 'admin', 'scorer'],
        children: [
          {
            menuCode: 'projectScoring',
            path: ':projectId',
            routeName: 'projectScoring',
            title: '项目打分',
            componentCode: 'scoring-project',
            roles: ['scorer'],
            permissionCodes: ['scoring:submit'],
          },
        ],
      },
      {
        menuCode: 'adminPanel',
        path: '/admin',
        routeName: 'adminPanel',
        title: '管理面板',
        roles: ['super_admin'],
        children: [
          {
            menuCode: 'reviewerGroups',
            path: 'admin/reviewer-groups', // 类绝对路径
            routeName: 'reviewerGroups',
            title: '评审组管理',
            componentCode: 'admin-reviewer-group',
          },
        ],
      },
    ];

    const records = convertBackendNodes(backendData, (c) => (c ? () => c : null));

    // 动态参数路径: scoring/:projectId
    const projectScoring = records.find((r) => r.name === 'projectScoring');
    expect(projectScoring.path).toBe('scoring/:projectId');
    expect(projectScoring.meta.roles).toEqual(['scorer']);

    // 类绝对路径: admin/reviewer-groups (不拼接父路径)
    const reviewerGroup = records.find((r) => r.name === 'reviewerGroups');
    expect(reviewerGroup.path).toBe('admin/reviewer-groups');
    // 无角色限制的路由（继承自父节点? 不, 路由不继承roles）
    expect(reviewerGroup.meta.roles).toEqual([]);

    // 权限集成: scorer 可以访问 projectScoring
    expect(canAccessRouteByRoles(projectScoring.meta.roles, 'scorer')).toBe(true);
    expect(canAccessRouteByRoles(projectScoring.meta.roles, 'admin')).toBe(false);
    expect(canAccessRouteByPermissions(projectScoring.meta.permissionCodes, ['scoring:submit'])).toBe(true);
    expect(canAccessRouteByPermissions(projectScoring.meta.permissionCodes, ['scoring:view'])).toBe(false);
  });

  /* ==================== 场景4: localStorage 容错处理 ==================== */
  it('场景4: localStorage 中无效数据的容错', () => {
    // 写入非法 JSON
    localStorage.setItem('menuTree', 'not-json');
    expect(readStoredMenuTree()).toEqual([]);

    // 写入 null
    localStorage.setItem('menuTree', 'null');
    expect(readStoredMenuTree()).toEqual([]);

    // 写入非数组
    localStorage.setItem('menuTree', '{"key": "value"}');
    expect(readStoredMenuTree()).toEqual([]);

    // 空值
    localStorage.removeItem('menuTree');
    expect(readStoredMenuTree()).toEqual([]);
  });
});
