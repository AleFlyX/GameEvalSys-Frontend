import { defineStore } from "pinia";
import { ref, shallowRef, computed, onScopeDispose } from "vue";
import { userApi } from "@/api/user.js";
import { normalizeStringList } from "@/domain/auth/permission";
import {
  DEFAULT_USER_INFO,
  clearSession,
  getSessionEpoch,
  invalidateSessionEpoch,
  readSession,
  readToken,
  saveSession,
  startSession,
  subscribeSession,
} from "@/domain/auth/session";

const createDefaultUserInfo = () => ({ ...DEFAULT_USER_INFO });

/**
 * 判断 profile 请求错误是否代表认证失效（需要清理会话）
 * - HTTP 401（request.js 刷新仍失败后会清理会话）
 * - HTTP 200 业务 code=401（如 /auth/me 返回“未登录或用户不存在”）
 * 网络错误 / 5xx / 业务非 401 错误不算认证失效：保留 token，仅标记 profileStatus='failed'
 */
function isAuthInvalidError(error) {
  if (!error) return false;
  const status = error.response?.status ?? error.status;
  if (status === 401) return true;
  if (error.code === 401) return true;
  return false;
}

function normalizeProfileData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  return data;
}

export const useUserStore = defineStore("userStore", () => {
  // 统一从 session 模块安全读取（旧 key 迁移、损坏 userInfo 不抛错/不白屏）
  const initialSession = readSession();
  const token = ref(initialSession.token || "");
  const sid = ref(initialSession.sid || "");
  const expireTime = ref(initialSession.expireTime || "");
  const userInfo = ref(
    initialSession.userInfo ? { ...initialSession.userInfo } : createDefaultUserInfo(),
  );

  /** profile 水合状态：idle | loading | loaded | failed */
  const profileStatus = ref("idle");
  /** profile 最近一次加载失败的错误（成功后清空） */
  const profileError = shallowRef(null);

  let profilePromise = null;
  let profileLoadEpoch = null;

  const isLogin = computed(() => !!token.value);

  const userRole = computed(() => userInfo.value?.role || "");
  const isAdmin = computed(() => ["admin", "super_admin"].includes(userInfo.value?.role));
  const isSuperAdmin = computed(() => userInfo.value?.role === "super_admin");
  const isScorer = computed(() => userInfo.value?.role === "scorer");

  /** 用户角色列表：优先 profile.roles，回退 [role] */
  const roles = computed(() => {
    const list = normalizeStringList(userInfo.value?.roles);
    if (list.length) return list;
    return normalizeStringList([userInfo.value?.role]);
  });

  /** 用户权限码列表：空数组表示已加载但无权限 / 未水合；不再默认放行受保护路由 */
  const permissions = computed(() => {
    const rawPermissions = userInfo.value?.permissions ?? userInfo.value?.permissionCodes ?? [];
    return normalizeStringList(rawPermissions);
  });

  const isProfileLoaded = computed(() => profileStatus.value === "loaded");

  /* ==================== 内部状态辅助 ==================== */

  function resetProfileState() {
    profileStatus.value = "idle";
    profileError.value = null;
  }

  function resetLocalState() {
    token.value = "";
    sid.value = "";
    expireTime.value = "";
    userInfo.value = createDefaultUserInfo();
    resetProfileState();
  }

  function syncSessionToStore(session, options = {}) {
    const { includeUserInfo = true, resetUserInfo = false } = options;
    const next = session || {};
    if (typeof next.token === "string") token.value = next.token;
    if (typeof next.sid === "string") sid.value = next.sid;
    if (typeof next.expireTime === "string") expireTime.value = next.expireTime;
    if (includeUserInfo) {
      if (next.userInfo && typeof next.userInfo === "object") {
        userInfo.value = { ...next.userInfo };
      } else if (resetUserInfo) {
        userInfo.value = createDefaultUserInfo();
      }
    }
  }

  /**
   * 响应 session 模块变化：
   * - refreshed：只同步 token/sid/expireTime，保留已水合 profile
   * - login：同步新会话并重置 profile 状态（由 login() 随即强制水合）
   * - profile：仅回写持久化的 userInfo
   * - synced（多标签 storage）：同步 token/退出；外部登录/切换/token 轮换后 profile 置 idle 等待重新水合
   * - cleared（logout/刷新失败/外部退出）：清空 Store 状态（动态路由与菜单已由 clearSession 清理）
   */
  function handleSessionEvent(event) {
    if (!event || typeof event !== "object") return;

    if (event.type === "cleared") {
      resetLocalState();
      return;
    }

    const session = event.session || {};

    if (event.type === "updated") {
      if (event.source === "profile") {
        syncSessionToStore(session, { includeUserInfo: true, resetUserInfo: false });
        return;
      }
      if (event.source === "login") {
        syncSessionToStore(session, { includeUserInfo: true, resetUserInfo: true });
        resetProfileState();
        return;
      }
      // refresh / local: 保留已加载的 profile，仅同步会话凭证
      syncSessionToStore(session, { includeUserInfo: false });
      return;
    }

    if (event.type === "synced") {
      const previousToken = token.value;
      const previousSid = sid.value;
      const hadToken = !!previousToken;
      const tokenChanged = !!event.tokenChanged || session.token !== previousToken;
      const sidChanged = !!session.sid && session.sid !== previousSid;

      syncSessionToStore(session, {
        includeUserInfo: true,
        resetUserInfo: !hadToken || tokenChanged || sidChanged,
      });

      if (!session.token) {
        resetLocalState();
        return;
      }

      if (!hadToken || tokenChanged || sidChanged) {
        // 外部登录 / 切换账号 / token 轮换：旧 profile 不再可信，标记 idle
        // 不在此处自动请求 /auth/me，避免公开页面被触发水合；由受保护路由守卫或显式 ensureProfile 处理
        resetProfileState();
      }
    }
  }

  /* ==================== profile 水合 ==================== */

  function applyProfile(profile) {
    const current = userInfo.value && typeof userInfo.value === "object" ? userInfo.value : {};
    const profileRoles = normalizeStringList(profile.roles);
    const merged = {
      ...current,
      ...(profile.id !== undefined && profile.id !== null ? { id: profile.id } : {}),
      ...(profile.username !== undefined && profile.username !== null
        ? { username: profile.username }
        : {}),
      ...(profile.name !== undefined && profile.name !== null ? { name: profile.name } : {}),
      ...(profile.role !== undefined && profile.role !== null ? { role: profile.role } : {}),
      roles: profileRoles.length
        ? profileRoles
        : normalizeStringList([profile.role ?? current.role]),
      permissions: normalizeStringList(profile.permissions),
    };
    userInfo.value = merged;
    // 持久化到 userInfo key，保持 Store 与 session 存储单一数据源一致
    saveSession({ userInfo: merged }, { source: "profile" });
    return merged;
  }

  function startProfileLoad() {
    const epoch = getSessionEpoch();
    profileStatus.value = "loading";
    profileError.value = null;

    const promise = (async () => {
      try {
        const response = await userApi.getMe();
        // 请求期间若已退出/切换会话（epoch 变化或 token 已清空），丢弃晚到的 profile
        if (getSessionEpoch() !== epoch || !token.value) {
          return null;
        }
        const data = response?.data ?? response;
        const profile = normalizeProfileData(data);
        if (!profile) {
          throw new Error("获取用户权限信息响应格式异常");
        }
        const merged = applyProfile(profile);
        profileStatus.value = "loaded";
        profileError.value = null;
        return merged;
      } catch (error) {
        // 会话已变更：不覆盖新会话的状态
        if (getSessionEpoch() !== epoch || !token.value) {
          return null;
        }
        if (isAuthInvalidError(error) || !readToken()) {
          // 401：会话失效，统一清理认证与缓存；Store 状态由 cleared 事件重置
          if (readToken()) {
            clearSession({ source: "profile-unauthorized" });
          } else {
            resetProfileState();
          }
          profileError.value = error;
          return null;
        }
        // 业务/网络错误：保留 token，标记 failed（守卫不得放行受保护路由）
        profileStatus.value = "failed";
        profileError.value = error;
        return null;
      }
    })();

    profileLoadEpoch = epoch;
    profilePromise = promise;

    const clearPromise = () => {
      if (profilePromise === promise) {
        profilePromise = null;
        profileLoadEpoch = null;
      }
    };
    promise.then(clearPromise, clearPromise);

    return promise;
  }

  /**
   * 确保当前会话的 profile 已水合
   * - 无 token：重置状态并返回 null
   * - loading：复用同一进行中的 promise（守卫等待同一请求）
   * - loaded 且非 force：直接返回当前 userInfo
   * - failed 且非 force：返回 null（不自动重试，避免风暴；重新登录/刷新/refreshProfile() 可恢复）
   * - force:true：重新请求 /auth/me（权限变化后重新水合）
   * @param {{force?: boolean}} [options]
   * @returns {Promise<Object|null>}
   */
  async function ensureProfile(options = {}) {
    const { force = false } = options || {};
    if (!token.value) {
      resetProfileState();
      return null;
    }
    const currentEpoch = getSessionEpoch();
    if (profilePromise && profileLoadEpoch === currentEpoch) {
      return profilePromise;
    }
    if (!force && profileStatus.value === "loaded") {
      return userInfo.value;
    }
    if (!force && profileStatus.value === "failed") {
      return null;
    }
    return startProfileLoad();
  }

  /**
   * 强制重新水合 profile（例如权限在服务端发生变化后）
   */
  async function refreshProfile() {
    return ensureProfile({ force: true });
  }

  /* ==================== 会话操作 ==================== */

  /**
   * 清除登陆状态（同时清理 storage、动态路由缓存与 Store/profile 状态）
   */
  function clearUserStore() {
    resetLocalState();
    clearSession({ source: "user-store" });
  }

  /**
   * 登录：写入会话后立即强制水合 profile
   * 契约：
   * - profile 加载成功：resolve(profile)
   * - profile 加载失败（401/业务错误/网络错误）：reject 并停留在登录页提示
   *   - 401：会话已清理（isLogin=false）
   *   - 业务/网络错误：保留 token（isLogin=true）但 profileStatus='failed'，受保护路由守卫会拒绝；
   *     重新登录、刷新页面或 refreshProfile() 可重新水合
   * @param {object} loginForm
   * @returns {Promise<Object>}
   */
  async function login(loginForm) {
    const response = await userApi.login(loginForm);
    const data = response?.data || {};
    if (!data.token) {
      throw new Error("登录响应缺少访问令牌");
    }

    startSession({
      token: data.token,
      sid: data.sid || "",
      expireTime: data.expireTime || "",
      userInfo: data.userInfo || null,
    });

    const profile = await ensureProfile({ force: true });
    if (!profile) {
      const cause = profileError.value;
      const detail = cause?.message;
      if (!readToken()) {
        const authError = new Error(detail || "登录状态已失效，请重新登录");
        authError.cause = cause;
        authError.code = cause?.code;
        throw authError;
      }
      const error = new Error(
        detail ? `获取用户权限信息失败：${detail}` : "获取用户权限信息失败，请稍后重试",
      );
      error.cause = cause;
      error.code = cause?.code;
      throw error;
    }
    return profile;
  }

  function redirectToLoginPage() {
    try {
      if (typeof window !== "undefined" && window.location) {
        window.location.href = "/login";
      }
    } catch {
      // ignore navigation failure in non-browser/test environments
    }
  }

  /**
   * 登出：
   * - 立即递增会话 epoch，使在途刷新响应晚到时无法恢复旧会话
   * - 无论接口成功与否，finally 中统一清理认证、Store 与动态路由缓存
   * @returns {Promise<void>}
   */
  async function logout() {
    invalidateSessionEpoch();
    let logoutError = null;
    try {
      await userApi.logout();
    } catch (err) {
      logoutError = err;
    } finally {
      clearUserStore();
      redirectToLoginPage();
    }
    if (logoutError) throw logoutError;
  }

  // 订阅 session 变化（刷新同步 Store / 退出清理 / 多标签同步）
  const unsubscribeSession = subscribeSession(handleSessionEvent);
  if (typeof onScopeDispose === "function") {
    onScopeDispose(() => {
      unsubscribeSession();
    });
  }

  return {
    token,
    sid,
    expireTime,
    userInfo,
    profileStatus,
    profileError,
    isProfileLoaded,
    userRole,
    roles,
    permissions,
    isLogin,
    isScorer,
    isAdmin,
    isSuperAdmin,
    login,
    logout,
    clearUserStore,
    ensureProfile,
    refreshProfile,
  };
});
