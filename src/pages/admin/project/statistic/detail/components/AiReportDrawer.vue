<template>
  <el-drawer
    :model-value="visible"
    size="min(980px, 100vw)"
    title="AI 统计报告"
    class="ai-report-drawer"
    destroy-on-close
    @update:model-value="close"
  >
    <div class="report-toolbar">
      <p>报告保存生成时的统计快照，可从历史查看进度和结果。</p>
      <div class="report-submit">
        <el-button
          v-if="canReplayCreate && !submitting"
          type="primary"
          :disabled="listLoading"
          @click="replayCreate"
        >
          重试上次提交
        </el-button>
        <el-button
          :type="canReplayCreate && !submitting ? 'default' : 'primary'"
          :loading="submitting"
          :disabled="listLoading"
          @click="create"
        >
          {{ canReplayCreate && !submitting ? "生成新报告" : "生成报告" }}
        </el-button>
      </div>
      <p v-if="canReplayCreate && !submitting" class="report-submit-notice" role="status">
        上次提交尚未确认。请先查看历史，或重试上次提交以沿用原请求。生成新报告将另行提交。
      </p>
    </div>
    <p v-if="actionError" class="report-error" role="alert">{{ actionError }}</p>
    <div class="report-layout">
      <nav class="report-history" aria-label="报告历史" :aria-busy="listLoading">
        <h2>报告历史</h2>
        <p v-if="listError" class="report-error" role="alert">{{ listError }}</p>
        <el-button v-if="listError" @click="loadPage(page, !selectedId)">刷新历史</el-button>
        <p v-else-if="listLoading && !items.length" role="status">正在加载报告历史…</p>
        <p v-else-if="!items.length">暂无报告。</p>
        <ul v-if="items.length" class="history-list">
          <li v-for="item in items" :key="item.reportId">
            <button
              type="button"
              class="history-item"
              :aria-current="item.reportId === selectedId ? 'true' : undefined"
              @click="select(item)"
            >
              <time :datetime="item.createdAt">{{ displayTime(item.createdAt) }}</time>
              <el-tag :type="statuses[item.status]?.type ?? 'info'" size="small">
                {{ statuses[item.status]?.label ?? "状态未知" }}
              </el-tag>
            </button>
          </li>
        </ul>
        <div v-if="total > pageSize" class="report-pagination" aria-label="报告历史分页">
          <el-button size="small" :disabled="page === 1 || listLoading" @click="loadPage(page - 1)">
            上一页
          </el-button>
          <span aria-live="polite">{{ page }} / {{ Math.ceil(total / pageSize) }}</span>
          <el-button
            size="small"
            :disabled="page * pageSize >= total || listLoading"
            @click="loadPage(page + 1)"
          >
            下一页
          </el-button>
        </div>
      </nav>

      <section class="report-detail" aria-label="报告详情" :aria-busy="detailLoading">
        <header class="report-detail-heading">
          <h2>报告详情</h2>
          <el-tag v-if="report" :type="statuses[report.status]?.type ?? 'info'" role="status">
            {{ statuses[report.status]?.label ?? "状态未知" }}
          </el-tag>
        </header>
        <p v-if="detailLoading" role="status">正在加载报告详情…</p>
        <p v-if="!selectedId && !listLoading">从历史选择一份报告，或生成新报告。</p>

        <div v-if="report" class="report-snapshot">
          <span>统计截至时间</span>
          <time v-if="report.asOf" :datetime="report.asOf">{{ displayTime(report.asOf) }}</time>
          <span v-else>尚未冻结</span>
        </div>

        <template v-if="detailError || pollPaused">
          <p :role="detailError ? 'alert' : 'status'" :class="{ 'report-error': detailError }">
            {{ detailError || "等待时间已到。可刷新详情继续查看进度。" }}
          </p>
          <el-button @click="refreshDetail">刷新详情</el-button>
        </template>
        <p v-else-if="report?.status === 'GENERATING'">
          报告正在生成。关闭后可从报告历史继续查看进度。
        </p>

        <template v-if="report?.status === 'FAILED'">
          <p class="report-error" role="alert">
            {{ reportErrorText(report.errorCode, "报告生成失败。") }}
          </p>
          <el-button
            v-if="report.retryable"
            :loading="submitting"
            :disabled="listLoading"
            @click="retry"
          >
            {{ canReplayRetry && !submitting ? "重试上次提交" : "重试生成" }}
          </el-button>
        </template>

        <template v-if="report?.status === 'READY'">
          <div class="report-export">
            <el-button
              :loading="exporting === 'docx'"
              :disabled="Boolean(exporting)"
              @click="download('docx')"
            >
              下载 DOCX
            </el-button>
            <el-button
              :loading="exporting === 'pdf'"
              :disabled="Boolean(exporting)"
              @click="download('pdf')"
            >
              下载 PDF
            </el-button>
          </div>
          <section v-for="section in sections" :key="section.key" class="report-section">
            <h3>{{ section.label }}</h3>
            <ul v-if="report.content?.[section.key]?.length">
              <li v-for="(line, index) in report.content[section.key]" :key="index">{{ line }}</li>
            </ul>
            <p v-else>无</p>
          </section>
        </template>
      </section>
    </div>
  </el-drawer>
