# useLoading 使用文档

## 概述

`useLoading` :

1. 是一个基于 `useLoadingStore` 的组合式函数（Composable），用于简化异步任务与加载状态管理的集成。它封装了常见的 `start` / `end` 调用模式，并提供响应式的 `isLoading` 和 `isSkeleton` 状态，让开发者能够以最小的代码量为任意异步操作添加自动加载指示。

2. 是连接业务异步操作与全局加载状态管理的最佳桥梁。它让开发者无需关心 `start`/`end` 的底层配对细节，同时提供了响应式状态以便在 UI 中精准控制加载反馈。配合 `useLoadingStore` 的延迟展示和并发计数机制，能够实现优雅、无闪烁的用户体验。

**核心能力：**

- 自动管理 `start` 与 `end` 的配对调用（通过 `requestWithLoading`）
- 提供响应式的加载状态（`isLoading`、`isSkeleton`）
- 支持手动控制加载开始/结束（`start`、`end`）
- 与 `useLoadingStore` 完全兼容，共享同一份状态

## 安装与引入

```js
import { useLoading } from "@/composables/useLoading"; // 根据实际路径修改
```

## 类型定义

```ts
interface UseLoadingReturn {
  isLoading: ComputedRef<boolean>;
  isSkeleton: ComputedRef<boolean>;
  start: (key?: string) => void;
  end: (key?: string) => void;
  requestWithLoading: <T, Args extends any[]>(
    fn: (...args: Args) => Promise<T>,
    ...args: Args
  ) => Promise<T>;
}
```

## API 参考

### `useLoading(key?)`

- **参数**:
  - `key` (可选，`string`) - 加载标识符，默认为 `'global'`。对应 `useLoadingStore` 中的 `key`。
- **返回值**: `UseLoadingReturn` 对象。

#### 返回值详情

| 名称                 | 类型                       | 描述                                                  |
| -------------------- | -------------------------- | ----------------------------------------------------- |
| `isLoading`          | `ComputedRef<boolean>`     | 响应式状态，表示当前 `key` 是否显示加载动画           |
| `isSkeleton`         | `ComputedRef<boolean>`     | 响应式状态，表示当前 `key` 是否显示骨架屏             |
| `start`              | `(key?: string) => void`   | 手动开始加载（调用 store 的 `start`）                 |
| `end`                | `(key?: string) => void`   | 手动结束加载（调用 store 的 `end`）                   |
| `requestWithLoading` | `(fn, ...args) => Promise` | 执行异步函数并自动管理加载状态，返回原 Promise 的结果 |

### `requestWithLoading(fn, ...args)`

- **参数**:
  - `fn` - 一个返回 `Promise` 的异步函数
  - `...args` - 传递给 `fn` 的参数列表
- **返回值**: `Promise` - 原异步函数的返回值
- **说明**: 该函数会在执行前调用 `start`，在 `finally` 中调用 `end`。无论异步操作成功或失败，都会正确结束加载状态。

## 使用示例

### 1. 基础用法：自动管理加载

```vue
<template>
  <div>
    <button @click="loadData" :disabled="isLoading">加载数据</button>
    <div v-if="isLoading">加载中...</div>
    <div v-else>{{ data }}</div>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { useLoading } from "@/composables/useLoading";

const { isLoading, requestWithLoading } = useLoading("dataFetch");
const data = ref(null);

async function loadData() {
  const result = await requestWithLoading(fetchData, 123);
  data.value = result;
}

async function fetchData(id) {
  const res = await api.get(`/data/${id}`);
  return res.data;
}
</script>
```

### 2. 手动控制模式（适用于复杂流程）

```vue
<script setup>
const { start, end, isLoading } = useLoading("formSubmit");

async function onSubmit() {
  start();
  try {
    await submitForm();
    await uploadFiles();
    await notifySuccess();
  } finally {
    end();
  }
}
</script>
```

### 3. 在组合式函数中复用

