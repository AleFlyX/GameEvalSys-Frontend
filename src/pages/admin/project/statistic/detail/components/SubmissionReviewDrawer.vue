<template>
  <el-drawer
    :model-value="visible"
    size="min(620px, 100vw)"
    title="截止后复核"
    destroy-on-close
    @update:model-value="close"
  >
    <div class="review-panel">
      <p class="review-intro">按作品组查看已提交评分的匿名核对点，供教师复核参考。</p>

      <label class="review-select">
        <span>作品组</span>
        <el-select
          :model-value="groupId"
          aria-label="作品组"
          placeholder="选择作品组"
          @update:model-value="select"
        >
          <el-option
            v-for="group in groups"
            :key="group.groupId"
            :label="group.groupName"
            :value="group.groupId"
          />
        </el-select>
      </label>

      <div v-if="basis" class="review-basis">
        <dl v-if="Number.isInteger(basis.count)">
          <div>
            <dt>已提交样本</dt>
            <dd>{{ basis.count }} 份</dd>
          </div>
          <div v-if="sampleAsOf">
            <dt>样本截至（北京时间）</dt>
            <dd>
              <time :datetime="sampleAsOf">{{ displayTime(sampleAsOf) }}</time>
            </dd>
          </div>
        </dl>
        <p v-if="basis.limitation && !currentResult" class="review-limitation">
          {{ basis.limitation }}
        </p>
      </div>

      <div v-if="pending && pending !== 'refreshing'" class="review-status" role="status">
        <span>{{ progressText[pending] }}</span>
        <el-button v-if="pending === 'generating'" @click="cancel">取消查看</el-button>
      </div>
      <p v-if="message" role="status" class="review-status">{{ message }}</p>

      <div v-if="groupId && enabled && !pending" class="review-actions">
        <el-button v-if="!basis?.eligible" @click="refreshBasis">重新查询</el-button>
        <el-button v-if="basis?.eligible && !currentResult" type="primary" @click="generate">
          复核评分
        </el-button>
      </div>

      <section v-if="currentResult" class="review-result">
        <h2>可核对点</h2>
        <ul v-if="currentResult.points.length">
          <li v-for="point in currentResult.points" :key="point.key">{{ point.text }}</li>
        </ul>
        <p v-else>暂无可核对点。</p>
        <p v-if="currentResult.limitation" class="review-limitation">
          {{ currentResult.limitation }}
        </p>
      </section>
    </div>
  </el-drawer>
</template>

<script setup>
import { computed, toRef } from "vue";
import { useSubmissionReview } from "../composables/useSubmissionReview";

const props = defineProps({
  projectId: { type: String, required: true },
  canManage: { type: Boolean, required: true },
});

const {
  groups,
  visible,
  groupId,
  basis,
  currentResult,
  pending,
  message,
  enabled,
  open,
  close,
  select,
  refreshBasis,
  generate,
  cancel,
} = useSubmissionReview(toRef(props, "projectId"), toRef(props, "canManage"));

const sampleAsOf = computed(() => currentResult.value?.asOf ?? basis.value?.asOf);

const progressText = {
  loading: "正在查询样本范围…",
  generating: "正在生成核对点…",
  checking: "正在确认样本版本…",
};

function displayTime(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? timestamp
    : date.toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" });
}

defineExpose({ enabled, open });
</script>

<style scoped>
.review-panel {
  display: grid;
  gap: 20px;
  color: var(--el-text-color-primary);
  line-height: 1.6;
}

.review-panel p {
  margin: 0;
}

.review-intro,
.review-limitation {
  color: var(--el-text-color-regular);
}

.review-select {
  display: grid;
  gap: 8px;
  font-weight: 600;
}

.review-basis {
  padding: 16px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
}

.review-basis dl {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 28px;
  margin: 0;
}

.review-basis dt {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.review-basis dd {
  margin: 3px 0 0;
  font-weight: 600;
}

.review-basis dl + p {
  margin-top: 12px;
}

.review-status {
  display: flex;
  align-items: center;
  gap: 12px;
}

.review-result {
  padding-top: 16px;
  border-top: 1px solid var(--el-border-color-light);
  overflow-wrap: anywhere;
}

.review-result h2 {
  margin: 0;
  font-size: 18px;
}

.review-result ul {
  padding-inline-start: 22px;
  margin-block: 12px;
}

.review-result li + li {
  margin-top: 8px;
}
</style>