</template>

<script setup>
import { toRefs } from "vue";
import { reportErrorText, useAiReport } from "../composables/useAiReport";

const props = defineProps({
  projectId: { type: String, required: true },
  isAdmin: { type: Boolean, required: true },
});
const { projectId, isAdmin } = toRefs(props);
const {
  enabled,
  visible,
  items,
  page,
  pageSize,
  total,
  report,
  selectedId,
  listLoading,
  detailLoading,
  submitting,
  exporting,
  listError,
  detailError,
  actionError,
  pollPaused,
  canReplayCreate,
  canReplayRetry,
  open,
  close,
  select,
  loadPage,
  refreshDetail,
  download,
  create,
  replayCreate,
  retry,
} = useAiReport(projectId, isAdmin);
defineExpose({ enabled, open });

const statuses = {
  GENERATING: { label: "生成中", type: "warning" },
  READY: { label: "已完成", type: "success" },
  FAILED: { label: "生成失败", type: "danger" },
};

const sections = [
  { key: "executiveSummary", label: "报告摘要" },
  { key: "overallAnalysis", label: "整体分析" },
  { key: "teachingSuggestions", label: "教学建议" },
  { key: "facts", label: "样本与统计事实" },
  { key: "clues", label: "复核线索" },
  { key: "limitations", label: "统计限制" },
];

const displayTime = (value) => value.replace("T", " ");
</script>

<style scoped>
.report-toolbar,
.report-submit,
.report-detail-heading,
.report-snapshot,
.report-export,
.report-pagination {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.report-toolbar {
  justify-content: space-between;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--el-border-color);
}

.report-submit-notice {
  flex-basis: 100%;
}

.report-toolbar p,
.report-detail p,
.report-history p {
  margin: 0;
  line-height: 1.6;
  color: var(--el-text-color-regular);
}

.report-toolbar .el-button,
.report-export .el-button,
.report-pagination .el-button {
  margin: 0;
}

.report-layout {
  display: grid;
  grid-template-columns: minmax(210px, 1fr) minmax(0, 2.2fr);
  align-items: start;
  gap: 24px;
  margin-top: 20px;
}

.report-history,
.report-detail {
  display: grid;
  gap: 14px;
  min-width: 0;
}

.report-history {
  border: 1px solid var(--el-border-color);
  border-radius: 10px;
  padding: 14px;
  background: var(--el-fill-color-lighter);
}

.report-layout h2,
.report-section h3 {
  margin: 0;
  color: var(--el-text-color-primary);
}

.report-layout h2 {
  font-size: 1rem;
}

.history-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 6px;
}

.history-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 44px;
  text-align: left;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  cursor: pointer;
  border: 1px solid var(--el-border-color-light);
  border-radius: 7px;
  padding: 7px 9px;
  font: inherit;
  font-variant-numeric: tabular-nums;
}

.history-item:hover,
.history-item[aria-current="true"] {
  border-color: var(--el-color-primary);
}

.history-item[aria-current="true"] {
  background: var(--el-color-primary-light-9);
  color: var(--el-text-color-primary);
  font-weight: 600;
}

.history-item:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
}

.report-pagination {
  justify-content: space-between;
  gap: 4px;
}

.report-snapshot {
  padding: 12px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-regular);
  font-variant-numeric: tabular-nums;
}

.report-section {
  border-top: 1px solid var(--el-border-color-light);
  padding-top: 14px;
}

.report-section h3 {
  font-size: 0.95rem;
}

.report-section ul {
  padding-inline-start: 1.35em;
  margin: 6px 0 0;
  display: grid;
  gap: 6px;
  color: var(--el-text-color-regular);
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.report-error {
  margin: 12px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background-color: var(--el-color-danger-light-9);
  color: var(--el-color-danger-dark-2) !important;
}

.report-history > .el-button,
.report-detail > .el-button {
  justify-self: start;
}

@media (max-width: 640px) {
  .report-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }

  .history-list {
    max-height: min(32vh, 260px);
    overflow-y: auto;
    padding: 3px;
  }
}
</style>
