import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { initTheme, useTheme } from "@/composables/useTheme.js";

describe("应用主题", () => {
  let media, root, stop;

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.removeItem("login_theme");
    media = Object.assign(new EventTarget(), { matches: true });
    root = {
      classList: new Set(),
      setAttribute(key, value) {
        this[key] = value;
      },
    };
    root.classList.toggle = (key, enabled) =>
      enabled ? root.classList.add(key) : root.classList.delete(key);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia: () => media }));
    vi.stubGlobal("document", { documentElement: root });
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.unstubAllGlobals();
    localStorage.removeItem("login_theme");
  });

  function expectTheme(expected) {
    expect(root["data-theme"]).toBe(expected);
    expect(root.classList.has("dark")).toBe(expected === "dark");
    expect(useTheme().effectiveTheme.value).toBe(expected);
    expect(useTheme().isDarkMode.value).toBe(expected === "dark");
  }

  function changePreference(value) {
    if (value === null) localStorage.removeItem("login_theme");
    else localStorage.setItem("login_theme", value);
    window.dispatchEvent(
      Object.assign(new Event("storage"), { key: "login_theme", newValue: value }),
    );
  }

  it("在任何页面挂载前应用偏好，同步其他标签页的选择和删除", () => {
    localStorage.setItem("login_theme", "light");
    stop = initTheme();
    expectTheme("light");
    changePreference("dark");
    expectTheme("dark");
    changePreference("light");
    changePreference(null);
    expect(useTheme().currentTheme.value).toBe("auto");
    expectTheme("dark");
    expect(localStorage.getItem("login_theme")).toBeNull();
  });

  it("仅自动模式跟随系统，用户切换会持久化", () => {
    const theme = useTheme();
    stop = initTheme();
    expectTheme("dark");
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    expectTheme("light");
    theme.toggleTheme();
    expect(localStorage.getItem("login_theme")).toBe("dark");
    media.dispatchEvent(new Event("change"));
    expectTheme("dark");
    theme.toggleTheme("auto");
    expectTheme("light");
  });

  it("旧的非法偏好回落到系统，手动切换不接受非法模式", () => {
    localStorage.setItem("login_theme", "unknown");
    const theme = useTheme();
    stop = initTheme();
    expectTheme("dark");
    theme.toggleTheme("invalid");
    expect(theme.currentTheme.value).toBe("auto");
  });

  it("清空其他标签页的存储时恢复自动模式，忽略无关事件", () => {
    stop = initTheme();
    const theme = useTheme();
    theme.toggleTheme("light");
    localStorage.removeItem("login_theme");
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "another-key" }));
    expectTheme("light");
    window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
    expectTheme("dark");
  });

  it("浏览器存储不可用时仍能在当前页面切换", () => {
    vi.stubGlobal("localStorage", undefined);
    stop = initTheme();
    expectTheme("dark");
    useTheme().toggleTheme();
    expectTheme("light");
  });

  it("应用卸载后解除媒体查询和存储监听", () => {
    const dispose = initTheme();
    dispose();
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    changePreference("light");
    expectTheme("dark");
  });
});
