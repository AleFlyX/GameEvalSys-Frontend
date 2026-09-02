# 深色主题实现指南

## 概述

该项目采用了**多层次、多维度**的深色主题系统，涵盖全局变量、Element Plus 原生支持、组件级别适配和用户偏好持久化等方面。整套系统通过 CSS 变量、Data 属性选择器和 Vue Composables 的组合实现，确保主题切换平滑且完整。

---

## 核心原理

### 1. **CSS 变量系统** (`src/assets/main.css`)

#### 主题变量定义

在 `:root` 选择器中定义**浅色主题的全局变量**：

```css
:root {
  /* 背景色 */
  --bg-primary: #f5f7fa; /* 主背景色 */
  --bg-secondary: #...; /* 次要背景色 */

  /* 卡片 */
  --card-bg: rgba(255, 255, 255, 0.9);
  --card-shadow: 0 18px 45px rgba(30, 64, 175, 0.16);

  /* 文本 */
  --text: #0f172a; /* 主文本色 */
  --text-secondary: rgba(0, 0, 0, 0.8);
  --text-disabled: rgba(0, 0, 0, 0.48);

  /* 边框 */
  --border: #e2e8f0;

  /* 其他 */
  --primary: #2f6bff;
  --danger: #ef6b6b;
  /* ... 更多变量 */
}
```

#### 暗色主题覆盖

在 `html[data-theme="dark"]` 选择器中**覆盖所有变量为暗色值**：

```css
html[data-theme="dark"] {
  /* 背景色 - 深色系 */
  --bg-primary: #1d1d1f;
  --card-bg: #272729;

  /* 文本 - 浅色系 */
  --text: #f5f5f7;
  --text-secondary: rgba(255, 255, 255, 0.8);

  /* 其他暗色变量... */
}
```

**关键点**：

- 使用相同的变量名，不同的值
- 浅色主题为基础，暗色主题为覆盖
- 所有颜色、阴影、背景等都由变量驱动

---

### 2. **组件级别的主题适配**

#### 基础卡片组件示例

所有通用组件都通过 CSS 变量引用主题色，而不是硬编码颜色：

```vue
<!-- src/components/common/data/BaseCard.vue -->
<style scoped>
.base-card {
  /* 使用变量而非硬编码 */
  background: var(--card-bg, rgba(255, 255, 255, 0.92));
  border: 1px solid var(--border, rgba(225, 233, 244, 0.95));
  box-shadow: 0 10px 28px rgba(31, 42, 68, 0.08);
  color: var(--text, inherit);
}

/* 暗色模式专用调整 */
html[data-theme="dark"] .base-card {
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4);
}
</style>
```

#### 按钮组件示例

```vue
<!-- src/components/common/form/MyBtn.vue -->
<style scoped>
.btn--default {
  background-color: var(--bg-secondary, #f8fafc);
  color: var(--text-secondary, #54657f);
  border-color: var(--border, #dbe4f0);
}

.btn--default:hover:not(:disabled) {
  background-color: var(--bg-hover, #eef4fb);
  border-color: var(--border-hover, #c9d7e8);
}

html[data-theme="dark"] .btn--default:hover:not(:disabled) {
  background-color: var(--bg-hover, #2c2c2c);
  border-color: var(--border-hover, #4c4c4c);
}
</style>
```

**组件适配原则**：

1. 用 `var(--变量名, 默认值)` 替代硬编码颜色
2. 为某些特殊效果在暗色模式下添加 `html[data-theme="dark"]` 覆盖
3. 保留必要的 fallback 值以防变量未定义

---

### 3. **Element Plus 原生深色模式集成**

#### 启用深色主题 (`src/main.js`)

```javascript
// 导入 Element Plus 深色主题 CSS
import "element-plus/theme-chalk/dark/css-vars.css";
```

#### 通过 DOM 操作触发

在 `useTheme.js` 中：

```javascript
const applyTheme = (theme) => {
  const html = document.documentElement;

  if (theme === "dark") {
    html.classList.add("dark"); // Element Plus 识别此类
    html.setAttribute("data-theme", "dark"); // 自定义属性
  } else {
    html.classList.remove("dark");
    html.setAttribute("data-theme", "light");
  }
};
```

**工作流程**：

1. 当 `html` 元素添加 `.dark` 类时，Element Plus 自动应用其暗色主题
2. 同时设置 `data-theme` 属性供自定义 CSS 选择器使用
3. 两个机制并行：
   - `.dark` 类 → Element Plus 内部变量生效
   - `[data-theme="dark"]` → 项目自定义变量生效

