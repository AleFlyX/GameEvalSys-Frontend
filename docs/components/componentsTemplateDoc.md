# Vue 通用组件文档模板（直接复制即用）

将下面内容保存为 **README.md**，和你的 `.vue` 文件放在一起即可。

````markdown
# 组件名称

> 组件一句话简介（用途、适用场景）

## 快速使用

1. 组件引入

```javascript
// 局部引入
import 组件名 from "./index.vue";

// 全局引入（main.js）
import 组件名 from "@/components/xxx";
app.component("组件名", 组件名);
```
````

2. 基础使用示例

```vue
<template><组件名 title="标题" :visible="true" @confirm="handleConfirm" /></template>

<script setup>
const handleConfirm = () => {};
</script>
```

---

## Props 参数说明

| 参数名   | 类型    | 默认值 | 是否必填 | 说明         |
| :------- | :------ | :----- | :------- | :----------- |
| title    | String  | -      | 否       | 标题文字     |
| visible  | Boolean | false  | 是       | 控制显示隐藏 |
| disabled | Boolean | false  | 否       | 是否禁用     |

---

## Events 事件

| 事件名  | 回调参数             | 说明         |
| :------ | :------------------- | :----------- |
| confirm | -                    | 确认按钮点击 |
| cancel  | -                    | 取消按钮点击 |
| change  | (value: any) => void | 值改变时触发 |

---

## Slots 插槽

| 插槽名 | 说明               | 是否支持作用域插槽 |
| :----- | :----------------- | :----------------- |
| —      | 默认插槽：内容区域 | 否                 |
| header | 自定义头部         | 否                 |
| footer | 自定义底部         | 否                 |

---

## Exposes / 公共方法（可选）

| 方法名  | 参数 | 返回值 | 说明             |
| :------ | :--- | :----- | :--------------- |
| reset() | -    | -      | 重置组件内部状态 |
| open()  | -    | -      | 打开组件         |

---

## 注意事项

- 本组件依赖 xxx 库/样式
- 请勿在循环中直接修改 props
- 适配移动端 / PC 端说明
- 已知问题与使用限制
