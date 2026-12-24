<template>
  <section class="rubric-levels">
    <div class="rubric-levels-header">
      <h5>分档</h5>
      <div v-if="editable" class="rubric-levels-actions">
        <el-button v-if="!levels.length" text type="primary" :disabled="!validRange" @click="resetLevels">
          设置分档
        </el-button>
        <template v-else>
          <el-button text :disabled="!validRange" @click="resetLevels">重设分档</el-button>
          <el-button text type="danger" @click="clearLevels">清空分档</el-button>
        </template>
      </div>
    </div>

    <p v-if="!levels.length" class="rubric-hint">未设置分档</p>
    <p v-if="rangeError" class="rubric-error" role="alert">
      {{ rangeError === '分档须覆盖指标的最小分和最大分' ? '分值范围已变化，请重设或清空分档' : rangeError }}
    </p>

    <div v-for="(level, index) in levels" :key="index" class="rubric-level">
      <div class="rubric-level-heading">
        <span>{{ editable ? `第 ${index + 1} 档` : level.label }}</span>
        <span v-if="!rangeError">{{ formatRubricInterval(levels, index) }}</span>
        <el-button v-if="editable && levels.length > 2" text type="danger" size="small" @click="removeLevel(index)">
          删除本档
        </el-button>
      </div>
      <template v-if="editable">
        <el-form-item label="分档名称">
          <el-input :model-value="level.label" maxlength="30" :count-graphemes="countRubricCharacters"
            @update:model-value="updateLevel(index, 'label', $event)" />
        </el-form-item>
        <div class="rubric-bounds">
          <el-form-item label="整数下限">
            <el-input-number :model-value="level.minScore" :min="minScore" :max="maxScore" :disabled="!validRange" step-strictly
              @update:model-value="updateLevel(index, 'minScore', $event)" />
          </el-form-item>
          <el-form-item label="整数上限">
            <el-input-number :model-value="level.maxScore" :min="minScore" :max="maxScore" :disabled="!validRange" step-strictly
              @update:model-value="updateLevel(index, 'maxScore', $event)" />
          </el-form-item>
        </div>
        <el-form-item label="分档说明">
          <el-input :model-value="level.description" type="textarea" :rows="2" maxlength="200" :count-graphemes="countRubricCharacters"
            @update:model-value="updateLevel(index, 'description', $event)" />
        </el-form-item>
      </template>
      <p v-else class="rubric-hint">{{ level.description }}</p>
    </div>

    <el-button v-if="editable && levels.length >= 2 && levels.length < 5" text type="primary"
      :disabled="!!rangeError || widestIndex === -1" @click="addLevel">添加分档</el-button>
    <p v-if="editable && levels.length" class="rubric-hint">按整数填写档位边界，最高档包含满分。</p>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount } from 'vue';
import { ElMessageBox } from 'element-plus';
import { countRubricCharacters, formatRubricInterval, getRubricRangeError, isIndicatorScoreRangeValid } from '@/utils/scoringStandard';

const props = defineProps({
  modelValue: { type: Array, default: undefined },
  minScore: { type: Number, default: undefined },
  maxScore: { type: Number, default: undefined },
  editable: { type: Boolean, default: false },
  isCurrent: { type: Function, required: true },
});
const emit = defineEmits(['update:modelValue']);
const levels = computed(() => props.modelValue ?? []);
const validRange = computed(() => isIndicatorScoreRangeValid(props));
const rangeError = computed(() => getRubricRangeError({ ...props, rubricLevels: levels.value }));
const widestIndex = computed(() => levels.value.reduce((best, level, index) => {
  const width = level.maxScore - level.minScore;
  if (width <= 0) return best;
  if (best < 0 || width > levels.value[best].maxScore - levels.value[best].minScore) return index;
  return best;
}, -1));
let mounted = true;
let asking = false;
onBeforeUnmount(() => { mounted = false; });

function applyLevels(levels) {
  if (mounted && props.isCurrent() && props.editable) emit('update:modelValue', levels);
}

async function confirmEdit(message, title) {
  if (asking) return false;
  asking = true;
  try {
    await ElMessageBox.confirm(message, title, { confirmButtonText: '确认', cancelButtonText: '取消', type: 'warning' });
    return mounted && props.isCurrent() && props.editable;
  } catch {
    return false;
  } finally {
    asking = false;
  }
}

async function resetLevels() {
  if (!validRange.value) return;
  if (levels.value.length && !await confirmEdit('重设将使用当前分值范围替换已有档位和说明。', '重设评分分档')) return;
  if (!validRange.value) return;
  const { minScore, maxScore } = props;
  const mid = Math.floor((minScore + maxScore) / 2);
  applyLevels([
    { label: '基础', minScore, maxScore: mid, description: '' },
    { label: '进阶', minScore: mid + 1, maxScore, description: '' },
  ]);
}

async function clearLevels() {
  if (await confirmEdit('清空后，该指标保存时将移除所有分档。', '清空评分分档')) applyLevels([]);
}

function updateLevel(index, field, value) {
  applyLevels(levels.value.map((level, position) => position === index ? { ...level, [field]: value } : level));
}

function addLevel() {
  if (levels.value.length >= 5 || widestIndex.value < 0 || rangeError.value) return;
  const index = widestIndex.value;
  const next = [...levels.value];
  const level = next[index];
  const mid = Math.floor((level.minScore + level.maxScore) / 2);
  next.splice(index, 1,
    { ...level, maxScore: mid },
    { label: '', minScore: mid + 1, maxScore: level.maxScore, description: '' });
  applyLevels(next);
}

function removeLevel(index) {
  if (levels.value.length <= 2) return;
  const next = [...levels.value];
  const [removed] = next.splice(index, 1);
  if (index === 0) next[0] = { ...next[0], minScore: removed.minScore };
  else next[index - 1] = { ...next[index - 1], maxScore: removed.maxScore };
  applyLevels(next);
}
</script>

<style scoped>
.rubric-levels {
  margin-top: 14px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
}

.rubric-levels-header, .rubric-level-heading, .rubric-bounds {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 12px;
}

.rubric-levels-header {
  justify-content: space-between;
}

.rubric-levels h5, .rubric-hint, .rubric-error {
  margin: 0;
}

.rubric-level-heading {
  margin-bottom: 6px;
  font-weight: 600;
}

.rubric-level {
  margin: 6px 0;
  padding: 8px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}

.rubric-level :deep(.el-form-item) {
  margin-bottom: 8px;
}

.rubric-hint {
  color: var(--el-text-color-regular);
  font-size: 13px;
  overflow-wrap: anywhere;
}

.rubric-error {
  margin: 6px 0;
  color: var(--el-color-danger);
}
</style>
