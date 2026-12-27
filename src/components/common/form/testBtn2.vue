<template>
  <button class="btn" :class="[
    `btn--${type || 'default'}`,
    `btn--${size}`,
    {
      'btn--loading': loading,
      'btn--disabled': disabled,
    }
  ]" :disabled="disabled || loading" @click="handleClick">
    <span class="btn__content">
      <slot></slot>
    </span>
  </button>
</template>

<script setup>
const props = defineProps({
  type: {
    type: String,
    default: '', // primary, danger, pro
  },
  size: {
    type: String,
    default: 'medium', // small, medium, large
  },
  loading: {
    type: Boolean,
    default: false,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
})

const emits = defineEmits(['click'])

const handleClick = (e) => {
  if (props.disabled || props.loading) return
  emits('click', e)
}
</script>

<style scoped>
/* ---------- 基础按钮样式 ---------- */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
  outline: none;
  white-space: nowrap;
}

/* 尺寸变体 */
.btn--small {
  padding: 4px 12px;
  font-size: 12px;
}

.btn--medium {
  padding: 8px 20px;
  font-size: 14px;
}

.btn--large {
  padding: 12px 28px;
  font-size: 16px;
}

/* 默认类型（无 type 时） */
.btn--default {
  background-color: var(--bg-secondary);
  color: var(--text-secondary);
  border-color: var(--border);
}

.btn--default:hover:not(:disabled) {
  background-color: var(--primary-light);
  border-color: var(--input-border-hover);
}

.btn--default:active:not(:disabled) {
  transform: scale(0.97);
}

/* 主要按钮 */
.btn--primary {
  background: var(--btn-primary);
  color: var(--on-accent);
}

/* 不被禁用的按钮才可以产生悬停效果  :not是伪类悬停选择器 */
.btn--primary:hover:not(:disabled) {
  filter: brightness(1.05);
}

.btn--primary:active:not(:disabled) {
  transform: scale(0.97);
}

/* 危险按钮 */
.btn--danger {
  background-color: var(--danger-solid);
  color: var(--on-accent);
}

.btn--danger:hover:not(:disabled) {
  filter: brightness(1.05);
}

.btn--danger:active:not(:disabled) {
  transform: scale(0.97);
}

/* pro 风格按钮（拟态/新拟物风格） */
.btn--pro {
  background-image: linear-gradient(154deg, var(--surface), var(--border));
  box-shadow: var(--shadow-sm);
  border: none;
  color: var(--text);
}

.btn--pro:hover:not(:disabled) {
  background-image: linear-gradient(154deg, var(--bg-secondary), var(--border));
  box-shadow: var(--shadow-md);
}

.btn--pro:active:not(:disabled) {
  transform: scale(0.97);
  box-shadow: var(--shadow-sm);
}

/* ---------- 禁用 & 加载状态 ---------- */
.btn:disabled,
.btn--disabled {
  opacity: 0.65;
  cursor: not-allowed;
  pointer-events: none;
  /* 保证完全不可点击 */
}

/* loading 状态：显示旋转图标（纯 CSS） */
.btn--loading .btn__content {
  position: relative;
  padding-left: 20px;
}

.btn--loading .btn__content::before {
  content: '';
  position: absolute;
  left: 0;

  /* top将上边框下移到父元素中间,  translateY(-50%)加载框将自身向上移动自身50%空间*/
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 14px;
  /* 四边都是实线，颜色与按钮文字颜色相同 */
  border: 2px solid currentColor;

  /* 把上边框变成透明，形成缺口 */
  border-top-color: transparent;

  border-radius: 50%;

  /* 匀速（linear），无限循环（infinite） */
  animation: btn-spin 0.8s linear infinite;
}

@keyframes btn-spin {
  to {
    /* 在这里把覆盖掉原本的translateY(-50%)的 transform定义的translateY(-50%)补回来 */
    transform: translateY(-50%) rotate(360deg);
  }
}

/* 不同尺寸下 loading 图标位置微调 */
.btn--small.btn--loading .btn__content {
  padding-left: 18px;
}

.btn--large.btn--loading .btn__content {
  padding-left: 24px;
}
</style>
