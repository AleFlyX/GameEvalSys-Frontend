import { defineStore } from "pinia";
import { computed, ref } from "vue";

export const THEME_STORAGE_KEY = "login_theme";
const themes = ["auto", "light", "dark"];

export const useThemeStore = defineStore("themeStore", () => {
  const currentTheme = ref("auto");
  const systemDark = ref(false);
  const effectiveTheme = computed(() => {
    if (currentTheme.value !== "auto") return currentTheme.value;
    return systemDark.value ? "dark" : "light";
  });
  const isDarkMode = computed(() => effectiveTheme.value === "dark");

  function restoreTheme() {
    let saved;
    try {
      saved = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      // 浏览器禁用本地存储时，仍可跟随系统或在当前标签手动切换。
    }
    currentTheme.value = themes.includes(saved) ? saved : "auto";
  }

  function toggleTheme(theme = isDarkMode.value ? "light" : "dark") {
    if (!themes.includes(theme)) return;
    currentTheme.value = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // 保留当前标签的选择。
    }
  }

  return { currentTheme, systemDark, effectiveTheme, isDarkMode, restoreTheme, toggleTheme };
});
