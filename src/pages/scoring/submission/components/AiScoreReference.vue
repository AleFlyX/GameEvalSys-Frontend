<template>
  <el-collapse class="ai-reference" v-model="opened">
    <el-collapse-item name="ai">
      <template #title>
        <span class="title">AI 评分参考</span>
        <el-tag size="small" :type="statusTag.type" effect="plain">{{ statusTag.label }}</el-tag>
        <el-tag
          v-if="state === 'READY' && score?.aiConfidence !== null && score?.aiConfidence !== undefined"
          class="confidence"
          size="small"
          type="success"
        >
          置信度 {{ confidenceLabel }}
        </el-tag>
      </template>

      <div v-if="state === 'EMPTY'" class="state-block">
        <el-empty description="暂无 AI 评分结果" :image-size="64" />
        <p class="hint">可以直接在下方填写分数和评语完成人工评分。</p>
      </div>

      <div v-else-if="state === 'QUEUED' || state === 'GENERATING'" class="state-block">
        <el-icon class="is-loading"><Loading /></el-icon>
        <p>{{ state === 'QUEUED' ? 'AI 评分已排队，等待生成。' : 'AI 正在阅读作业并按评分标准生成参考分…' }}</p>
        <p class="hint">生成完成后会自动显示，也可以直接使用下方人工评分。</p>
      </div>

      <div v-else-if="state === 'FAILED'" class="state-block">
        <el-alert
          :title="errorMessage"
          type="warning"
          :closable="false"
          show-icon
        />
        <p class="hint">本次未产生 AI 参考分，不影响人工评分和最终成绩提交。</p>
        <div class="state-actions">
          <el-button size="small" @click="$emit('refresh')">刷新状态</el-button>
        </div>
      </div>

      <template v-else>
        <div class="total-line">
          <span>AI 参考总分</span>
          <strong>{{ score.totalScore }} / {{ score.maxScore }}</strong>
        </div>
        <div class="dimension-list" v-if="score.dimensionScores?.length">
          <div v-for="dimension in score.dimensionScores" :key="dimension.dimensionId || dimension.dimensionName"
            class="dimension-row">
            <div class="dimension-head">
              <span>{{ dimension.dimensionName || dimension.name }}</span>
              <strong>{{ dimension.score }} / {{ dimension.maxScore }}</strong>
            </div>
            <p v-if="dimension.comment" class="dimension-comment">{{ dimension.comment }}</p>
            <p v-if="dimension.aiEvidence" class="evidence">依据：{{ dimension.aiEvidence }}</p>
          </div>
        </div>
        <div v-if="score.comment" class="comment-block">
          <span class="comment-label">AI 评语</span>
          <p class="comment">{{ score.comment }}</p>
        </div>
        <div v-if="score.aiReasoning" class="reasoning-block">
          <span class="comment-label">判断说明</span>
          <p class="comment">{{ score.aiReasoning }}</p>
        </div>
        <div class="state-actions">
          <el-button type="primary" plain size="small" @click="$emit('adopt', score)">采纳 AI 评分</el-button>
        </div>
      </template>
    </el-collapse-item>
  </el-collapse>
</template>

<script setup>
import { computed, ref } from 'vue';
import { Loading } from '@element-plus/icons-vue';

import {
  aiScoreErrorMessage,
  aiScoreStatusTag,
  resolveAiScoreState,
} from '@/domain/submissionAiScore';

const props = defineProps({
  score: { type: Object, default: null }
});

defineEmits(['adopt', 'refresh']);

// Default open so a finished reference is visible; failed/pending states still explain themselves.
const opened = ref(['ai']);

const state = computed(() => resolveAiScoreState(props.score));
const statusTag = computed(() => aiScoreStatusTag(props.score));
const confidenceLabel = computed(() => `${Math.round(Number(props.score?.aiConfidence || 0) * 100)}%`);
const errorMessage = computed(() => aiScoreErrorMessage(props.score?.errorCode));
</script>

<style scoped>
.ai-reference {
  border-radius: 8px;
  overflow: hidden;
}

.title {
  margin-right: 10px;
  font-weight: 600;
}

.confidence {
  margin-left: 8px;
}

.state-block {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 8px 0;
  color: var(--text-secondary);
  text-align: center;
}

.state-block p {
  margin: 0;
  line-height: 1.7;
}

.state-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 12px;
}

.state-block .state-actions {
  justify-content: center;
}

.hint {
  color: var(--text-secondary);
  font-size: 13px;
}

.total-line {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card-bg);
}

.dimension-list {
  display: grid;
  gap: 10px;
  margin-bottom: 12px;
}

.dimension-row {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
}

.dimension-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.dimension-comment,
.evidence {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.6;
  font-size: 13px;
}

.evidence {
  color: var(--text-secondary);
}

.comment-block,
.reasoning-block {
  margin-top: 10px;
}

.comment-label {
  display: block;
  margin-bottom: 4px;
  font-weight: 600;
}

.comment {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.7;
  white-space: pre-wrap;
}
</style>
