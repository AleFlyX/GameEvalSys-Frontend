<template>
  <div class="agent-container">
    <div v-if="!config.enabled" class="agent-disabled">
      <p>Page Agent 未启用（默认关闭）。</p>
      <p class="hint">
        如需在受控环境使用，请配置 <code>VITE_ENABLE_PAGE_AGENT=true</code> 与
        <code>VITE_PAGE_AGENT_BASE_URL</code> 后重新构建。
      </p>
    </div>

    <template v-else>
      <button @click="showPanel" class="btn">打开 AI 网页助手</button>

      <div v-if="errorMessage" class="agent-error">{{ errorMessage }}</div>

      <div class="agent-panel">
        <textarea v-model="command" placeholder="请输入指令，例如：帮我填写表单、点击按钮、搜索内容" rows="3"></textarea>
        <button @click="runAgent" class="run-btn" :disabled="!agent">执行 AI 指令</button>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { resolvePageAgentConfig } from '@/domain/pageAgent/config';
import { releasePageAgent } from '@/domain/pageAgent/lifecycle';

defineOptions({
  name: 'AgentTest',
});

const config = resolvePageAgentConfig();
const command = ref('');
const errorMessage = ref('');
let agent = null;
let initPromise = null;
let generation = 0;
let unmounted = false;

const isStale = (token) => unmounted || token !== generation;

// 并发调用（onMounted 自动初始化 + 用户点击）共享同一初始化 Promise；
// 卸载/取消后通过代际标记忽略迟到的初始化结果，并释放已创建实例
const createAgent = async () => {
  if (!config.enabled || agent) return agent;
  // 构建期关闭时让打包器可裁剪 page-agent 动态 chunk
  if (import.meta.env.VITE_ENABLE_PAGE_AGENT !== 'true') return null;
  if (initPromise) return initPromise;

  const token = ++generation;
  let promise;
  promise = (async () => {
    try {
      // 仅在开关开启且端点配置合法时动态加载，默认关闭不加载 page-agent
      const { PageAgent } = await import('page-agent');
      // 动态 import 期间页面可能已卸载/取消：直接放弃，不构造不显示
      if (isStale(token)) return null;
      const nextAgent = new PageAgent({
        model: config.model,
        baseURL: config.baseURL,
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
      });
      if (isStale(token)) {
        releasePageAgent(nextAgent);
        return null;
      }
      try {
        nextAgent.panel?.show?.();
      } catch (error) {
        // 面板显示失败：释放已创建实例，避免残留 DOM/监听
        releasePageAgent(nextAgent);
        throw error;
      }
      if (isStale(token)) {
        releasePageAgent(nextAgent);
        return null;
      }
      agent = nextAgent;
      return agent;
    } catch (error) {
      errorMessage.value = 'Page Agent 初始化失败，已隔离，不影响其他页面。';
      console.warn('[page-agent] 测试页初始化失败（已隔离）', error);
      return null;
    } finally {
      // 仅清理自己创建的 Promise，避免旧初始化覆盖卸载后/新一轮的初始化
      if (initPromise === promise) initPromise = null;
    }
  })();
  initPromise = promise;
  return promise;
};

const showPanel = async () => {
  errorMessage.value = '';
  if (agent) {
    try {
      agent.panel?.show?.();
    } catch (error) {
      // 面板显示失败时释放实例，避免半初始化状态残留
      const current = agent;
      agent = null;
      releasePageAgent(current);
      errorMessage.value = 'Page Agent 面板显示失败，已隔离，不影响其他页面。';
      console.warn('[page-agent] 测试页面板显示失败（已隔离）', error);
    }
    return;
  }
  await createAgent();
};

const runAgent = async () => {
  if (!command.value || !agent) return;
  try {
    await agent.execute(command.value);
  } catch (error) {
    errorMessage.value = '执行指令失败，请稍后重试。';
    console.warn('[page-agent] 执行指令失败（已隔离）', error);
  }
};

onMounted(async () => {
  if (!config.enabled) return;
  await createAgent();
});

onUnmounted(() => {
  unmounted = true;
  // 递增代际使在途初始化失效，并清空 Promise 引用
  generation += 1;
  initPromise = null;
  const current = agent;
  agent = null;
  releasePageAgent(current);
});
</script>

<style scoped>
.agent-container {
  position: fixed;
  bottom: 20px;
  right: 20px;
  z-index: 9999;
}

.agent-disabled {
  max-width: 360px;
  padding: 12px 16px;
  background: var(--surface);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
  font-size: 13px;
}

.agent-disabled .hint {
  color: var(--text-secondary);
}

.btn {
  padding: 10px 16px;
  background: var(--btn-primary);
  color: var(--on-accent);
  border: none;
  border-radius: 8px;
  cursor: pointer;
}

.agent-panel {
  width: 360px;
  background: var(--surface);
  padding: 16px;
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.agent-error {
  margin: 8px 0;
  color: var(--danger);
  font-size: 12px;
}

textarea {
  width: 100%;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.run-btn {
  width: 100%;
  padding: 8px;
  background: var(--btn-primary);
  color: var(--on-accent);
  border: none;
  border-radius: 6px;
}
</style>
