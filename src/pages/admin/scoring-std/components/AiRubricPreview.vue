<template>
  <div class="rubric-preview">
    <h4>{{ result.draft.name }}</h4>
    <p>
      总分 {{ result.validation.totalMaxScore }} · {{ result.validation.indicatorCount }} 项指标
      <template v-if="includeRubricLevels"> · 分档已校验</template>
    </p>
    <ul v-if="result.validation.warnings.length" class="warnings">
      <li v-for="(warning, index) in result.validation.warnings" :key="index">{{ warning }}</li>
    </ul>
    <details v-for="category in result.draft.categories" :key="category.name" open>
      <summary>{{ category.name }}</summary>
      <p v-if="category.description">{{ category.description }}</p>
      <div v-for="indicator in category.indicators" :key="indicator.name" class="preview-indicator">
        <strong>{{ indicator.name }}</strong>
        <span class="score">{{ indicator.minScore }}–{{ indicator.maxScore }} 分</span>
        <p v-if="indicator.description">{{ indicator.description }}</p>
        <ul v-if="indicator.rubricLevels.length">
          <li v-for="(level, index) in indicator.rubricLevels" :key="index">
            <strong>{{ level.label }}</strong> · {{ formatRubricInterval(indicator.rubricLevels, index) }}
            <p>{{ level.description }}</p>
          </li>
        </ul>
      </div>
    </details>
  </div>
</template>

<script setup>
import { formatRubricInterval } from '@/utils/scoringStandard';

defineProps({
  result: { type: Object, required: true },
  includeRubricLevels: { type: Boolean, required: true },
});
</script>

<style scoped>
.rubric-preview h4 {
  margin: 0;
}

.rubric-preview p {
  margin: 4px 0 8px;
  color: var(--el-text-color-regular);
  overflow-wrap: anywhere;
}

.rubric-preview details {
  padding: 8px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}

.rubric-preview summary {
  cursor: pointer;
  font-weight: 600;
}

.preview-indicator {
  margin: 6px 0 0;
  padding: 6px 10px;
  background: var(--el-fill-color-light);
  border-radius: 4px;
}

.preview-indicator ul {
  margin: 4px 0;
  padding-left: 20px;
}

.score {
  margin-left: 8px;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.warnings {
  color: var(--el-color-warning-dark-2);
}
</style>
