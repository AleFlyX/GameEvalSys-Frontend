<template>
  <section class="ai-rubric-panel">
    <button class="ai-panel-toggle" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
      AI 生成评分标准
      <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
    </button>
    <div v-if="expanded" class="ai-panel-content">
      <el-form label-position="top" :disabled="submitting" @submit.prevent>
        <el-form-item label="课程或项目简述">
          <el-input v-model="brief" type="textarea" :rows="3" :aria-invalid="briefTooLong"
            placeholder="描述课程目标、项目类型和重点考核内容" />
          <div class="brief-count" :class="{ 'draft-error': briefTooLong }">
            <span v-if="briefTooLong" role="alert">超出 {{ briefLength - briefMaxChars }} 字，请精简简述后再生成。</span>
            {{ briefLength }} / {{ briefMaxChars }}
          </div>
        </el-form-item>
        <div class="draft-options">
          <el-form-item label="草稿总分">
            <el-input-number v-model="totalScore" :min="1" :max="100" :step="1" step-strictly
              placeholder="草稿总分" />
          </el-form-item>
          <el-form-item label="生成分档说明">
            <el-switch v-model="includeRubricLevels" />
          </el-form-item>
        </div>
      </el-form>
      <div class="draft-actions">
        <el-button type="primary" :loading="busy === 'generate'" :disabled="submitting || !!busy || filling || !!pending || briefTooLong"
          @click="generate">生成草稿</el-button>
        <el-button v-if="busy" @click="stopWaiting">停止等待</el-button>
      </div>
      <p v-if="busy" class="draft-status" role="status">正在{{ busy === 'generate' ? '生成' : '调整' }}草稿…</p>
      <p v-if="notice" class="draft-status" role="status">{{ notice }}</p>
      <p v-if="failure" class="draft-error" role="alert">{{ failure }}</p>

      <div v-if="accepted" class="draft-preview">
        <template v-if="pending">
          <h5>待确认调整</h5>
          <ul v-if="changes.length" class="draft-change-list">
            <li v-for="change in changes" :key="change">{{ change }}</li>
          </ul>
          <p v-else class="draft-status">此次调整没有内容变更。</p>
          <AiRubricPreview :result="pending.result" :include-rubric-levels="pending.options.includeRubricLevels" />
          <div class="draft-actions">
            <el-button type="primary" :disabled="submitting" @click="acceptRevision">接受调整</el-button>
            <el-button @click="pending = null">放弃调整</el-button>
          </div>
          <details class="previous-preview">
            <summary>查看调整前草稿</summary>
            <AiRubricPreview :result="accepted.result" :include-rubric-levels="accepted.options.includeRubricLevels" />
          </details>
        </template>

        <template v-else>
          <h5>草稿预览</h5>
          <AiRubricPreview :result="accepted.result" :include-rubric-levels="accepted.options.includeRubricLevels" />
          <div class="draft-actions">
            <el-button type="primary" :loading="filling" :disabled="submitting || !!busy || filling" @click="fill">填入表单</el-button>
            <el-button v-if="previous" :disabled="submitting || !!busy || filling" @click="undoRevision">撤销上次调整</el-button>
          </div>
          <el-form label-position="top" :disabled="submitting || !!busy || filling" @submit.prevent>
            <el-form-item label="调整指令">
              <el-input v-model="instruction" type="textarea" :rows="2" :maxlength="300" :count-graphemes="countRubricCharacters" show-word-limit
                placeholder="例如：提高核心玩法的权重" />
            </el-form-item>
            <el-button :loading="busy === 'revise'" :disabled="submitting || !!busy || filling" @click="revise">调整草稿</el-button>
          </el-form>
        </template>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { generateRequestId } from '@/utils/requestId';
import { countRubricCharacters } from '@/utils/scoringStandard';
import {
  describeDraftChanges, getRubricDraftFailure, isValidRubricDraftResult, LEGACY_BRIEF_MAX_CHARS,
} from '@/domain/scoring/aiRubricDraft';
import AiRubricPreview from './AiRubricPreview.vue';

const props = defineProps({
  isCurrent: { type: Function, required: true },
  applyDraft: { type: Function, required: true },
  briefMaxChars: { type: Number, default: LEGACY_BRIEF_MAX_CHARS },
  submitting: { type: Boolean, default: false },
});
const emit = defineEmits(['request-draft']);

