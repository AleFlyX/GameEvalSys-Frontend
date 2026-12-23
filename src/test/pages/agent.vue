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

defineOptions({
  name: 'AgentTest',
});

const config = resolvePageAgentConfig();
const command = ref('');
const errorMessage = ref('');
let agent = null;
let unmounted = false;

const createAgent = async () => {
  if (!config.enabled || agent) return;
  // 构建期关闭时让打包器可裁剪 page-agent 动态 chunk
  if (import.meta.env.VITE_ENABLE_PAGE_AGENT !== 'true') return;
  try {
    // 仅在开关开启且端点配置合法时动态加载，默认关闭不加载 page-agent
    const { PageAgent } = await import('page-agent');
    if (unmounted) return;
    agent = new PageAgent({
      model: config.model,
      baseURL: config.baseURL,
      ...(config.apiKey ? { apiKey: config.apiKey } : {}),
    });
    agent.panel?.show?.();
  } catch (error) {
    agent = null;
    errorMessage.value = 'Page Agent 初始化失败，已隔离，不影响其他页面。';
    console.warn('[page-agent] 测试页初始化失败（已隔离）', error);
  }
};

const showPanel = async () => {
  errorMessage.value = '';
  if (agent) {
    agent.panel?.show?.();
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
  const current = agent;
  agent = null;
  try {
    current?.panel?.dispose?.();
  } catch (error) {
    console.warn('[page-agent] 测试页面板销毁失败（已隔离）', error);
  }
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
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
  font-size: 13px;
}

.agent-disabled .hint {
  color: #666;
}

.btn {
  padding: 10px 16px;
  background: #1677ff;
  color: white;
  border: none;
  border-radius: 8px;
  cursor: pointer;
}

.agent-panel {
  width: 360px;
  background: white;
  padding: 16px;
  border-radius: 12px;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
}

.agent-error {
  margin: 8px 0;
  color: #d03050;
  font-size: 12px;
}

textarea {
  width: 100%;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid #ddd;
  border-radius: 6px;
}

.run-btn {
  width: 100%;
  padding: 8px;
  background: #1677ff;
  color: white;
  border: none;
  border-radius: 6px;
}
</style>
