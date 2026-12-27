import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { ElTooltip, ID_INJECTION_KEY, ZINDEX_INJECTION_KEY } from "element-plus";
import { buildTrendsChartOption } from "@/pages/admin/statistic/trendsChartOption.js";

const css = readFileSync("src/assets/main.css", "utf8");

function declarations(selector) {
  const block = css.split(selector + " {")[1]?.split("}")[0];
  expect(block, selector).toBeDefined();
  return block;
}

function palette(selector) {
  const block = declarations(selector);
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]),
  );
}

// 静态检查调色板和已知的前景/背景组合，真实布局和渐变仍需浏览器验收。
function luminance(hex) {
  expect(hex).toMatch(/^#[\da-f]{6}$/i);
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((part) => {
      const v = parseInt(part, 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe.each([":root", 'html[data-theme="dark"]'])("%s 主题", (selector) => {
  const colors = { ...palette(":root"), ...palette(selector) };

  it("正文、辅助文字、链接和状态标签的前景与背景保持对比度", () => {
    function check(fg, bg) {
      expect(contrast(colors[fg], colors[bg]), fg + " / " + bg).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ["--bg-primary", "--surface", "--bg-secondary", "--primary-light"]) {
      for (const fg of ["--text", "--text-secondary", "--link-primary"]) check(fg, bg);
    }
    for (const fg of ["--info", "--warning", "--danger", "--success"]) check(fg, fg + "-light");
    for (const bg of ["--success-solid", "--danger-solid", "--warning-solid"])
      check("--on-accent", bg);
  });

  it("加载提示和转圈在半透明加载层上均可见", () => {
    const mask = palette(".el-loading-mask");
    expect(mask["--el-mask-color"]).toBe("var(--loading-mask)");
    expect(mask["--el-color-primary"]).toBe("var(--link-primary)");
    const rgba = colors["--loading-mask"]
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16));
    const alpha = rgba[3] / 255;
    // 分别计算完全黑、完全白的底层内容对蒙层颜色的影响。
    for (const base of [0, 255]) {
      const blended = rgba.slice(0, 3).map((v) => Math.round(v * alpha + base * (1 - alpha)));
      const bg = "#" + blended.map((v) => v.toString(16).padStart(2, "0")).join("");
      expect(contrast(colors["--link-primary"], bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("图表轴线、文字、浮层和数据系列使用当前调色板的实色", () => {
    const stats = { dates: ["2026-01-01"], projectTrend: [2], scoreTrend: [1] };
    const option = buildTrendsChartOption(stats, { getPropertyValue: (name) => colors[name] });
    expect(option.xAxis.axisLabel.color).toBe(colors["--text-secondary"]);
    expect(option.yAxis[0].splitLine.lineStyle.color).toBe(colors["--border"]);
    expect(option.tooltip.backgroundColor).toBe(colors["--surface"]);
    expect(option.tooltip.textStyle.color).toBe(colors["--text"]);
    expect(option.series.map((series) => series.lineStyle.color)).toEqual([
      colors["--link-primary"],
      colors["--success"],
    ]);
  });
});

it("折叠菜单和表格浮层的暗色样式匹配 Element Plus 实际渲染的提示框和箭头", async () => {
  const sidebar = readFileSync("src/layouts/components/side-bar/index.vue", "utf8");
  const popperClass = sidebar.match(/popper-class="([^"]+)"/)[1];
  const app = createSSRApp({
    render: () =>
      h(ElTooltip, { persistent: true, popperClass, content: "项目" }, () => h("button")),
  });
  app.provide(ID_INJECTION_KEY, { prefix: 7, current: 0 });
  app.provide(ZINDEX_INJECTION_KEY, { current: 0 });
  const context = {};
  await renderToString(app, context);
  const markup = Object.values(context.teleports).join("");
  const classes = markup.match(/<div[^>]+class="([^"]+)"/)[1].split(" ");
  expect(classes).toEqual(
    expect.arrayContaining(["el-popper", "el-tooltip", "is-dark", popperClass]),
  );
  expect(markup).toContain('class="el-popper__arrow"');
  expect(sidebar).toContain(".el-popper." + popperClass + " {");
  const tip = 'html[data-theme="dark"] .el-popper.el-tooltip.is-dark';
  expect(declarations(tip)).toContain("color: var(--text)");
  expect(declarations(tip)).toContain("--el-popper-bg-color-dark: var(--bg-secondary)");
  expect(declarations(tip + " > .el-popper__arrow::before")).toContain(
    "border-color: var(--border)",
  );
});

const sources = ["pages", "components", "layouts"].flatMap((dir) => {
  const root = join("src", dir);
  return readdirSync(root, { recursive: true })
    .filter((file) => /\.(vue|css|ts|js)$/.test(file))
    .map((file) => {
      const path = join(root, file);
      const source = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      return { path, source, dir };
    });
});

it("页面和共享组件不分散维护主题选择器，业务页不写死正文和背景色", () => {
  const literal =
    /\b(?:color|background(?:-color)?)\s*:\s*(?:#[\da-f]{3,8}\b|white\b|black\b|rgba?\()/i;
  const violations = sources.filter(
    ({ source, dir }) =>
      /\[data-theme|prefers-color-scheme|html\.dark/.test(source) ||
      (dir === "pages" && literal.test(source)),
  );
  expect(violations.map(({ path }) => path)).toEqual([]);
});

it("没有回退值的 CSS 变量应有全局或组件内定义", () => {
  const globalNames = new Set(Object.keys(palette(":root")));
  const missing = [];
  for (const { path, source } of sources) {
    const localNames = new Set([...source.matchAll(/(--[\w-]+)["']?\s*:/g)].map((m) => m[1]));
    for (const [, name] of source.matchAll(/var\((--(?!el-)[\w-]+)\)/g)) {
      if (!globalNames.has(name) && !localNames.has(name)) missing.push({ path, name });
    }
  }
  expect(missing).toEqual([]);
});
