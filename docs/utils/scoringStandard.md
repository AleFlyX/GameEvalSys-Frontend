# scoringStandard utils 使用与快速上手

## 1. 作用说明

scoringStandard.js 是纯函数工具集，负责评分标准新旧结构兼容转换。

实现入口：src/utils/scoringStandard.js

它不管理状态，不依赖 Pinia，也不处理请求与缓存。

---

## 2. 提供的方法

### 2.1 getCategoriesFromStandard(standardDetail)

用途：将标准详情转换为分类结构 categories。

行为：

1. 如果后端返回 categories，直接标准化返回。
2. 如果只有旧字段 indicators，则自动包装为默认分类。

适用场景：

- 管理端表单初始化。
- 统一编辑器数据源。

---

### 2.2 getIndicatorsFromStandard(standardDetail)

用途：将标准详情转换为扁平指标列表 indicators。

行为：

1. 优先从 categories 展平指标。
2. 会补充 categoryId、categoryName（可用时）。
3. 无 categories 时回退读取旧字段 indicators。

适用场景：

- 打分表单渲染。
- 打分详情展示。
- 统计页按指标计算。

---

### 2.3 buildScoringStandardPayload(formData)

用途：将表单数据转换为统一请求体。

输出结构：

1. name
2. categories

适用场景：

- 创建打分标准提交。
- 编辑打分标准提交。

---

## 3. 快速上手

### 3.1 管理端表单初始化

将详情数据传入 getCategoriesFromStandard，再绑定到表单 categories。

参考：

- src/pages/admin/scoring-std/components/ScoringStdForm.vue

### 3.2 管理端提交前转换

提交前调用 buildScoringStandardPayload(formData)，确保请求结构统一为 categories。

参考：

- src/pages/admin/scoring-std/components/ScoringStdOperation.vue

### 3.3 打分页读取标准详情

页面渲染指标时统一调用 getIndicatorsFromStandard，避免每个页面重复写兼容逻辑。

参考：

- src/pages/normal/scoring/groups/components/ScoringForm.vue
- src/pages/normal/scoring/groups/components/ScoringDetails.vue
- src/pages/admin/project/statistic/detail/index.vue

---

## 4. 推荐分层约定

建议按以下分层使用：

1. Store 层（Pinia）

- 负责取数、缓存、持久化、请求去重。

2. Utils 层

- 负责结构转换与兼容适配。

3. 页面层

- 只消费稳定结构，不直接处理新旧字段差异。

---

## 5. 常见问题

### 5.1 为什么 scoringStandard.js 不放到 Pinia

因为它没有状态，不需要响应式，也不需要全局共享实例；纯函数更容易复用、测试和维护。

### 5.2 什么时候必须用 getIndicatorsFromStandard

只要页面要渲染指标列表，就建议统一使用，避免出现某些页面仍读旧字段导致表现不一致。

### 5.3 默认分类名称来自哪里

来自 DEFAULT_CATEGORY_NAME 常量，当前值为 默认分类。

---

## 6. 最小实践建议

1. 所有提交接口统一走 buildScoringStandardPayload。
2. 所有渲染指标列表页面统一走 getIndicatorsFromStandard。
3. 所有编辑器初始化统一走 getCategoriesFromStandard。
4. 结构兼容逻辑只保留在 utils 层，不散落到业务页面。
