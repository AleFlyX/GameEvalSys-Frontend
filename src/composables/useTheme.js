import { storeToRefs } from "pinia";
import { watch } from "vue";
import { THEME_STORAGE_KEY, useThemeStore } from "@/stores/modules/themeStore";

// 由应用入口在路由挂载前绑定一次，切换页面不重建监听。
export function initTheme(pinia) {
  const store = useThemeStore(pinia);
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  const updateSystem = () => {
    store.systemDark = media?.matches ?? false;
  };
  const syncStorage = (event) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    if (event.storageArea && event.storageArea !== localStorage) return;
    store.restoreTheme();
  };

  updateSystem();
  store.restoreTheme();
  const stop = watch(
    () => store.effectiveTheme,
    (theme) => {
      const html = document.documentElement;
      html.setAttribute("data-theme", theme);
      html.classList.toggle("dark", theme === "dark");
    },
    { immediate: true, flush: "sync" },
  );

  if (media?.addEventListener) media.addEventListener("change", updateSystem);
  else media?.addListener?.(updateSystem);
  window.addEventListener("storage", syncStorage);
  return () => {
    stop();
    if (media?.removeEventListener) media.removeEventListener("change", updateSystem);
    else media?.removeListener?.(updateSystem);
    window.removeEventListener("storage", syncStorage);
  };
}

export const useTheme = () => {
  const store = useThemeStore();
  const { currentTheme, effectiveTheme, isDarkMode } = storeToRefs(store);
  return { currentTheme, effectiveTheme, isDarkMode, toggleTheme: store.toggleTheme };
};
