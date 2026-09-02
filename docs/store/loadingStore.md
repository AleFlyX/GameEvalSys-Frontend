# useLoadingStore 使用文档

## 概述

`useLoadingStore` 是一个基于 Pinia 的状态管理模块，用于统一管理应用中不同业务模块的加载状态。它支持为不同的功能区域（通过 `key` 区分）独立控制加载动画（Loading）和骨架屏（Skeleton），并内置了并发请求计数与延迟展示机制，能够有效避免短时间请求造成的界面闪烁。

**核心特性：**

- 支持多实例管理（通过 `key` 隔离）
- 自动统计并发请求数量（`count`）
- 延迟展示加载动画（默认 200ms 后显示 Loading，1200ms 后显示骨架屏）
- 提供响应式的 `isLoading` / `isSkeleton` 状态查询方法
- 适用于 Layout 主内容区、页面级加载或任何需要全局/局部加载提示的场景

## 安装与引入

该 Store 依赖于 `pinia` 和 `vue`，请确保项目中已正确安装并初始化 Pinia。

```js
import { useLoadingStore } from "@/stores/loadingStore"; // 根据实际路径修改
```

## 类型定义

```ts
interface LoadingItem {
  count: number; // 当前正在进行的请求数量
  startTime: number; // 首次 start 调用时的时间戳
  showLoading: boolean; // 是否显示加载动画（旋转圈/进度条等）
  showSkeleton: boolean; // 是否显示骨架屏
  timer: ReturnType<typeof setTimeout> | null;
}
```

## API 参考

### `map`

- **类型**: `Reactive<Record<string, LoadingItem>>`
- **默认值**: `{}`
- **说明**: 存储所有加载项的内部响应式对象。通常不需要直接操作，但可以用于调试或高级场景。

### `showLoadingGap`

- **类型**: `Ref<number>`
- **默认值**: `200`
- **说明**: 控制从 `start` 调用到真正显示加载动画的延迟时间（单位：毫秒）。可以修改此值以调整全局的延迟策略。

### `start(key?)`

- **参数**:
  - `key` (可选，`string`) - 加载任务的标识符，默认为 `'global'`
- **返回值**: `void`
- **说明**: 开始一个加载任务。该方法会递增对应 `key` 的计数器，并根据延迟规则设置 `showLoading` 或 `showSkeleton`。
- **行为细节**:
  - 若当前 `key` 不存在，则创建新的 `LoadingItem`。
  - 计数器 `count` 自增。
  - 当 `count` 从 0 变为 1 时，记录开始时间并启动一个定时器：
    - 若请求耗时 ≥ `showLoadingGap` 毫秒 → 设置 `showLoading = true`
    - 若请求耗时 ≥ 1200 毫秒 → 额外设置 `showSkeleton = true`

### `end(key?)`

- **参数**:
  - `key` (可选，`string`) - 加载任务的标识符，默认为 `'global'`
- **返回值**: `void`
- **说明**: 结束一个加载任务。递减对应 `key` 的计数器，当计数器归零时清除定时器并重置所有显示状态，最后从 `map` 中删除该项。

### `isLoading(key?)`

- **参数**:
  - `key` (可选，`string`) - 标识符，默认为 `'global'`
- **返回值**: `boolean`
- **说明**: 判断指定 `key` 是否正在显示加载动画。该方法是响应式的，在 Vue 组件或 computed 中使用时会自动追踪依赖。
- **实现**: 返回 `!!map[key]?.showLoading`

### `isSkeleton(key?)`

- **参数**:
  - `key` (可选，`string`) - 标识符，默认为 `'global'`
- **返回值**: `boolean`
- **说明**: 判断指定 `key` 是否正在显示骨架屏。响应式方法。
- **实现**: 返回 `!!map[key]?.showSkeleton`

## 使用示例

### 1. 基础用法：单个全局加载

```vue
<template>
  <div v-if="loadingStore.isLoading()" class="loading-spinner">加载中...</div>
  <div v-else>内容主体</div>
</template>

<script setup>
import { useLoadingStore } from "@/stores/loadingStore";

const loadingStore = useLoadingStore();

async function fetchData() {
  loadingStore.start(); // 开始加载
  try {
    await api.getData();
  } finally {
    loadingStore.end(); // 结束加载
  }
}
</script>
```

