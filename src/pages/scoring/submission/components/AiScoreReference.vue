<template>
  <div class="ai-reference">
    <section class="sheet overview">
      <div class="line">
        <h2>AI 评分参考</h2>
        <template v-if="ready">
          <span class="total"><b>{{ scoreText(score.totalScore) }}</b> / {{ scoreText(score.maxScore) }}</span>
          <span v-if="score.aiConfidence != null" class="muted end">置信度 {{ Math.round(score.aiConfidence * 100) }}%</span>
        </template>
        <el-tag v-else :type="tag.type" effect="plain">{{ tag.label }}</el-tag>
      </div>
      <template v-if="ready">
        <p v-if="score.comment">{{ score.comment }}</p>
        <details v-if="score.aiReasoning" class="reason">
          <summary>判断说明与材料覆盖</summary>
          <p>{{ score.aiReasoning }}</p>
        </details>
      </template>
      <div v-else class="notice" role="status">
        <p>{{ notice }}</p>
        <div v-if="!loading" class="actions">
          <el-button v-if="canRetry" type="primary" :icon="RefreshRight" :loading="retrying" :disabled="busy"
            @click="$emit('retry')">重试 AI 评分</el-button>
          <el-button :disabled="retrying" @click="$emit('refresh')">刷新状态</el-button>
        </div>
      </div>
    </section>
    <section v-if="groups.length" class="sheet">
      <div class="line">
        <h2>按评分标准审阅</h2>
        <span class="muted">{{ groups.length }} 组，{{ score.dimensionScores.length }} 项</span>
        <el-button link type="primary" class="end" @click="toggleAll">{{ allOpen ? '全部收起' : '全部展开' }}</el-button>
      </div>
      <section v-for="(group, i) in groups" :key="group.key" class="group">
        <button type="button" class="group-heading" :aria-expanded="open.has(group.key)" @click="toggle(group.key)">
          <el-icon :class="{ rotated: open.has(group.key) }"><ArrowRight /></el-icon>
          <span>{{ group.name }}</span>
          <strong>{{ group.score }} / {{ group.maxScore }}</strong>
        </button>
        <div v-if="open.has(group.key)" class="body">
          <p v-if="group.description" class="muted">{{ group.description }}</p>
          <article v-for="(item, j) in group.items" :key="item.dimensionId || j">
            <div class="line">
              <span class="index">{{ i + 1 }}.{{ j + 1 }}</span>
              <h3>{{ item.dimensionName || item.name || '未命名指标' }}</h3>
              <strong class="end">{{ scoreText(item.score) }} / {{ scoreText(item.maxScore) }}</strong>
            </div>
            <p v-if="item.description" class="muted">{{ item.description }}</p>
            <details v-if="item.rubricLevels?.length">
              <summary>评分档位</summary>
              <div v-for="(level, n) in item.rubricLevels" :key="n" class="level">
                <b>{{ level.label }}（{{ level.minScore }}–{{ level.maxScore }} 分）</b>
                {{ level.description }}
              </div>
            </details>
            <p v-if="item.comment">{{ item.comment }}</p>
            <p v-if="item.aiEvidence" class="evidence"><b>依据</b>&ensp;{{ item.aiEvidence }}</p>
            <div v-if="edits.has(item.dimensionId)" class="line grading">
              <b>教师给分</b>
              <el-input-number :model-value="edits.get(item.dimensionId).score" :min="Number(item.minScore || 0)"
                :max="Number(item.maxScore)" :precision="2" :step="0.5" controls-position="right"
                :disabled="busy" :aria-label="group.name + ' ' + item.dimensionName + '给分'"
                @update:model-value="$emit('adjust', item.dimensionId, $event)" />
            </div>
          </article>
        </div>
      </section>
    </section>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ArrowRight, RefreshRight } from '@element-plus/icons-vue';
