<template>
  <div class="login-page">
    <ThemeToggle class="login-theme-toggle" with-label />

    <!-- 左侧品牌展示区 -->
    <div class="login-brand-panel">
      <div class="brand-bg-pattern"></div>
      <div class="brand-content">
        <div class="brand-header">
          <BrandIcon size="large" :is-collapsed="true" />
          <h1 class="brand-title">课题项目打分系统</h1>
        </div>
        <p class="brand-slogan">为项目评审提供高效、透明、标准化的评估体验</p>

        <div class="feature-list">
          <div class="feature-item">
            <el-icon>
              <DataLine />
            </el-icon>
            <div>
              <h3>多维度评分体系</h3>
              <p>支持多指标体系灵活配置</p>
            </div>
          </div>
          <div class="feature-item">
            <el-icon>
              <Checked />
            </el-icon>
            <div>
              <h3>评审流程标准化</h3>
              <p>状态实时追踪，任务一目了然</p>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 右侧表单区 -->
    <div class="login-form-panel">
      <div class="login-card">
        <div class="login-card-header">
          <h2 class="login-title">欢迎回来</h2>
          <p class="login-subtitle">请登录您的系统账号进行操作</p>
        </div>

        <!-- 登录表单 -->
        <LoginForm ref="formRef" v-model="loginForm" :rules="loginRules" :loading="isLoading"
          :default-data="lastLoginAccount" @submit="handleFormSubmit" @forgot-password="handleForgotPassword">
          <!-- 记住我复选框插槽 -->
          <template #remember>
            <RememberMeCheckbox v-model="rememberMe" :history-list="accountHistory"
              :max-history="5" @select-account="handleSelectAccount" @remove-account="handleRemoveAccount"
              @clear-history="handleClearHistory" />
          </template>
        </LoginForm>
      </div>
    </div>

    <!-- 滑块验证组件 -->
    <SlideBlock ref="validateBlock" v-model:visible="showSlideBlock"
      @success="handlePassValidate" />
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useUserStore } from '@/stores/modules/userStore.js';
import { useLoading } from '@/composables/useLoading';
import { elementIconMap } from '@/utils/elementIcons';
import { fetchAndInjectBackendRoutes } from '@/router/permission';
import { setDynamicRoutesReady } from '@/domain/dynamicRoutes/dynamicRouteState.js';

// 导入子组件
import ThemeToggle from '@/components/common/ThemeToggle.vue';
import LoginForm from './components/loginForm.vue';
import RememberMeCheckbox from './components/rememberMeCheckbox.vue';
import SlideBlock from './components/slideBlock.vue';

// 导入 Composables
import { useLoginForm } from './composables/useLoginForm.js';
import { useLoginHistory } from './composables/useLoginHistory.js';
import BrandIcon from '@/components/icons/BrandIcon.vue';

// 获取图标
const { DataLine, CircleCheck: Checked } = elementIconMap;

// ============ 路由和状态管理 ============
const router = useRouter();
const userStore = useUserStore();

// ============ Composables ============
const { loginFormRef: formRef, loginForm, loginRules, validateForm } = useLoginForm();
const {
  accountHistory,
  rememberMe,
  initHistory,
  addToHistory,
  removeFromHistory,
  clearHistory,
  getLastLoginAccount
} = useLoginHistory();

// ============ 局部状态 ============
const { isLoading, start: startLoading, end: endLoading } = useLoading('login:submit');
const showSlideBlock = ref(false);
const validateBlock = ref(null);

// 最后登录的账号引用
const lastLoginAccount = getLastLoginAccount();

// ============ 生命周期 ============
onMounted(() => {
  initHistory();

  // 如果设置了记住我，自动填充最后登录账号
  if (rememberMe.value && lastLoginAccount) {
    loginForm.value.username = lastLoginAccount.username;
  }
});

// ============ 事件处理 ============

/**
 * 处理表单提交
 */
const handleFormSubmit = async () => {
  const valid = await validateForm();
  if (!valid) {
    return;
  }
  // 显示滑块验证
  showSlideBlock.value = true;
};

/**
 * 处理滑块验证通过
 */
const handlePassValidate = (isPass) => {
  if (!isPass) return;

  showSlideBlock.value = false;
  startLoading();
  handleLogin();
};

/**
 * 登录提交
 */
const handleLogin = async () => {
  try {
    // 调用登录 API
    await userStore.login(loginForm.value);

    // 登录后显式拉取后端动态路由并注入，确保菜单和权限数据以 /auth/routes 为准
    const injected = await fetchAndInjectBackendRoutes(router);
    if (!injected) {
      throw new Error('动态路由加载失败，请稍后重试');
    }
    setDynamicRoutesReady(true);

    // 如果勾选了记住我，保存账号到历史
    if (rememberMe.value) {
      addToHistory(loginForm.value.username);
    }

    ElMessage.success('登录成功');

    // 获取登录前的重定向地址，无则跳转到首页
    const redirect = router.currentRoute.value.query.redirect || '/home';
    router.replace(typeof redirect === 'string' ? redirect : '/home');
  } catch (err) {
    ElMessage.error(err.message || '登录失败，请检查用户名或密码');
    console.error('登录失败：', err);
  } finally {
    endLoading();
  }
};

/**
 * 处理忘记密码
 */
const handleForgotPassword = () => {
  ElMessage.info('请联系系统管理员重置密码');
  // 可以跳转到密码重置页面
  // router.push('/forgot-password');
};

/**
 * 处理账号选择
 */
const handleSelectAccount = (account) => {
  loginForm.value.username = account.username;
  loginForm.value.password = '';
};

/**
 * 处理删除账号
 */
const handleRemoveAccount = (username) => {
  removeFromHistory(username);
};

/**
 * 处理清空历史
 */
const handleClearHistory = () => {
  clearHistory();
};
</script>

<style scoped src="./styles/LoginPage.css"></style>
