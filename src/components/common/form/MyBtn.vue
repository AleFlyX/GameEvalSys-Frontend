<template>
  <button v-bind="$attrs" :type="nativeType" class="btn" :class="[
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
  type: { // 按钮类型 primary, danger, warning, link, pro
    type: String,
    default: '',
  },
  nativeType: {
    type: String,
    default: 'button',
  },
  size: {
    type: String,
    default: 'medium',
  },
  loading: {
    type: Boolean,
    default: false,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
});

const emits = defineEmits(['click']);

const handleClick = (e) => {
  if (props.disabled || props.loading) return;
  emits('click', e);
};
</script>

<style scoped>
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 12px;
  border: 1px solid transparent;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  outline: none;
  transition:
    transform 0.2s ease,
    box-shadow 0.2s ease,
    background-color 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease;
}

.btn:focus-visible {
  outline: 2px solid var(--link-primary);
  outline-offset: 2px;
}

.btn--small {
  min-height: 34px;
  padding: 0 12px;
  font-size: 12px;
}

.btn--medium {
  min-height: 40px;
  padding: 0 18px;
  font-size: 14px;
}

.btn--large {
  min-height: 46px;
  padding: 0 24px;
  font-size: 15px;
}

.btn--default {
  background-color: var(--bg-secondary);
  color: var(--text-secondary);
  border-color: var(--border);
}

.btn--default:hover:not(:disabled) {
  background-color: var(--bg-hover);
  border-color: var(--border);
  transform: translateY(-1px);
}

.btn--primary {
  background: var(--accent-gradient);
  color: var(--on-accent);
  box-shadow: var(--btn-shadow);
}

.btn--primary:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.03);
  box-shadow: var(--btn-shadow-hover);
}

.btn--danger {
  background: var(--danger-solid);
  color: var(--on-accent);
  box-shadow: var(--shadow-sm);
}

.btn--warning {
  background: var(--warning-solid);
  color: var(--on-accent);
  box-shadow: var(--shadow-sm);
}

.btn--danger:hover:not(:disabled),
.btn--warning:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.03);
}

.btn--link {
  min-height: auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--link-primary);
  box-shadow: none;
}

.btn--link:hover:not(:disabled) {
  color: var(--link-hover);
}

.btn--pro {
  background: var(--card-bg);
  color: var(--text);
  border-color: var(--border);
  box-shadow: var(--shadow-sm);
}

.btn--pro:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: var(--shadow-md);
}

.btn:disabled,
.btn--disabled {
  opacity: 0.6;
  cursor: not-allowed;
  pointer-events: none;
  box-shadow: none;
}

.btn__content {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}

.btn--loading .btn__content {
  padding-left: 20px;
}

.btn--loading .btn__content::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-top-color: transparent;
  border-radius: 50%;
  animation: btn-spin 0.8s linear infinite;
}

@keyframes btn-spin {
  to {
    transform: translateY(-50%) rotate(360deg);
  }
}

.btn--small.btn--loading .btn__content {
  padding-left: 18px;
}

.btn--large.btn--loading .btn__content {
  padding-left: 24px;
}
</style>
