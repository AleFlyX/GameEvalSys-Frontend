# Button 按钮组件文档

## 概述

`Button` 是一个可配置的按钮组件，支持多种类型、尺寸、加载状态和禁用状态。内置了默认、主要、危险及拟物（pro）风格。

## 引入

```vue
<script setup>
import Button from "@/components/Button.vue";
// 或按需引入
</script>
```

## API

### Props

| 属性名     | 说明                                       | 类型      | 默认值     | 可选值                                         |
| ---------- | ------------------------------------------ | --------- | ---------- | ---------------------------------------------- |
| `type`     | 按钮样式类型                               | `String`  | `''`       | `'primary'`, `'danger'`, `'pro'`, `''`（默认） |
| `size`     | 按钮尺寸                                   | `String`  | `'medium'` | `'small'`, `'medium'`, `'large'`               |
| `loading`  | 是否加载中状态（显示旋转圈，同时禁用点击） | `Boolean` | `false`    | `true`, `false`                                |
| `disabled` | 是否禁用（不可点击，样式变灰）             | `Boolean` | `false`    | `true`, `false`                                |

### Events

| 事件名  | 说明                                                              | 回调参数              |
| ------- | ----------------------------------------------------------------- | --------------------- |
| `click` | 点击按钮时触发（当 `loading` 或 `disabled` 为 `true` 时不会触发） | `(event: MouseEvent)` |

### Slots

| 插槽名    | 说明         | 默认内容  |
| --------- | ------------ | --------- |
| `default` | 按钮内部内容 | `'empty'` |

## 样式变体

### 类型 `type`

- **默认（无 type 或 type=""）**：灰色背景，深色文字，细边框。
- **`primary`**：纯色主题背景（蓝），白色文字。
- **`danger`**：危险操作背景（红），白色文字。
- **`pro`**：新拟物风格（neumorphism），无边框，渐变背景，投影。

### 尺寸 `size`

- **`small`**：内边距 `4px 12px`，字体 `12px`。
- **`medium`**（默认）：内边距 `8px 20px`，字体 `14px`。
- **`large`**：内边距 `12px 28px`，字体 `16px`。

### 加载状态 `loading`

- 按钮变为禁用（`:disabled` 属性自动添加）。
- 在文字左侧显示旋转圆圈动画。
- 鼠标悬停无反馈，无法点击。

### 禁用状态 `disabled`

- 按钮变为禁用（`:disabled` 属性）。
- 透明度降低，光标变为 `not-allowed`。
- 无法触发 `click` 事件。

### 基本实现原理

Vue 的 :class 数组语法会：

将数组中的每个字符串直接作为 class 名加入。

将数组中的`对象的真值属性名`作为 class 名加入。

最终用空格拼接所有 class 名，应用到元素的 class 属性上。

这种写法可以灵活组合固定前缀类（如 btn--primary）和条件类（如 btn--loading）

```js
<template>
  <button
    :disabled="disabled || loading"     <!-- ① 只要有一个为 true，按钮原生禁用 -->
    @click="handleClick"
    :class="[
      `btn--${type || 'default'}`,
      `btn--${size}`,
      {
        'btn--loading': loading,         <!-- ② loading 专属样式（旋转圈） -->
        'btn--disabled': disabled,
      }
    ]"
  >
    <span class="btn__content">
      <slot>empty</slot>
    </span>
  </button>
</template>

<script setup>
const handleClick = (e) => {
  if (props.disabled || props.loading) return;  // ③ 任一为真则阻止 click 事件
  emits('click', e)
}
</script>
```

## CSS 变量自定义

你可以在全局或父组件中覆盖以下 CSS 变量来改变主题色：

| 变量名            | 默认值    | 作用             |
| ----------------- | --------- | ---------------- |
| `--primary-havy`  | `#409eff` | 主要按钮的背景色 |
| `--primary-hover` | `#66b1ff` | 主要按钮悬停色   |
| `--danger`        | `#f56c6c` | 危险按钮背景色   |
| `--danger-hover`  | `#f78989` | 危险按钮悬停色   |

示例：

```css
:root {
  --primary-havy: #2c7da0;
  --danger: #e63946;
}
```

## 使用示例

### 基础用法

```vue
<template>
  <Button>默认按钮</Button>
  <Button type="primary">主要按钮</Button>
  <Button type="danger">危险按钮</Button>
  <Button type="pro">Pro 按钮</Button>
</template>
```

### 不同尺寸

```vue
<Button size="small">小按钮</Button>
<Button size="medium">中按钮</Button>
<Button size="large">大按钮</Button>
```

### 加载与禁用

```vue
<script setup>
import { ref } from "vue";
const isLoading = ref(false);
const handleSave = async () => {
  isLoading.value = true;
  await saveData();
  isLoading.value = false;
};
</script>

<template>
  <Button :loading="isLoading" @click="handleSave">保存</Button>
  <Button disabled>不可点击</Button>
</template>
```

### 自定义插槽内容

```vue
<Button type="primary">
  <span>👍 点赞</span>
</Button>
```

## 注意事项

- `loading` 优先级高于 `disabled`（两者同时为 `true` 时表现与 `loading` 相同）。
- 按钮内部使用 `<slot>` 插槽，默认内容为字符串 `'empty'`。
- `pro` 类型的按钮尺寸遵循 `size` prop，但保留了特殊的阴影和渐变效果。
- 所有按钮均具有 `transition` 动画，点击时有轻微缩放效果（非禁用/加载状态下）。

## 兼容性

- 需要 Vue 3 支持。
- 样式基于现代浏览器，支持 CSS 变量和 `@keyframes` 动画。