import { aiScoreErrorMessage, aiScoreStatusTag, canRetryAiScore, resolveAiScoreState } from '@/domain/submissionAiScore';
import { groupDimensions, scoreText } from '@/domain/submissionGrading';

const props = defineProps({
  score: { type: Object, default: null },
  adjustments: { type: Array, default: () => [] },
  loading: Boolean, busy: Boolean, failed: Boolean, retrying: Boolean,
});
defineEmits(['refresh', 'adjust', 'retry']);
const state = computed(() => resolveAiScoreState(props.score));
const ready = computed(() => state.value === 'READY');
const canRetry = computed(() => canRetryAiScore(props.score));
const tag = computed(() => props.loading ? { type: 'info', label: '读取中' }
  : props.failed ? { type: 'danger', label: '读取失败' } : aiScoreStatusTag(props.score));
const notice = computed(() => {
  if (props.loading) return '正在读取评分参考…';
  if (props.failed) return '未能读取 AI 评分，可刷新状态或直接人工评分。';
  if (state.value === 'FAILED') return aiScoreErrorMessage(props.score.errorCode, canRetry.value);
  if (state.value === 'QUEUED') return '正在排队，完成后将自动更新。也可以直接人工评分。';
  if (state.value === 'GENERATING') return '正在按指标评分，完成后将自动更新。也可以直接人工评分。';
  return '这份作业暂无 AI 评分记录，可直接人工评分。';
});
const edits = computed(() => new Map(props.adjustments.map(item => [item.dimensionId, item])));
const groups = computed(() => ready.value ? groupDimensions(props.score.dimensionScores) : []);
const open = ref(new Set());
watch(groups, list => { open.value = new Set(list.slice(0, 1).map(g => g.key)); }, { immediate: true });
const allOpen = computed(() => groups.value.every(group => open.value.has(group.key)));
function toggle(key) {
  if (open.value.has(key)) open.value.delete(key);
  else open.value.add(key);
}
function toggleAll() {
  open.value = new Set(allOpen.value ? [] : groups.value.map(group => group.key));
}
</script>

<style scoped>
.ai-reference, .overview, .body, article { display: grid; gap: 14px; }
.ai-reference { min-width: 0; align-content: start; }
.sheet { background: var(--card-bg); border: 1px solid var(--border); border-radius: 14px; padding: 20px; min-width: 0; }
.line, .notice, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.actions :deep(.el-button + .el-button) { margin: 0; }
.end { margin-left: auto; }
h2, h3, p { margin: 0; }
h2 { font-size: 17px; }
h3 { font-size: 15px; flex: 1; }
p, h3, .level, .group-heading span { overflow-wrap: anywhere; white-space: pre-wrap; line-height: 1.7; }
.muted, .level { color: var(--text-secondary); }
.total b { color: var(--link-primary); font-size: 28px; line-height: 1; }
summary { cursor: pointer; color: var(--link-primary); width: fit-content; }
.level, .reason p { margin-top: 8px; }
.group { margin-top: 16px; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
.group-heading { display: grid; align-items: start; grid-template-columns: auto 1fr auto; width: 100%;
  cursor: pointer; border: 0; background: var(--el-fill-color-light); padding: 15px; color: inherit;
  font: inherit; font-weight: 600; gap: 10px; text-align: left; line-height: 1.7; }
.group-heading:hover { background: var(--el-fill-color); }
.group-heading:focus-visible { outline-offset: -3px; }
.group-heading strong, .index, .grading { color: var(--link-primary); }
.el-icon { margin-top: 5px; transition: transform .2s; }
.rotated { transform: rotate(90deg); }
.body { padding: 16px; }
article { gap: 9px; }
article + article { border-top: 1px solid var(--border); padding-top: 16px; }
.index { padding: 2px 8px; background: var(--el-color-primary-light-9); border-radius: 5px; font-weight: 600; }
.evidence { padding: 10px 14px; border-left: 3px solid var(--el-color-primary-light-5); background: var(--el-fill-color-lighter); }
</style>
