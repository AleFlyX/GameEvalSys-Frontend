<template>
  <BaseFormModal v-bind="$attrs" :visible="visible" @update:visible="$emit('update:visible', $event)" :allow-mask-close="false">
    <template #title>
      创建项目
    </template>
    <template #form>
      <el-tabs v-model="activeTab">
        <el-tab-pane label="基本信息" name="basic">
          <ProjectForm ref="formRef" :data="formData" :editMode="false" :disabled="disableBehavior" />
        </el-tab-pane>
        <el-tab-pane label="作业配置" name="submission">
          <SubmissionConfigForm ref="submissionConfigRef" :data="formData" />
        </el-tab-pane>
      </el-tabs>
    </template>
    <template #operations>
      <MyBtn type="primary" @click="handleConfirm()" :disabled="disableBehavior">创建</MyBtn>
      <MyBtn @click="handleClose()">取消</MyBtn>
    </template>
  </BaseFormModal>
</template>

<script setup>
import MyBtn from '@/components/common/form/MyBtn.vue';
import { ref, watch } from 'vue';
import { useMessage } from '@/composables/useMessage';
import BaseFormModal from '@/components/common/modal/BaseFormModal.vue';
import ProjectForm from './ProjectForm.vue';
import SubmissionConfigForm from '../edit/components/SubmissionConfigForm.vue';
import { buildSubmissionConfigPayload, normalizeProjectSubmissionConfig } from '@/utils/submission';
import { projectApi } from '@/api/project';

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
const activeTab = ref('basic')
const submissionConfigRef = ref(null)
watch(() => props.visible, (visible) => {
  if (visible) {
    formData.value = initialFormData()
    activeTab.value = 'basic'
  }
})

const formRef = ref(null)
const disableBehavior = ref(false)

const handleClose = () => {
  emits('update:visible', false)
}

const handleConfirm = async () => {
  if (disableBehavior.value) return
  if (!formRef.value || !submissionConfigRef.value) {
    message.error('表单加载失败')
    return
  }

  disableBehavior.value = true
  try {
    const { valid, data } = await formRef.value.validate()
    if (!valid) {
      activeTab.value = 'basic'
      message.error('请完善项目基本信息')
      return
    }
    if (!(await submissionConfigRef.value.validate()).valid) {
      activeTab.value = 'submission'
      message.error('请完善作业提交配置')
      return
    }

    const response = await projectApi.createProject({ ...data, ...buildSubmissionConfigPayload(data) })
    message.success(response.message)
    emits('refresh', true)
    handleClose()
  } catch (err) {
    message.error(`创建项目失败: ${err?.message}`)
  } finally {
    disableBehavior.value = false
  }
}
</script>