---

### 4. **主题管理 Composable** (`src/composables/useTheme.js`)

#### 核心职责

```javascript
export const useTheme = () => {
  const currentTheme = ref("auto"); // 用户设置
  const effectiveTheme = ref("light"); // 实际生效
  const isDarkMode = ref(false); // 是否深色

  /**
   * 应用主题到 DOM 并更新状态
   */
  const applyTheme = (theme) => {
    // 1. 判断主题（auto 时检查系统）
    // 2. 更新状态变量
    // 3. 修改 DOM（.dark 类和 data-theme 属性）
  };

  /**
   * 切换主题并持久化
   */
  const toggleTheme = (theme) => {
    applyTheme(theme);
    localStorage.setItem("login_theme", theme); // 关键：持久化
  };

  /**
   * 初始化：恢复用户之前的选择或检测系统主题
   */
  const initTheme = () => {
    const savedTheme = localStorage.getItem("login_theme") || "auto";
    applyTheme(savedTheme);

    // 监听系统主题变化
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", handleThemeChange);
  };
};
```

#### 三种主题模式

| 模式    | 行为     | 场景                   |
| ------- | -------- | ---------------------- |
| `light` | 强制浅色 | 用户明确选择浅色       |
| `dark`  | 强制深色 | 用户明确选择深色       |
| `auto`  | 跟随系统 | 默认模式，尊重系统设置 |

---

### 5. **主题切换入口** (`src/layouts/components/head-bar/index.vue`)

#### 切换按钮

```vue
<template>
  <button class="theme-toggle-btn" @click="toggleTheme">
    <el-icon v-if="isDarkMode">
      <Sunny />
      <!-- 深色模式下显示太阳图标 -->
    </el-icon>
    <el-icon v-else>
      <Moon />
      <!-- 浅色模式下显示月亮图标 -->
    </el-icon>
  </button>
</template>

<script setup>
const { isDarkMode, toggleTheme: baseToggleTheme } = useTheme();

const toggleTheme = () => {
  const nextTheme = isDarkMode.value ? "light" : "dark";
  baseToggleTheme(nextTheme);
};
</script>
```

---

## 工作流程图

```
用户点击切换按钮
       ↓
toggleTheme('dark') 或 toggleTheme('light')
       ↓
baseToggleTheme(nextTheme)
       ↓
applyTheme(nextTheme)
       ↓
┌─────────────────────────────────────┐
│  1. 更新 isDarkMode.value           │
│  2. html.classList.add('dark')      │ → Element Plus 响应
│  3. html.setAttribute('data-theme') │ → CSS 变量覆盖
│  4. localStorage.setItem()          │ → 持久化
└─────────────────────────────────────┘
       ↓
CSS 变量作用域转换
┌─────────────────────────────────────┐
│ :root { --card-bg: white; }         │
│ html[data-theme="dark"] {           │
│   --card-bg: #272729;  ← 新值       │
│ }                                   │
└─────────────────────────────────────┘
       ↓
所有组件重新渲染，应用新的 CSS 变量值
```

---

## 完整适配流程

### 步骤 1：检查组件是否使用硬编码颜色

```vue
<!-- ❌ 不好：硬编码 -->
<style scoped>
.card {
  background: rgba(255, 255, 255, 0.9);
  color: #1f2a44;
}
</style>

<!-- ✅ 好：使用变量 -->
<style scoped>
.card {
  background: var(--card-bg, rgba(255, 255, 255, 0.9));
  color: var(--text-primary, #1f2a44);
}
</style>
```

### 步骤 2：为暗色模式添加特殊处理

某些属性（如阴影）在暗色模式下需要调整以保持视觉效果：

```vue
<style scoped>
.card {
  box-shadow: 0 10px 28px rgba(31, 42, 68, 0.08);
}

/* 暗色模式：使用深色阴影 */
html[data-theme="dark"] .card {
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4);
}
</style>
```

### 步骤 3：验证 Element Plus 组件

Element Plus 组件自动适配 `.dark` 类，但某些自定义样式可能需要手动处理：

```vue
<style scoped>
:deep(.el-button) {
  /* Element Plus 按钮已自动适配 */
}

:deep(html[data-theme="dark"] .operation .primary-btn) {
  /* 如果有自定义按钮，添加暗色覆盖 */
  box-shadow: 0 10px 24px rgba(47, 107, 255, 0.4);
}
</style>
```

---

## 适配的通用组件列表

已适配以下组件：

