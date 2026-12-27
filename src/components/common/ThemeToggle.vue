<template>
  <button
    type="button"
    class="theme-toggle"
    :class="{ 'with-label': withLabel }"
    :aria-label="title"
    :title="title"
    @click="toggleTheme()"
  >
    <el-icon aria-hidden="true">
      <Sunny v-if="isDarkMode" />
      <Moon v-else />
    </el-icon>
    <span v-if="withLabel">{{ isDarkMode ? "浅色" : "深色" }}</span>
  </button>
</template>

<script setup>
import { computed } from "vue";
import { Moon, Sunny } from "@element-plus/icons-vue";
import { useTheme } from "@/composables/useTheme";

defineProps({ withLabel: Boolean });

const { isDarkMode, toggleTheme } = useTheme();
const title = computed(() => (isDarkMode.value ? "切换到浅色模式" : "切换到深色模式"));
</script>

<style scoped>
.theme-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid transparent;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 14px;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    color 0.2s ease;
}

.theme-toggle:not(.with-label) {
  width: 32px;
  height: 32px;
  border-radius: 50%;
}

.with-label {
  padding: 8px 12px;
  border-radius: 8px;
  border-color: var(--border);
  background: var(--card-bg);
  color: var(--text);
}

.theme-toggle .el-icon {
  font-size: 16px;
}

.theme-toggle:hover {
  background: var(--primary-light);
  color: var(--link-primary);
}

.theme-toggle:focus-visible {
  outline: 2px solid var(--link-primary);
  outline-offset: 3px;
}

@media (max-width: 768px) {
  .with-label {
    padding: 6px 10px;
    font-size: 12px;
  }
}
</style>
