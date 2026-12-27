<template>
  <!-- 项目详情 -->
  <BaseDialogModal v-bind="$attrs" :title="selectedProject?.name">
    <template #header>
      <div class="dialog-title-wrap">
        <h3>项目详情</h3>
        <p>查看项目的基础信息与当前状态</p>
      </div>
    </template>
    <template #body>
      <div class="project-detail">
        <section class="detail-summary">
          <span class="summary-label">当前状态</span>
          <el-tag :type="getStatusTagType(selectedProject?.status)">
            {{ formatStatus(selectedProject?.status) }}
          </el-tag>
        </section>

        <div class="detail-item detail-item--block">
          <label>项目名称:</label>
          <span>{{ selectedProject?.name || '未命名项目' }}</span>
        </div>

        <div class="detail-item detail-item--block">
          <label>项目描述:</label>
          <span>{{ selectedProject?.description || '暂无描述' }}</span>
        </div>

        <div v-if="submissionConfig.allowSubmission" class="detail-item detail-item--block">
          <label>作业提交</label>
          <span>项目文件必交，答辩材料{{ SUBMISSION_PPT_MODE_LABELS[submissionConfig.submissionPptMode] }}</span>
        </div>

        <div class="detail-grid">
          <div class="detail-item">
            <label>开始日期:</label>
            <span>{{ selectedProject?.startDate || '未设置' }}</span>
          </div>
          <div class="detail-item">
            <label>结束日期:</label>
            <span>{{ selectedProject?.endDate || '未设置' }}</span>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <MyBtn type="default"  @click="$emit('update:visible', false)">关闭</MyBtn>
    </template>
  </BaseDialogModal>
</template>

<script setup>
import { computed } from 'vue';
import { normalizeProjectSubmissionConfig, SUBMISSION_PPT_MODE_LABELS } from '@/utils/submission';
import MyBtn from '@/components/common/form/MyBtn.vue';
import BaseDialogModal from '@/components/common/modal/BaseDialogModal.vue';

defineOptions({
  name: 'ProjectDetailModal'
});

const props = defineProps({
  selectedProject: {
    type: Object,
    default: () => ({})
  }
});

const submissionConfig = computed(() => normalizeProjectSubmissionConfig(props.selectedProject));

const statusMap = {
  not_started: 'info',
  ongoing: 'success',
  ended: 'danger'
};

const statusInfoMap = {
  not_started: '未开始',
  ongoing: '进行中',
  ended: '已结束'
};

const getStatusTagType = (status) => {
  return statusMap[status];
};

const formatStatus = (status) => {
  return statusInfoMap[status];
};
</script>

<style scoped>
.dialog-title-wrap h3 {
  margin: 0;
  font-size: 22px;
  line-height: 1.35;
  font-weight: 700;
  color: var(--text);
}

.dialog-title-wrap p {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.project-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 8px 0 0;
}

.detail-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 16px;
  background: var(--primary-light);
  border: 1px solid var(--border);
}

.summary-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.detail-item {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
}

.detail-item--block {
  width: 100%;
}

.detail-item label {
  flex: 0 0 auto;
  font-weight: 600;
  min-width: 100px;
  color: var(--text);
}

.detail-item span {
  flex: 1;
  color: var(--text-secondary);
  word-break: break-all;
}

@media (max-width: 768px) {
  .dialog-title-wrap h3 {
    font-size: 20px;
  }

  .detail-summary {
    align-items: flex-start;
    flex-direction: column;
  }

  .detail-grid {
    grid-template-columns: 1fr;
  }
}
</style>