| 组件                | 文件路径                                              | 适配内容           |
| ------------------- | ----------------------------------------------------- | ------------------ |
| BaseCard            | `src/components/common/data/BaseCard.vue`             | 背景、边框、阴影   |
| StatCard            | `src/components/common/data/StatCard.vue`             | 文本颜色、背景     |
| ChartCard           | `src/components/common/data/ChartCard.vue`            | 背景、文本色、阴影 |
| CommonCard          | `src/components/common/data/CommonCard.vue`           | 同 ChartCard       |
| SearchInput         | `src/components/common/data/SearchInput.vue`          | 边框、背景、文本   |
| MyBtn               | `src/components/common/form/MyBtn.vue`                | 按钮变种、悬停效果 |
| BaseModal           | `src/components/common/modal/BaseModal.vue`           | 背景、边框、阴影   |
| BaseFormModal       | `src/components/common/modal/BaseFormModal.vue`       | 文本颜色           |
| BaseDialogModal     | `src/components/common/modal/BaseDialogModal.vue`     | 文本颜色           |
| SelectionModalShell | `src/components/common/modal/SelectionModalShell.vue` | 背景、文本         |
| BackButton          | `src/components/common/BackButton.vue`                | 背景、文本颜色     |

---

## 常见问题和最佳实践

### Q1：如何为自定义组件添加深色模式支持？

**A：** 遵循三步：

1. 用 `var(--变量名, 默认值)` 替代所有硬编码颜色
2. 在 `src/assets/main.css` 中为该变量定义暗色值
3. 如需特殊效果，用 `html[data-theme="dark"]` 添加覆盖 CSS

```vue
<style scoped>
.my-component {
  background: var(--card-bg);
  color: var(--text);
  border: 1px solid var(--border);
}

html[data-theme="dark"] .my-component {
  /* 特殊暗色调整 */
  box-shadow: 0 5px 15px rgba(0, 0, 0, 0.5);
}
</style>
```

### Q2：Element Plus 组件是否自动支持暗色模式？

**A：** 是的，只要满足条件：

- `html` 元素有 `.dark` 类
- 在 `main.js` 中导入了 `element-plus/theme-chalk/dark/css-vars.css`

Element Plus 会自动应用暗色 CSS 变量。

### Q3：如何测试暗色模式？

**A：** 有两种方法：

1. **通过按钮：** 点击顶部的月亮/太阳图标
2. **通过系统设置：**
   - Windows：设置 → 个性化 → 颜色 → 浅色/深色
   - macOS：系统偏好设置 → 通用 → 外观

### Q4：localStorage 中的 `login_theme` 键有什么用？

**A：** 用于持久化用户的主题选择。刷新页面或重新打开应用时，会恢复用户上次选择的主题，而非每次都重新检测系统主题。

---

## 性能考虑

1. **CSS 变量查询性能** ✅ 优秀
   - 浏览器原生支持，性能开销极小
   - 变量继承链简短，无性能问题

2. **DOM 操作性能** ✅ 良好
   - 仅修改 `<html>` 元素的两个属性
   - 不触发大规模 DOM 重排

3. **localStorage 读写** ✅ 可接受
   - 仅在初始化和切换时触发，不在重渲染时频繁调用

---

## 后续优化方向

1. **自定义主题：** 允许用户创建和保存自定义颜色方案
2. **时间调度：** 根据时间自动切换主题（如夜晚自动深色）
3. **过渡动画：** 添加主题切换时的淡入淡出效果
4. **主题编辑器：** 提供 UI 工具让用户预览和编辑主题

---

## 总结

该项目的深色主题系统通过以下核心机制实现：

| 层级       | 技术                           | 职责                    |
| ---------- | ------------------------------ | ----------------------- |
| **CSS 层** | 变量 + 选择器                  | 定义颜色并根据属性切换  |
| **DOM 层** | `.dark` 类 + `data-theme` 属性 | 触发 CSS 变量作用域转换 |
| **组件层** | Vue Composable                 | 管理状态和 DOM 操作     |
| **存储层** | localStorage                   | 持久化用户选择          |
| **系统层** | `prefers-color-scheme`         | 检测系统主题偏好        |

整套系统的优势：

- ✅ 灵活：支持全局和局部主题定制
- ✅ 高效：CSS 原生变量，零运行时性能开销
- ✅ 可维护：集中定义变量，改动一处全局生效
- ✅ 可扩展：支持新变量和新组件的轻松集成
- ✅ 用户友好：记忆用户选择，支持系统主题同步
