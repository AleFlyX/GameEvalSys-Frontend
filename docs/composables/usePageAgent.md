# usePageAgent 使用文档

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
- 能力：创建 `PageAgent` 实例，展示面板，销毁面板

2. 布局层接入

- 文件：`src/layouts/MainLayout.vue`
- 能力：接收侧边栏事件，调用 `agent.show()` / `agent.close()`

3. 触发入口

- 文件：`src/layouts/components/side-bar/index.vue`
- 能力：点击菜单项切换开关，并通过 `showAgent` 事件通知父组件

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

- 你当前项目里 `baseURL` 是硬编码地址；迁移到其他项目建议改为环境变量
- `close` 中增加空值判断和实例清理，避免重复关闭时报错

### 步骤 3：配置环境变量

在项目根目录新增（或修改）`.env.development`：

```env
VITE_PAGE_AGENT_BASE_URL=https://your-page-agent-endpoint
VITE_PAGE_AGENT_API_KEY=NA
```

如果你有生产环境，再补充 `.env.production`。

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

如果你希望完全按当前项目复制（不做环境变量改造），最小步骤如下：

1. 安装 `page-agent`
2. 复制 `src/composables/usePageAgent.js`（保留原 `baseURL`）
3. 在布局中引入 `usePageAgent`
4. 在侧边栏新增“使用PageAgent”菜单，并通过事件控制显示/关闭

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

- 建议将 `baseURL` 与 `apiKey` 统一放入环境变量，便于多环境切换
- 建议把 PageAgent 的开关放在布局层统一管理，避免多个页面各自创建实例
- 建议保留一个测试页（如 `src/test/pages/agent.vue`）用于回归验证 SDK 能力