const expanded = ref(false);
const brief = ref('');
const briefLength = computed(() => countRubricCharacters(brief.value.trim()));
const briefTooLong = computed(() => briefLength.value > props.briefMaxChars);
const totalScore = ref(100);
const includeRubricLevels = ref(true);
const instruction = ref('');
const busy = ref('');
const failure = ref('');
const notice = ref('');
const filling = ref(false);
const accepted = shallowRef(null);
const pending = shallowRef(null);
const previous = shallowRef(null);
const changes = computed(() => pending.value
  ? describeDraftChanges(accepted.value.result.draft, pending.value.result.draft)
  : []);
let activeRequest;

const finishRequest = () => {
  activeRequest = undefined;
  busy.value = '';
};

const abortRequest = () => {
  const request = activeRequest;
  finishRequest();
  request?.abort();
};

onBeforeUnmount(abortRequest);

const stopWaiting = () => {
  abortRequest();
  notice.value = '已停止等待。服务端可能仍在处理此请求。';
};

function requestDraft(kind, params, options) {
  if (activeRequest || props.submitting || !props.isCurrent()) return;
  const request = new AbortController();
  activeRequest = request;
  busy.value = kind;
  failure.value = '';
  notice.value = '';
  const isCurrent = () => activeRequest === request && props.isCurrent();

  const resolve = (result) => {
    if (!isCurrent()) return;
    finishRequest();
    if (!isValidRubricDraftResult(result, options)) {
      failure.value = 'AI 输出未通过草稿校验，请修改输入后再试。';
      return;
    }
    const entry = { result, options };
    if (kind === 'generate') {
      accepted.value = entry;
      previous.value = null;
      instruction.value = '';
    } else {
      pending.value = entry;
    }
  };
  const reject = (error) => {
    if (!isCurrent()) return;
    finishRequest();
    failure.value = getRubricDraftFailure(error);
  };
  emit('request-draft', { kind, params, key: generateRequestId(), signal: request.signal, resolve, reject });
}

function generate() {
  if (activeRequest || filling.value || pending.value || props.submitting || briefTooLong.value) return;
  if (briefLength.value < 20) {
    failure.value = `请输入 20 至 ${props.briefMaxChars} 字的课程或项目简述。`;
    return;
  }
  if (!Number.isInteger(totalScore.value) || totalScore.value < 1 || totalScore.value > 100) {
    failure.value = '草稿总分须为 1 至 100 的整数。';
    return;
  }
  const options = { totalScore: totalScore.value, includeRubricLevels: includeRubricLevels.value };
  return requestDraft('generate', { brief: brief.value.trim(), ...options }, options);
}

function revise() {
  if (!accepted.value || pending.value || filling.value || activeRequest || props.submitting) return;
  const value = instruction.value.trim();
  const length = countRubricCharacters(value);
  if (length < 2 || length > 300) {
    failure.value = '请输入 2 至 300 字的调整指令。';
    return;
  }
  const { result, options } = accepted.value;
  return requestDraft('revise', { draft: result.draft, instruction: value, ...options }, options);
}

function acceptRevision() {
  if (!pending.value || !props.isCurrent() || props.submitting) return;
  previous.value = accepted.value;
  accepted.value = pending.value;
  pending.value = null;
  instruction.value = '';
}

function undoRevision() {
  if (!previous.value || activeRequest || !props.isCurrent() || props.submitting) return;
  accepted.value = previous.value;
  previous.value = null;
  notice.value = '';
  failure.value = '';
}

async function fill() {
  if (!accepted.value || pending.value || filling.value || activeRequest || props.submitting || !props.isCurrent()) return;
  const { result, options } = accepted.value;
  if (!isValidRubricDraftResult(result, options)) {
    failure.value = '草稿未通过校验，无法填入表单。';
    return;
  }

  filling.value = true;
  try {
    if (await props.applyDraft(result.draft)) {
      notice.value = '草稿已填入，可以继续编辑。';
      failure.value = '';
    }
  } finally {
    filling.value = false;
  }
}
</script>

<style scoped>
.ai-rubric-panel {
  margin-bottom: 20px;
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
}

.ai-panel-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 14px;
  color: var(--el-color-primary);
  background: transparent;
  border: 0;
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}

.ai-panel-content {
  display: grid;
  gap: 12px;
  padding: 0 14px 14px;
}

.draft-options, .draft-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.draft-actions :deep(.el-button) {
  margin-left: 0;
}

.draft-preview {
  display: grid;
  gap: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 12px;
}

.draft-preview h5, .draft-status, .draft-error {
  margin: 0;
}

.draft-status, .previous-preview {
  color: var(--el-text-color-regular);
}

.brief-count {
  width: 100%;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.6;
  text-align: right;
}

.draft-error {
  color: var(--el-color-danger);
}

.draft-change-list {
  margin: 0;
  padding-left: 20px;
}
</style>
