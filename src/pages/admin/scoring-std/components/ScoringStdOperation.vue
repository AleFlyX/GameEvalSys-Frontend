<template>
  <BaseFormModal v-bind="$attrs" :visible="visible" @update:visible="handleClose" width="min(880px, 100%)" height="75%">
    <template #title>
      <span>{{ addMode ? '新增打分标准' : editMode ? '编辑打分标准' : '查看打分标准' }}</span>
    </template>
    <template #form>
      <div v-if="loading" style="text-align: center; padding: 40px;">
        <el-icon class="is-loading" style="font-size: 24px;">
          <svg class="icon" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" width="24" height="24">
            <path fill="currentColor"
              d="M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896zm0 64a384 384 0 1 0 0 768 384 384 0 0 0 0-768zm0 64a320 320 0 1 1 0 640 320 320 0 0 1 0-640zm0 64a256 256 0 1 0 0 512 256 256 0 0 0 0-512zm0 64a192 192 0 1 1 0 384 192 192 0 0 1 0-384z" />
          </svg>
        </el-icon>
        <p>加载中...</p>
      </div>
      <p v-else-if="detailError" role="alert">{{ detailError }}</p>
      <ScoringStdForm v-else-if="context && visible" :key="context.id" ref="formRef" :init-data="standardData"
        :add-mode="addMode" :editable="addMode || editMode" :ai-enabled="ai.enabled" :brief-max-chars="ai.briefMaxChars"
        :submitting="isSubmitting" :is-current="context.isCurrent" @request-draft="handleDraftRequest" />
    </template>
    <template #operations>
      <MyBtn type="primary" v-if="addMode || editMode" @click="handleConfirm" class="primary-btn"
        :disabled="isSubmitting || loading || !!detailError">
        确认
      </MyBtn>
      <MyBtn type="default" @click="handleClose()">
        取消
      </MyBtn>
    </template>
  </BaseFormModal>
</template>

<script setup>
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ElMessage } from 'element-plus';

import BaseFormModal from '@/components/common/modal/BaseFormModal.vue';
import ScoringStdForm from './ScoringStdForm.vue';

import { ScoringApi } from '@/api/scoring';
import { rubricDraftCapabilities } from '@/domain/scoring/aiRubricDraft';
import { requestRubricDraft } from '../composables/rubricDraftTask';
import { useScoreStore } from '@/stores/modules/scoreStore';
import { getSessionEpoch, readSession, subscribeSession } from '@/domain/auth/session';
import { normalizeScoringId } from '@/utils/scoringStandard';

const props = defineProps({
  visible: { type: Boolean, default: false },
  addMode: {
    type: Boolean,
    default: false
  },
  editMode: {
    type: Boolean,
    default: false
  },
  standardId: {
    type: [String, Number],
    default: null
  },
});

defineOptions({
  inheritAttrs: false
});

const emits = defineEmits(['update:visible', 'refresh']);

const formRef = ref(null);
const isSubmitting = ref(false);
const scoreStore = useScoreStore();
const context = shallowRef(null);
const loading = ref(false);
const detailError = ref('');
const ai = shallowRef(rubricDraftCapabilities());
const standardData = shallowRef({});
let nextContext = 0;
let sessionVersion = 0;
let activeSession = sessionIdentity(readSession(), getSessionEpoch());

function sessionIdentity(session, epoch) {
  return {
    authenticated: !!session.token,
    sid: session.sid,
    userId: normalizeScoringId(session.userInfo?.id),
    epoch,
  };
}