### 2. 多模块独立控制（使用不同 key）

```vue
<script setup>
const loadingStore = useLoadingStore();

async function loadUserProfile() {
  loadingStore.start("user");
  try {
    await fetchUser();
  } finally {
    loadingStore.end("user");
  }
}

async function loadProductList() {
  loadingStore.start("product");
  try {
    await fetchProducts();
  } finally {
    loadingStore.end("product");
  }
}
</script>
```

### 3. 响应式获取状态（在模板中使用）

```vue
<template>
  <!-- 显示骨架屏 -->
  <Skeleton v-if="loadingStore.isSkeleton('list')" />
  <!-- 显示普通加载动画 -->
  <Spinner v-else-if="loadingStore.isLoading('list')" />
  <!-- 真实内容 -->
  <RealContent v-else />
</template>

<script setup>
const loadingStore = useLoadingStore();
// 发起多个并发请求时，end 会被调用多次，但只有最后一次归零时才会真正清除 loading 状态
loadingStore.start("list");
loadingStore.start("list");
// 两个请求都完成后才会结束
setTimeout(() => loadingStore.end("list"), 500);
setTimeout(() => loadingStore.end("list"), 800);
</script>
```

### 4. 调整全局延迟阈值

```js
import { useLoadingStore } from "@/stores/loadingStore";

const loadingStore = useLoadingStore();
// 改为 300ms 后才显示加载动画
loadingStore.showLoadingGap = 300;
```

### 5. 在组合式函数（Composable）中使用

```js
// useAsyncData.js
import { computed } from "vue";
import { useLoadingStore } from "@/stores/loadingStore";

export function useAsyncData(key, asyncFn) {
  const loadingStore = useLoadingStore();
  const isLoading = computed(() => loadingStore.isLoading(key));

  const execute = async (...args) => {
    loadingStore.start(key);
    try {
      return await asyncFn(...args);
    } finally {
      loadingStore.end(key);
    }
  };

  return { isLoading, execute };
}
```

## 注意事项

1. **必须配对调用**  
   每个 `start()` 调用都应该有一个对应的 `end()` 调用，否则计数器无法归零，导致加载状态永远无法清除。建议使用 `try...finally` 确保 `end` 执行。

2. **延迟展示机制**  
   如果请求在 `showLoadingGap` 毫秒（默认200ms）内完成，则不会显示任何加载动画，这可以避免快速请求造成界面闪烁。若请求耗时超过1200ms，则会自动升级为骨架屏（前提是你的组件区分了这两种展示样式）。

3. **同 key 并发处理**  
   同一个 `key` 下可以同时发起多个请求，`count` 会记录数量，只有当所有请求都调用 `end` 后状态才会真正结束。这在并行请求多个接口但希望共用一个加载指示器时非常有用。

4. **响应式依赖**  
   `isLoading(key)` 和 `isSkeleton(key)` 内部访问了 `map[key].showLoading` / `showSkeleton`，因此可以直接在 `computed` 或模板中使用，Vue 会自动追踪变化。

5. **内存清理**  
   当某个 `key` 的 `count` 归零后，该 `key` 对应的 `LoadingItem` 会从 `map` 中删除，避免内存累积。

6. **定时器清理**  
   如果在定时器触发前调用了 `end`，会清除未执行的定时器，避免过期回调错误地修改状态。

7. **全局默认 key**  
   如果不传入 `key`，所有方法默认使用 `'global'` 作为标识符。对于简单应用，可以直接使用全局加载。

## 典型应用场景

- **页面级路由切换**：在路由守卫中调用 `start('page')`，页面组件加载完成后再调用 `end('page')`。
- **表单提交按钮**：防止重复提交，显示加载状态。
- **表格数据刷新**：显示骨架屏或转圈动画。
- **多个独立区块**：左侧菜单、右侧内容、顶部工具栏可分别使用不同 `key` 独立控制。
