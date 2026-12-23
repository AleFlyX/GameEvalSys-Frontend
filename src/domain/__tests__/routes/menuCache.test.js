/**
 * F05 单元测试：菜单缓存隔离（身份 / schema 版本 / TTL / 旧缓存迁移 / 损坏容错）
 * 覆盖 src/domain/dynamicRoutes/dynamicRouteMenu.js 与 dynamicRouteState.js
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MENU_TREE_CACHE_TTL_MS,
  MENU_TREE_LEGACY_STORAGE_KEY,
  MENU_TREE_SCHEMA_VERSION,
  MENU_TREE_STORAGE_PREFIX,
  clearAllStoredMenuTrees,
  clearStoredMenuTree,
  getMenuCacheKey,
  isMenuCacheExpired,
  readStoredMenuCache,
  readStoredMenuTree,
  resolveMenuIdentity,
  writeStoredMenuTree,
} from '../../dynamicRoutes/dynamicRouteMenu';
import {
  clearDynamicMenuTree,
  hydrateDynamicMenuTree,
  menuTree,
  resetDynamicRouteState,
  routesReady,
  setDynamicMenuTree,
  setDynamicRoutesReady,
} from '../../dynamicRoutes/dynamicRouteState';

const ADMIN = { id: 1, username: 'admin', role: 'admin' };
const NORMAL = { id: 2, username: 'normal', role: 'normal' };
const ADMIN_TREE = [
  {
    menuCode: 'adminUsers',
    path: '/admin/users',
    routeName: 'adminUsers',
    title: '用户管理',
    componentCode: 'admin-user',
    children: [],
  },
];
const NORMAL_TREE = [
  {
    menuCode: 'home',
    path: '/home',
    routeName: 'home',
    title: '首页',
    componentCode: 'normal-home',
  },
];

function setCurrentUser(user) {
  if (user) {
    localStorage.setItem('userInfo', JSON.stringify(user));
  } else {
    localStorage.removeItem('userInfo');
  }
}

function storedMenuKeys() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && (key === 'menuTree' || key.startsWith('menuTree:'))) keys.push(key);
  }
  return keys.sort();
}

describe('[F05] 菜单缓存：身份隔离 / 版本 / TTL / 迁移 / 容错', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDynamicRouteState();
    setCurrentUser(null);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setCurrentUser(null);
    resetDynamicRouteState();
    localStorage.clear();
  });

  describe('写入与读取基础契约', () => {
    it('写入后按当前身份读取，key 为 menuTree:v2:<identity>，payload 含 tree/identity/savedAt/version', () => {
      setCurrentUser(ADMIN);
      const savedAt = Date.now();
      expect(writeStoredMenuTree(ADMIN_TREE, { now: savedAt })).toBe(true);

      const key = getMenuCacheKey();
      expect(key.startsWith(MENU_TREE_STORAGE_PREFIX)).toBe(true);
      expect(key).toBe(getMenuCacheKey(ADMIN));
      expect(key).toContain('admin');
      expect(key).toContain('1');

      const raw = JSON.parse(localStorage.getItem(key));
      expect(raw.tree).toEqual(ADMIN_TREE);
      expect(raw.identity).toBe(resolveMenuIdentity(ADMIN));
      expect(raw.savedAt).toBe(savedAt);
      expect(raw.version).toBe(MENU_TREE_SCHEMA_VERSION);

      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);
      // 新格式写入后不应残留旧版裸 key
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();
    });

    it('readStoredMenuCache 返回来源/身份/时间等元信息', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE, { now: 1000 });
      const cache = readStoredMenuCache({ now: 2000 });
      expect(cache).not.toBeNull();
      expect(cache.source).toBe('v2');
      expect(cache.tree).toEqual(ADMIN_TREE);
      expect(cache.identity).toBe(resolveMenuIdentity(ADMIN));
      expect(cache.savedAt).toBe(1000);
      expect(cache.version).toBe(MENU_TREE_SCHEMA_VERSION);
    });

    it('非数组写入按空数组处理，不会保存脏结构', () => {
      setCurrentUser(ADMIN);
      expect(writeStoredMenuTree({ not: 'array' })).toBe(true);
      expect(readStoredMenuTree()).toEqual([]);
      // 写入空数组会清理旧 key 后写入空树缓存
      expect(localStorage.getItem(getMenuCacheKey())).not.toBeNull();
      const payload = JSON.parse(localStorage.getItem(getMenuCacheKey()));
      expect(payload.tree).toEqual([]);
    });

    it('旧版裸 menuTree 缓存自动迁移到当前身份的 v2 key，并删除旧 key', () => {
      setCurrentUser(ADMIN);
      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, JSON.stringify(ADMIN_TREE));

      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();
      const payload = JSON.parse(localStorage.getItem(getMenuCacheKey(ADMIN)));
      expect(payload.tree).toEqual(ADMIN_TREE);
      expect(payload.version).toBe(MENU_TREE_SCHEMA_VERSION);
      expect(payload.identity).toBe(resolveMenuIdentity(ADMIN));
      // 二次读取稳定
      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);
    });

    it('旧版空数组/损坏 JSON 缓存会被清理并返回空', () => {
      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, JSON.stringify([]));
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();

      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, 'not-json');
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();

      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, JSON.stringify({ key: 'value' }));
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();
    });
  });

  describe('身份隔离', () => {
    it('不同身份缓存互不复用：管理员写入后普通账号读取为空', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);

      setCurrentUser(NORMAL);
      expect(readStoredMenuTree()).toEqual([]);

      writeStoredMenuTree(NORMAL_TREE);
      expect(readStoredMenuTree()).toEqual(NORMAL_TREE);

      // 切回管理员，仍读到自己的缓存（未被普通账号覆盖）
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);
      expect(getMenuCacheKey(ADMIN)).not.toBe(getMenuCacheKey(NORMAL));
    });

    it('同角色不同 userId 也按身份隔离', () => {
      setCurrentUser({ id: 11, role: 'admin', username: 'admin-a' });
      writeStoredMenuTree(ADMIN_TREE);
      setCurrentUser({ id: 12, role: 'admin', username: 'admin-b' });
      expect(readStoredMenuTree()).toEqual([]);
    });

    it('无 userInfo 时使用匿名身份，不与已登录身份缓存混用', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      setCurrentUser(null);
      expect(readStoredMenuTree()).toEqual([]);
      expect(resolveMenuIdentity()).toBe('anonymous');

      writeStoredMenuTree(NORMAL_TREE);
      expect(readStoredMenuTree()).toEqual(NORMAL_TREE);
      // 管理员缓存仍独立保留
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);
    });

    it('旧格式对象缓存携带的身份与当前身份不一致时不得复用，且不写入当前身份缓存', () => {
      setCurrentUser(NORMAL);
      localStorage.setItem(
        MENU_TREE_LEGACY_STORAGE_KEY,
        JSON.stringify({
          tree: ADMIN_TREE,
          identity: resolveMenuIdentity(ADMIN),
          savedAt: Date.now(),
          version: MENU_TREE_SCHEMA_VERSION,
        }),
      );

      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(getMenuCacheKey(NORMAL))).toBeNull();
    });

    it('payload 内 identity 与当前身份不符（即使 key 命中）时拒绝复用并清理', () => {
      setCurrentUser(NORMAL);
      const key = getMenuCacheKey(NORMAL);
      localStorage.setItem(
        key,
        JSON.stringify({
          tree: ADMIN_TREE,
          identity: 'admin:1',
          savedAt: Date.now(),
          version: MENU_TREE_SCHEMA_VERSION,
        }),
      );

      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();
    });

    it('显式指定 identity（字符串/对象）读写不影响默认身份解析', () => {
      setCurrentUser(NORMAL);
      writeStoredMenuTree(ADMIN_TREE, { identity: 'admin:1' });
      expect(readStoredMenuTree({ identity: 'admin:1' })).toEqual(ADMIN_TREE);
      expect(readStoredMenuTree({ identity: ADMIN })).toEqual(ADMIN_TREE);
      expect(readStoredMenuTree()).toEqual([]);
    });
  });

  describe('schema 版本与过期时间', () => {
    it('版本不符的缓存视为无效并清理', () => {
      setCurrentUser(ADMIN);
      const key = getMenuCacheKey(ADMIN);
      localStorage.setItem(
        key,
        JSON.stringify({
          tree: ADMIN_TREE,
          identity: resolveMenuIdentity(ADMIN),
          savedAt: Date.now(),
          version: MENU_TREE_SCHEMA_VERSION + 1,
        }),
      );
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();
    });

    it('TTL 内可读，达到/超过 TTL 后过期并清理', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      const key = getMenuCacheKey(ADMIN);

      vi.advanceTimersByTime(MENU_TREE_CACHE_TTL_MS - 1);
      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);
      expect(localStorage.getItem(key)).not.toBeNull();

      vi.advanceTimersByTime(2);
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();
    });

    it('savedAt 缺失/非法/明显来自未来视为无效或过期', () => {
      setCurrentUser(ADMIN);
      const key = getMenuCacheKey(ADMIN);
      const base = { tree: ADMIN_TREE, identity: resolveMenuIdentity(ADMIN), version: MENU_TREE_SCHEMA_VERSION };

      localStorage.setItem(key, JSON.stringify({ ...base, savedAt: 'not-a-number' }));
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();

      localStorage.setItem(key, JSON.stringify({ ...base, savedAt: Date.now() + 60 * 60 * 1000 }));
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();

      localStorage.setItem(key, JSON.stringify({ ...base }));
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();
    });

    it('isMenuCacheExpired 边界：TTL 内有效、达到 TTL 过期、异常时间戳过期', () => {
      const now = 10_000_000;
      expect(isMenuCacheExpired(now - 1000, now)).toBe(false);
      expect(isMenuCacheExpired(now - MENU_TREE_CACHE_TTL_MS, now)).toBe(true);
      expect(isMenuCacheExpired(now - MENU_TREE_CACHE_TTL_MS - 1, now)).toBe(true);
      expect(isMenuCacheExpired(undefined, now)).toBe(true);
      expect(isMenuCacheExpired('bad', now)).toBe(true);
      expect(isMenuCacheExpired(now + 24 * 60 * 60 * 1000, now)).toBe(true);
    });
  });

  describe('损坏缓存容错', () => {
    it.each([
      ['非法 JSON', '{not-json'],
      ['null', 'null'],
      ['数组但非对象', '[]'],
      ['tree 非数组', JSON.stringify({ tree: { a: 1 }, version: 2, savedAt: 1 })],
      ['缺少 tree', JSON.stringify({ version: 2, savedAt: 1 })],
    ])('缓存内容异常（%s）时返回空并清理 key', (_label, raw) => {
      setCurrentUser(ADMIN);
      const key = getMenuCacheKey(ADMIN);
      localStorage.setItem(key, raw);
      expect(readStoredMenuTree()).toEqual([]);
      expect(localStorage.getItem(key)).toBeNull();
    });
  });

  describe('写入空树 / 清理语义', () => {
    it('写入空数组会清理全部旧缓存（含其他身份），只保留当前身份的空树', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      setCurrentUser(NORMAL);
      writeStoredMenuTree(NORMAL_TREE);
      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, JSON.stringify(ADMIN_TREE));

      writeStoredMenuTree([]);

      const keys = storedMenuKeys();
      expect(keys).toEqual([getMenuCacheKey(NORMAL)]);
      const payload = JSON.parse(localStorage.getItem(getMenuCacheKey(NORMAL)));
      expect(payload.tree).toEqual([]);

      // 切回管理员也不会读到旧菜单
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual([]);
    });

    it('clearStoredMenuTree() 默认清理全部身份缓存与旧版 key', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      setCurrentUser(NORMAL);
      writeStoredMenuTree(NORMAL_TREE);
      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, '[]');

      expect(clearStoredMenuTree()).toBe(true);
      expect(storedMenuKeys()).toEqual([]);
      expect(readStoredMenuTree()).toEqual([]);
    });

    it('clearStoredMenuTree({ identity }) 只清理指定身份缓存（仍会清理旧版 key）', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      setCurrentUser(NORMAL);
      writeStoredMenuTree(NORMAL_TREE);

      clearStoredMenuTree({ identity: ADMIN });
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual([]);
      setCurrentUser(NORMAL);
      expect(readStoredMenuTree()).toEqual(NORMAL_TREE);
    });

    it('userInfo 已先被清理（退出流程）时 clearStoredMenuTree 仍能清掉旧身份缓存', () => {
      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      localStorage.removeItem('userInfo');
      expect(clearStoredMenuTree()).toBe(true);
      expect(storedMenuKeys()).toEqual([]);
    });

    it('localStorage 不支持枚举 key 时，空树写入与 reset 仍能清理已知身份的旧缓存', () => {
      const store = {};
      vi.stubGlobal('localStorage', {
        getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
        setItem: (key, value) => {
          store[key] = String(value);
        },
        removeItem: (key) => {
          delete store[key];
        },
      });

      setCurrentUser(ADMIN);
      writeStoredMenuTree(ADMIN_TREE);
      setCurrentUser(NORMAL);
      writeStoredMenuTree(NORMAL_TREE);
      writeStoredMenuTree([]);

      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual([]);
      expect(store[getMenuCacheKey(ADMIN)]).toBeUndefined();
      expect(store[getMenuCacheKey(NORMAL)]).toBeDefined();

      // reset 也应清掉全部已知身份缓存
      setCurrentUser(NORMAL);
      writeStoredMenuTree(NORMAL_TREE);
      resetDynamicRouteState();
      setCurrentUser(NORMAL);
      expect(readStoredMenuTree()).toEqual([]);
      expect(store[getMenuCacheKey(NORMAL)]).toBeUndefined();
    });
  });

  describe('dynamicRouteState 状态联动', () => {
    it('setDynamicMenuTree 写入状态与缓存；hydrateDynamicMenuTree 按当前身份恢复', () => {
      setCurrentUser(ADMIN);
      expect(setDynamicMenuTree(ADMIN_TREE)).toEqual(ADMIN_TREE);
      expect(menuTree.value).toEqual(ADMIN_TREE);
      expect(readStoredMenuTree()).toEqual(ADMIN_TREE);

      menuTree.value = [];
      expect(hydrateDynamicMenuTree()).toEqual(ADMIN_TREE);
      expect(menuTree.value).toEqual(ADMIN_TREE);
    });

    it('setDynamicMenuTree([]) 清空状态、写入空树并清理旧菜单缓存，不保留旧菜单', () => {
      setCurrentUser(ADMIN);
      setDynamicMenuTree(ADMIN_TREE);
      setCurrentUser(NORMAL);
      setDynamicMenuTree(NORMAL_TREE);

      setDynamicMenuTree([]);
      expect(menuTree.value).toEqual([]);
      expect(readStoredMenuTree()).toEqual([]);
      // 切回管理员也不再读到旧树
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual([]);
      expect(hydrateDynamicMenuTree()).toEqual([]);
    });

    it('clearDynamicMenuTree 清空状态与全部缓存', () => {
      setCurrentUser(ADMIN);
      setDynamicMenuTree(ADMIN_TREE);
      expect(clearDynamicMenuTree()).toEqual([]);
      expect(menuTree.value).toEqual([]);
      expect(storedMenuKeys()).toEqual([]);
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual([]);
    });

    it('resetDynamicRouteState 幂等：清空 menuTree、routesReady 与全部缓存', () => {
      setCurrentUser(ADMIN);
      setDynamicMenuTree(ADMIN_TREE);
      setDynamicRoutesReady(true);
      expect(routesReady.value).toBe(true);

      resetDynamicRouteState();
      expect(menuTree.value).toEqual([]);
      expect(routesReady.value).toBe(false);
      expect(storedMenuKeys()).toEqual([]);
      expect(readStoredMenuTree()).toEqual([]);

      // 幂等重复调用不抛错
      expect(() => resetDynamicRouteState()).not.toThrow();
      expect(routesReady.value).toBe(false);
    });

    it('无 window / localStorage 不可用时安全降级（不抛错）', () => {
      vi.stubGlobal('localStorage', undefined);
      expect(typeof window).toBe('undefined');
      expect(() => readStoredMenuTree()).not.toThrow();
      expect(readStoredMenuTree()).toEqual([]);
      expect(writeStoredMenuTree(ADMIN_TREE)).toBe(false);
      expect(() => setDynamicMenuTree(ADMIN_TREE)).not.toThrow();
      expect(menuTree.value).toEqual(ADMIN_TREE);
      expect(() => clearAllStoredMenuTrees()).not.toThrow();
      expect(() => resetDynamicRouteState()).not.toThrow();
      expect(routesReady.value).toBe(false);
      expect(menuTree.value).toEqual([]);
    });
  });
});
