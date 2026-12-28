<template>
  <BaseFormModal v-bind="$attrs" :visible="visible" :show-default-close="!disableBehavior"
    min-width="min(420px, calc(100vw - 36px))" :allow-mask-close="false" @update:visible="handleClose">
    <template #title>
      创建项目
    </template>
    <template #form>
      <el-radio-group v-model="creationMode" class="creation-mode" aria-label="项目创建方式"
        :disabled="disableBehavior" @change="handleModeChange">
        <el-radio-button value="classroom">按班级创建</el-radio-button>
        <el-radio-button value="legacy">按旧评审团创建</el-radio-button>
      </el-radio-group>
      <el-tabs v-model="activeTab">
        <el-tab-pane label="班级与分组" name="classroom" :disabled="creationMode !== 'classroom'">
          <ClassroomProjectForm ref="classroomFormRef" :disabled="disableBehavior" />
        </el-tab-pane>
        <el-tab-pane label="基本信息" name="basic">
          <ProjectForm ref="formRef" :data="formData" :legacy-roster="creationMode === 'legacy'"
            :disabled="disableBehavior" />
        </el-tab-pane>
        <el-tab-pane label="作业配置" name="submission">
          <SubmissionConfigForm ref="submissionConfigRef" :data="formData" :disabled="disableBehavior" />
        </el-tab-pane>
      </el-tabs>
    </template>
    <template #operations>
      <MyBtn type="primary" :disabled="disableBehavior" @click="handleConfirm">
        {{ disableBehavior ? '正在创建' : creationMode === 'classroom' ? '发布项目' : '创建项目' }}
      </MyBtn>
      <MyBtn :disabled="disableBehavior" @click="handleClose">取消</MyBtn>
    </template>
  </BaseFormModal>
</template>

<script setup>
import MyBtn from '@/components/common/form/MyBtn.vue';
import { onBeforeUnmount, ref, watch } from 'vue';
import { useMessage } from '@/composables/useMessage';
import BaseFormModal from '@/components/common/modal/BaseFormModal.vue';
import ProjectForm from './ProjectForm.vue';
import ClassroomProjectForm from './ClassroomProjectForm.vue';
import SubmissionConfigForm from '../edit/components/SubmissionConfigForm.vue';
import { buildSubmissionConfigPayload, normalizeProjectSubmissionConfig } from '@/utils/submission';
import { projectApi } from '@/api/project';
import { createClassroomProject } from '@/api/classroom';
import { buildClassroomProjectRequest } from '@/domain/classroomProject';
import { trackSessionOwner } from '@/domain/auth/session';
import { generateRequestId } from '@/utils/requestId';

defineOptions({
  inheritAttrs: false
})

const props = defineProps({ visible: Boolean })
const emits = defineEmits(['update:visible', 'refresh'])

const message = useMessage();

const initialFormData = () => ({
  name: '',
  description: '',
  startDate: '',
  endDate: '',
  standardId: '',
  maliciousRuleType: 'AUTO',
  maliciousScoreLower: null,
  maliciousScoreUpper: null,
  groupIds: [],
  scorerIds: [],
  isEnabled: true,
  ...normalizeProjectSubmissionConfig(),
})

const formData = ref(initialFormData())
const creationMode = ref('classroom')
const activeTab = ref('classroom')
const submissionConfigRef = ref(null)
const classroomFormRef = ref(null)
const formRef = ref(null)
const disableBehavior = ref(false)
const publicationKeys = new Map();
let owner;

watch(() => props.visible, (visible) => {
  owner?.dispose();
  owner = null;
  disableBehavior.value = false;
  publicationKeys.clear();
  if (visible) {
    formData.value = initialFormData()
    creationMode.value = 'classroom'
    activeTab.value = 'classroom'
    owner = trackSessionOwner(() => emits('update:visible', false));
  }
}, { immediate: true })
onBeforeUnmount(() => owner?.dispose());

function handleModeChange(mode) {
  activeTab.value = mode === 'legacy' ? 'basic' : 'classroom';
}

function publishClassroom(project, participation, isSessionCurrent) {
  const request = buildClassroomProjectRequest(project, participation);
  const draft = JSON.stringify(request);
  if (!publicationKeys.has(draft)) publicationKeys.set(draft, generateRequestId());
  return createClassroomProject({ ...request, publicationKey: publicationKeys.get(draft) }, isSessionCurrent);
}

const handleClose = () => {
  if (!disableBehavior.value) emits('update:visible', false)
}

const handleConfirm = async () => {
  const session = owner;
  if (disableBehavior.value || !session?.isCurrent()) return
  const usesClassroom = creationMode.value === 'classroom';
  if (!formRef.value || !submissionConfigRef.value || (usesClassroom && !classroomFormRef.value)) {
    message.error('表单加载失败')
    return
  }

  disableBehavior.value = true
  try {
    const participation = usesClassroom ? classroomFormRef.value.validate() : null;
    if (usesClassroom && !participation.payload) {
      activeTab.value = 'classroom';
      message.error(participation.error || '请核对项目参与名单');
      return;
    }
    const { valid, data } = await formRef.value.validate()
    if (!session.isCurrent()) return;
    if (!valid) {
      activeTab.value = 'basic'
      message.error('请完善项目基本信息')
      return
    }
    if (participation?.payload.scoringMode === 'BOTH' && !data.allowSubmission) {
      activeTab.value = 'submission';
      message.error('同时进行学生互评和教师评分时，请启用作业提交');
      return;
    }
    const submission = await submissionConfigRef.value.validate();
    if (!session.isCurrent()) return;
    if (!submission.valid) {
      activeTab.value = 'submission'
      message.error('请完善作业提交配置')
      return
    }

    const project = { ...data, ...buildSubmissionConfigPayload(data) };
    const response = usesClassroom
      ? await publishClassroom(project, participation.payload, session.isCurrent)
      : await projectApi.createProject(project);
    if (!session.isCurrent()) return;
    message.success(response.message || '创建成功')
    emits('refresh', true)
    emits('update:visible', false)
  } catch (err) {
    if (session.isCurrent()) message.error(`创建项目失败：${err?.message || '请稍后重试'}`)
  } finally {
    if (owner === session) disableBehavior.value = false
  }
}
</script>

<style scoped>
.creation-mode { margin-bottom: 12px; }
</style>