```js
// useUserList.js
import { ref } from "vue";
import { useLoading } from "@/composables/useLoading";

export function useUserList() {
  const users = ref([]);
  const { isLoading, requestWithLoading } = useLoading("userList");

  const fetchUsers = async () => {
    users.value = await requestWithLoading(api.getUsers);
  };

  return { users, isLoading, fetchUsers };
}
```

### 4. 同时使用加载动画和骨架屏

```vue
<template>
  <div>
    <!-- 骨架屏优先显示（耗时超过1200ms时） -->
    <Skeleton v-if="isSkeleton" />
    <!-- 普通加载动画（耗时200-1200ms之间） -->
    <Spinner v-else-if="isLoading" />
    <!-- 真实内容 -->
    <RealContent v-else :data="data" />
  </div>
</template>

<script setup>
import { useLoading } from "@/composables/useLoading";

const { isSkeleton, isLoading, requestWithLoading } = useLoading("content");

async function init() {
  await requestWithLoading(fetchContent);
}
</script>
```

### 5. 不同 key 独立使用

```vue
<script setup>
// 用户信息加载
const userLoading = useLoading("user");
// 商品列表加载
const productLoading = useLoading("product");

async function loadAll() {
  await Promise.all([
    userLoading.requestWithLoading(fetchUser),
    productLoading.requestWithLoading(fetchProducts),
  ]);
}
</script>
```

## 与 useLoadingStore 的关系

- `useLoading` 是 `useLoadingStore` 的 **便捷封装**，不引入新的状态，所有状态实际存储在 `loadingStore.map` 中。
- 通过 `useLoading('myKey')` 创建的 `isLoading` 等价于 `computed(() => loadingStore.isLoading('myKey'))`。
- 手动 `start` / `end` 直接调用 store 的同名方法。
- 因此，使用 `useLoading` 的组件和使用 `useLoadingStore` 的组件可以 **混用**，只要 `key` 相同，它们共享同一个加载状态。

## 最佳实践

1. **优先使用 `requestWithLoading`**  
   对于简单的异步请求，使用 `requestWithLoading` 可以避免遗漏 `finally` 中的 `end` 调用，防止加载状态卡死。

2. **为不同模块指定不同的 `key`**  
   页面中的不同区域（侧边栏、主内容、弹窗）应使用独立的 `key`，避免互相干扰。

3. **配合骨架屏设计**  
   利用 `isSkeleton` 状态实现更精细的加载体验（当请求耗时超过 1200ms 时自动展示骨架屏，效果由 store 内部延迟逻辑保证）。

4. **避免在同一个 key 上混用手动和自动模式**  
   如果同一个 `key` 同时被多处手动 `start`/`end` 和 `requestWithLoading` 操作，计数会叠加，确保所有调用都正确配对。

## 注意事项

- `useLoading` 必须在 `setup` 函数或 `<script setup>` 中使用，因为它内部调用了 `useLoadingStore`（Pinia store）和 `computed`。
- 同一个 `key` 的多次 `requestWithLoading` 并发调用会正确增加 store 内部的 `count`，只有当所有并发请求都完成后加载状态才会结束。
- 如果需要在异步操作中更新 `showLoadingGap` 延迟阈值，请直接修改 `useLoadingStore().showLoadingGap`。
- `start` 和 `end` 方法返回的是 store 的原始方法，可以传入不同的 `key` 参数（覆盖当前实例的 key），但通常不建议这样使用，以免造成状态混乱。

## 完整示例：列表页加载更多

```vue
<template>
  <div>
    <div v-for="item in list" :key="item.id">{{ item.name }}</div>
    <button @click="loadMore" :disabled="isLoading">
      {{ isLoading ? "加载中..." : "加载更多" }}
    </button>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { useLoading } from "@/composables/useLoading";

const list = ref([]);
const page = ref(1);
const { isLoading, requestWithLoading } = useLoading("list");

async function loadMore() {
  const newItems = await requestWithLoading(fetchPage, page.value);
  list.value.push(...newItems);
  page.value++;
}

async function fetchPage(pageNum) {
  const res = await api.getList({ page: pageNum, pageSize: 10 });
  return res.data;
}
</script>
```
