<template>
  <article class="review">
    <header>
      <el-button text :icon="ArrowLeft" :disabled="!!saving" @click="$emit('back')">返回列表</el-button>
      <h1>{{ record.userName || '提交人' }}</h1>
      <span>{{ record.projectName }}</span>
      <el-tag :type="status.type">{{ status.label }}</el-tag>
      <span class="time">第 {{ record.submitCount }} 次提交&ensp;{{ record.updatedAt }}</span>
    </header>
    <div v-if="isAiScoreVersionMismatch(aiScore, record)" class="version-changed" role="alert">
      <p>学生已重新提交，请重新审阅最新作业。</p>
      <el-button type="primary" :disabled="!!saving" @click="$emit('reload')">加载最新作业</el-button>
    </div>
    <div v-else class="workspace">
      <AiScoreReference :score="aiScore" :adjustments="form.dimensionScores" :busy="!!saving" :loading="aiLoading"
        :failed="aiFailed" :retrying="retrying" @adjust="adjust" @refresh="$emit('refresh')" @retry="$emit('retry')" />
      <aside>
        <SubmissionPreview :record="record" class="sheet" />
        <ScorePanel class="sheet" :record="record" :form="form" :max-score="maxScore" :saving="saving" :can-adopt="ready"
          @adopt="adopt" @total="form.totalScore = $event" @comment="form.comment = $event"
          @manual="form.dimensionScores = []" @save="save" />
      </aside>
    </div>
  </article>
</template>

<script setup>
import { computed, reactive } from 'vue';
import { ArrowLeft } from '@element-plus/icons-vue';
import { gradePayload, gradingStatus } from '@/domain/submissionGrading';
import { isAiScoreVersionMismatch, resolveAiScoreState } from '@/domain/submissionAiScore';
import { useMessage } from '@/composables/useMessage';
import AiScoreReference from './AiScoreReference.vue';
import ScorePanel from './ScorePanel.vue';
import SubmissionPreview from './SubmissionPreview.vue';

const props = defineProps({
  record: { type: Object, required: true },
  aiScore: { type: Object, default: null },
  draft: { type: Object, default: null },
  saving: { type: String, default: '' },
  aiFailed: Boolean, aiLoading: Boolean, retrying: Boolean,
});
const emit = defineEmits(['refresh', 'back', 'save', 'retry', 'reload']);
const message = useMessage();
const status = computed(() => gradingStatus(props.record.status));
const ready = computed(() => resolveAiScoreState(props.aiScore) === 'READY');
const maxScore = computed(() => props.record.totalScore || props.aiScore?.maxScore || 100);
const form = reactive(props.draft ? gradePayload(props.draft) : {
  totalScore: props.record.finalScore ?? undefined, dimensionScores: [], comment: props.record.reviewComment || '',
});

function adopt() {
  if (!ready.value) return;
  Object.assign(form, gradePayload(props.aiScore));
  message.success('已填入参考分和评语，尚未提交');
}

function adjust(id, value) {
  const item = form.dimensionScores.find(entry => entry.dimensionId === id);
  if (!item) return;
  item.score = value;
  form.totalScore = form.dimensionScores.every(entry => Number.isFinite(entry.score))
    ? Number(form.dimensionScores.reduce((sum, entry) => sum + entry.score, 0).toFixed(2)) : undefined;
}

function save(action) {
  emit('save', action, gradePayload(form));
}
</script>

<style scoped>
header { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin: 0 0 20px; overflow-wrap: anywhere; }
header span, .time { color: var(--text-secondary); }
h1 { font-size: 21px; margin: 0; }
.time { margin-left: auto; font-size: 13px; }
.version-changed { padding: 24px; text-align: center; }
.workspace { display: grid; grid-template-columns: minmax(0, 1fr) clamp(320px, 30%, 400px); align-items: start; gap: 18px; }
aside { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; position: sticky; top: 16px; max-height: calc(100dvh - 116px); overflow: auto; }
.sheet { background: var(--card-bg); padding: 18px; border: 1px solid var(--border); border-radius: 14px; min-width: 0; }
@container (max-width: 820px) {
  .workspace { grid-template-columns: minmax(0, 1fr); }
  aside { position: static; max-height: none; overflow: visible; }
  .time { margin: 0; }
}
</style>
