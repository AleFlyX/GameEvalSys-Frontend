<template>
  <section class="teacher-score">
    <header>
      <h2>教师评分</h2>
      <el-button v-if="canAdopt" type="primary" plain :disabled="busy" @click="$emit('adopt')">采纳 AI 评分</el-button>
    </header>
    <div v-if="record.status === 'scored'" class="final">已确认 {{ record.finalScore }} 分</div>
    <div v-if="hasItems" class="item-info">
      <p>已采纳 {{ form.dimensionScores.length }} 项。可在对应指标下调整给分，总分自动更新。</p>
      <el-button type="primary" link :disabled="busy" @click="$emit('manual')">改为只评总分</el-button>
    </div>
    <div class="field">
      <label for="teacher-total">总分</label>
      <div class="total-field">
        <el-input-number id="teacher-total" :model-value="form.totalScore" :min="0" :max="maxScore" :precision="2"
          :disabled="busy || hasItems" controls-position="right" @update:model-value="$emit('total', $event)" />
        <span>/ {{ maxScore }}</span>
      </div>
    </div>
    <div class="field">
      <label for="teacher-feedback">教师评语</label>
      <el-input id="teacher-feedback" :model-value="form.comment" type="textarea" :rows="5" :maxlength="1000"
        :disabled="busy" show-word-limit placeholder="填写对这份作业的反馈" @input="$emit('comment', $event)" />
    </div>
    <p class="hint" role="status">{{ disabledReason || (record.status === 'scored'
      ? '提交后将更新已确认的成绩。' : '提交后学生可以查看最终成绩。') }}</p>
    <div class="actions">
      <el-button v-if="record.status !== 'scored'" :disabled="!!disabledReason" :loading="saving === 'draft'"
        @click="$emit('save', 'draft')">暂存</el-button>
      <el-button type="primary" :disabled="!!disabledReason" :loading="saving === 'final'"
        @click="$emit('save', 'final')">{{ record.status === 'scored' ? '更新评分' : '提交评分' }}</el-button>
    </div>
  </section>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  record: { type: Object, required: true },
  form: { type: Object, required: true },
  maxScore: { type: Number, required: true },
  saving: { type: String, default: '' },
  canAdopt: Boolean,
});
defineEmits(['adopt', 'manual', 'total', 'comment', 'save']);
const hasItems = computed(() => props.form.dimensionScores.length > 0);
const busy = computed(() => !!props.saving);
const disabledReason = computed(() => {
  if (busy.value) return '正在保存，请稍候。';
  if (props.form.dimensionScores.some(item => !Number.isFinite(item.score))) return '请补齐各项教师给分。';
  const total = props.form.totalScore;
  if (!Number.isFinite(total) || total < 0 || total > props.maxScore) return '请输入 0 到 ' + props.maxScore + ' 之间的分数。';
  return '';
});
</script>

<style scoped>
.teacher-score, .field { display: grid; gap: 16px; }
.field { gap: 8px; font-weight: 500; }
header, .actions, .total-field { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.total-field { justify-content: flex-start; }
h2, p { margin: 0; }
h2 { font-size: 17px; }
.hint, .item-info { line-height: 1.65; color: var(--text-secondary); }
.item-info, .final { background: var(--el-fill-color-light); border-radius: 8px; padding: 12px; }
.final { color: var(--el-color-success); font-weight: 600; }
.actions { justify-content: flex-end; }
.actions :deep(.el-button + .el-button) { margin: 0; }
</style>
