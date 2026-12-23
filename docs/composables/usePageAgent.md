# usePageAgent 使用文档

> **2026-12-23（G07 / Wave 3）更新**：当前项目已把 Page Agent 改为**默认关闭的实验功能**：仅在 `VITE_ENABLE_PAGE_AGENT=true` 且配置合法 `VITE_PAGE_AGENT_BASE_URL` 时，管理员侧边栏才显示入口；点击后动态 import `page-agent`，异常隔离，关闭时不加载依赖/不发外部请求。源码不再硬编码端点或 API Key。当前实现、开关与风险以 [docs/dev/page-agent.md](../dev/page-agent.md) 为准；下文“用于其他项目”的示例仅作通用参考。

## 概述

`usePageAgent` 是一个基于 `page-agent` SDK 的组合式函数（Composable），用于在页面中统一管理 AI 助手面板的显示与销毁。

当前项目中的接入特点：

- 在 `src/composables/usePageAgent.js` 中封装 `show` / `close` 两个方法
- 在主布局 `src/layouts/MainLayout.vue` 中统一调用
- 通过侧边栏组件 `src/layouts/components/side-bar/index.vue` 发出事件，控制面板开关

适用场景：

- 你希望在任何页面一键唤起 AI 页面助手
- 你希望把 SDK 调用逻辑集中管理，而不是散落在多个页面中

## 依赖与运行要求

### 必要依赖

```bash
npm install page-agent
```

### 项目运行要求（建议）

- Vue 3（组合式 API）
- Vite 项目（推荐）
- Node.js 版本建议与当前项目一致：`^20.19.0 || >=22.12.0`

## 当前项目的实现结构

1. Composable 封装

- 文件：`src/composables/usePageAgent.js`
- 能力：按 env 开关懒加载并创建 `PageAgent` 实例，展示面板，并在关闭时取消在途初始化、调用 `stop()`/`dispose()` 与 `panel.dispose()` 释放任务/实例/面板；默认关闭时 `show()` 返回 `false`，不加载 `page-agent`；异常只告警不阻断主应用

2. 布局层接入

- 文件：`src/layouts/MainLayout.vue`
- 能力：接收侧边栏事件，调用 `agent.show()` / `agent.close()`

3. 触发入口

- 文件：`src/layouts/components/side-bar/index.vue`
- 能力：仅管理员且 Page Agent 可用时展示“使用PageAgent”入口，点击切换开关并通过 `showAgent` 事件通知父组件

## 完整安装与配置流程（用于其他项目）

下面是一套可以直接复制到其他 Vue 3 项目的流程。

### 步骤 1：安装依赖

```bash
npm install page-agent
```

### 步骤 2：创建 composable

在你的项目中新建文件：`src/composables/usePageAgent.js`

```js
import { PageAgent } from "page-agent";

export const usePageAgent = () => {
  let agent = null;

  function show() {
    // 防止重复创建实例
    if (agent) return;

    agent = new PageAgent({
      model: "qwen3.5-plus",
      baseURL: import.meta.env.VITE_PAGE_AGENT_BASE_URL,
      apiKey: import.meta.env.VITE_PAGE_AGENT_API_KEY || "NA",
    });

    agent.panel.show();
  }

  function close() {
    // 防止未初始化时调用导致报错
    if (!agent?.panel) return;

    agent.panel.dispose();
    agent = null;
  }

  return {
    show,
    close,
  };
};
```

说明：

- 当前项目已移除硬编码地址，端点/密钥/模型全部来自 `VITE_PAGE_AGENT_*` 环境变量；默认关闭，仅受控环境显式开启
- 当前项目的 `show()` 为异步懒加载并捕获异常，并发调用共享同一次初始化，`panel.show()` 抛错会清理已创建实例；`close()` 会取消在途初始化并走 `stop()`/`dispose()`/`panel.dispose()` 清理，重复关闭安全

### 步骤 3：配置环境变量

在项目根目录新增（或修改）`.env.development`：

```env
VITE_PAGE_AGENT_BASE_URL=https://your-page-agent-endpoint
VITE_PAGE_AGENT_API_KEY=NA
```

如果你有生产环境，再补充 `.env.production`（默认保持 `VITE_ENABLE_PAGE_AGENT=false`，不要提交真实密钥）。

### 步骤 4：在布局层统一接入

以主布局为例（如 `MainLayout.vue`）：

```vue
<script setup>
import { usePageAgent } from "@/composables/usePageAgent";

const agent = usePageAgent();

const handleShowAgent = (visible) => {
  if (visible) agent.show();
  else agent.close();
};
</script>

<template>
  <SideBar @show-agent="handleShowAgent" />
</template>
```

说明：

- Vue 组件事件名支持 camelCase 与 kebab-case 对应
- 子组件 `emit('showAgent')`，父组件可监听 `@show-agent`

### 步骤 5：在侧边栏或按钮组件发出开关事件

示例（子组件）：

```vue
<script setup>
import { ref } from "vue";

const emits = defineEmits(["showAgent"]);
const showAgent = ref(false);

const handleAgentShow = () => {
  showAgent.value = !showAgent.value;
  emits("showAgent", showAgent.value);
};
</script>

<template>
  <button @click="handleAgentShow">使用 PageAgent</button>
</template>
```

### 步骤 6：验证

1. 启动项目：

```bash
npm run dev
```

2. 点击“使用 PageAgent”菜单（或按钮）
3. 预期结果：

- 首次点击：显示 Agent 面板
- 再次点击：关闭并销毁 Agent 面板
- 重复开关无报错

## 与当前项目保持一致的最小迁移方案

如果你希望按当前项目的隔离方式复制，最小步骤如下：

1. 安装 `page-agent`
2. 复制 `src/domain/pageAgent/config.js` 与 `src/composables/usePageAgent.js`（端点/开关均从 env 读取，默认关闭）
3. 在布局中引入 `usePageAgent`，卸载时调用 `close()`
4. 在侧边栏新增“使用PageAgent”菜单（仅管理员且开关开启时显示），并通过事件控制显示/关闭
5. 测试页入口同时受 `VITE_SHOW_TEST_ROUTES=true` 与 Page Agent 开关控制

## 常见问题排查

### 1) 点击后没有弹出面板

排查顺序：

1. 是否已安装 `page-agent`
2. `baseURL` 是否可访问
3. 事件链路是否打通：子组件 emit -> 父组件监听 -> `agent.show()` 调用

### 2) 关闭时报错（如 panel undefined）

原因：可能在实例未创建时调用了 `close`。

处理：

- 在 `close` 中增加空值保护：`if (!agent?.panel) return`

### 3) 多次打开后行为异常

原因：每次打开都 new 了一个实例，旧实例没有被正确释放。

处理：

- 在 `show` 里增加防重复创建判断
- 在 `close` 后执行 `agent = null`

### 4) 事件名看起来不一致

现象：子组件使用 `showAgent`，父组件监听 `show-agent`。

说明：

- 这是 Vue 对自定义事件的常见写法，属于正常映射。

## 相关源码位置（当前项目）

- `src/composables/usePageAgent.js`
- `src/layouts/MainLayout.vue`
- `src/layouts/components/side-bar/index.vue`
- `src/test/pages/agent.vue`

## 建议

- 端点与 API Key 必须放在环境变量中，且只在受控环境启用；不要提交真实密钥
- 建议把 PageAgent 的开关放在布局层统一管理，避免多个页面各自创建实例
- 测试页（如 `src/test/pages/agent.vue`）同样受开关控制，仅用于受控环境回归验证