const unsubscribe = subscribeSession(({ session, epoch, type }) => {
  const incoming = sessionIdentity(session, epoch);
  // The shared epoch also changes during a cross-tab access token rotation.
  const sameSessionRotation = type === 'synced' && incoming.authenticated && incoming.sid &&
    incoming.sid === activeSession.sid && incoming.userId && incoming.userId === activeSession.userId;
  const changed = incoming.authenticated !== activeSession.authenticated || incoming.sid !== activeSession.sid ||
    (activeSession.userId && incoming.userId !== activeSession.userId) ||
    (incoming.epoch !== activeSession.epoch && !sameSessionRotation);
  activeSession = incoming;
  if (changed) {
    sessionVersion += 1;
    if (context.value) handleClose();
  }
});

function invalidateContext() {
  const current = context.value;
  context.value = null;
  current?.controller.abort();
}

onBeforeUnmount(() => {
  unsubscribe();
  invalidateContext();
});

function handleClose() {
  invalidateContext();
  emits('update:visible', false);
}

async function loadStandardDetail(current) {
  try {
    const response = await ScoringApi.getScoringStandardsDetails(current.standardId);
    if (current.isCurrent()) standardData.value = response.data || {};
  } catch {
    if (current.isCurrent()) detailError.value = '加载打分标准失败，请关闭后重试。';
  } finally {
    if (current.isCurrent()) loading.value = false;
  }
}

async function loadAiCapabilities(current) {
  try {
    const response = await ScoringApi.getAiCapabilities(current.controller.signal);
    if (current.isCurrent()) ai.value = rubricDraftCapabilities(response.data);
  } catch {
    if (current.isCurrent()) ai.value = rubricDraftCapabilities();
  }
}

async function handleDraftRequest(request) {
  if (!context.value?.isCurrent() || !ai.value.enabled || !props.addMode) return;
  try {
    request.resolve(await requestRubricDraft(request, ai.value.asTask));
  } catch (error) {
    request.reject(error);
  }
}

async function handleConfirm() {
  const current = context.value;
  if (!current?.isCurrent() || isSubmitting.value || !formRef.value || (!current.addMode && !current.editMode)) return;

  isSubmitting.value = true;
  const actionName = current.addMode ? '创建' : '更新';
  try {
    formRef.value.validate();
    const formData = formRef.value.getPayload();
    if (current.addMode) {
      await ScoringApi.createScoringStandards(formData);
    } else {
      await ScoringApi.updateScoringStandards(current.standardId, formData);
    }
    if (!current.isSessionCurrent()) return;
    if (!current.addMode) scoreStore.clearScoreStdCache(current.standardId);
    emits('refresh', true);
    if (!current.isCurrent()) return;
    ElMessage.success(`打分标准${actionName}成功`);
    handleClose();
  } catch (err) {
    if (current.isCurrent()) ElMessage.error(`${actionName}失败：${err.message || err}`);
  } finally {
    if (current.isCurrent()) isSubmitting.value = false;
  }
}

watch(
  () => [props.visible, props.addMode, props.editMode, props.standardId],
  ([visible, addMode, editMode, rawId]) => {
    invalidateContext();
    isSubmitting.value = false;
    loading.value = false;
    detailError.value = '';
    ai.value = rubricDraftCapabilities();
    standardData.value = {};
    if (!visible) return;
    if (!activeSession.authenticated || getSessionEpoch() !== activeSession.epoch) {
      detailError.value = '请登录后再管理打分标准。';
      return;
    }

    const version = sessionVersion;
    const current = {
      id: ++nextContext,
      addMode,
      editMode,
      standardId: normalizeScoringId(rawId),
      controller: new AbortController(),
      isSessionCurrent: () => sessionVersion === version && getSessionEpoch() === activeSession.epoch,
      isCurrent: () => context.value === current && current.isSessionCurrent() && props.visible &&
        props.addMode === addMode && props.editMode === editMode && props.standardId === rawId,
    };
    context.value = current;

    if (addMode) {
      void loadAiCapabilities(current);
    } else if (current.standardId) {
      loading.value = true;
      void loadStandardDetail(current);
    } else {
      detailError.value = '无法识别打分标准编号。';
    }
  },
  { immediate: true },
);

</script>
