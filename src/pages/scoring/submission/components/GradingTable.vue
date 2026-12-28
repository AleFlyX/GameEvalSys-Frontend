<template>
  <div class="scroll">
    <table aria-label="作业评分列表">
      <thead>
        <tr>
          <th>提交人 / 项目</th><th>更新时间</th><th>AI 参考分</th><th>AI 总结</th>
          <th>评分状态</th><th>最终分</th><th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in list" :key="row.id" @click="$emit('view', row)">
          <td class="person">
            <b>{{ row.userName || '未命名用户' }}</b>
            <span :title="row.projectName">{{ row.projectName || '—' }}</span>
          </td>
          <td class="time">
            {{ row.updatedAt?.slice(0, 10) || '—' }}
            <span>{{ row.updatedAt?.slice(11, 16) }}</span>
          </td>
          <td class="points">
            <template v-if="hasResult(row)">
              <strong>{{ scoreText(row.aiSummary.totalScore) }}</strong> / {{ scoreText(row.aiSummary.maxScore) }}
            </template>
            <span v-else>—</span>
          </td>
          <td>
            <div v-if="hasResult(row)" class="summary">{{ row.aiSummary.comment || '暂无总评' }}</div>
            <div v-else class="ai-state">
              <el-tag size="small" effect="plain" :type="aiScoreStatusTag(row.aiSummary).type">
                {{ aiScoreStatusTag(row.aiSummary).label }}
              </el-tag>
              <el-button v-if="canRetryAiScore(row.aiSummary, row.id)" link type="primary" :icon="RefreshRight"
                :loading="retrying.has(row.id)" @click.stop="$emit('retry', row)">重试 AI 评分</el-button>
            </div>
          </td>
          <td><el-tag :type="gradingStatus(row.status).type">{{ gradingStatus(row.status).label }}</el-tag></td>
          <td><b>{{ scoreText(row.finalScore) }}</b></td>
          <td>
            <el-button link type="primary" :aria-label="'查看' + (row.userName || '提交人') + '的评分详情'"
              @click.stop="$emit('view', row)">查看详情<el-icon><ArrowRight /></el-icon></el-button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup>
import { ArrowRight, RefreshRight } from '@element-plus/icons-vue';
import { gradingStatus, scoreText } from '@/domain/submissionGrading';
import { aiScoreStatusTag, canRetryAiScore, resolveAiScoreState } from '@/domain/submissionAiScore';

defineProps({
  list: { type: Array, required: true },
  retrying: { type: Set, default: () => new Set() },
});
defineEmits(['view', 'retry']);
const hasResult = row => resolveAiScoreState(row.aiSummary) === 'READY';
</script>

<style scoped>
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; text-align: left; font-variant-numeric: tabular-nums; }
th, td { padding: 16px 14px; border-bottom: 1px solid var(--border); }
th { color: var(--text-secondary); background: var(--el-fill-color-light); white-space: nowrap; font-weight: 500; }
tbody tr { cursor: pointer; }
tbody tr:hover, tbody tr:focus-within { background: var(--el-fill-color-lighter); }
.person { width: 21%; }
.person span, .person b { display: block; width: clamp(145px, 17vw, 260px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.time, .points { white-space: nowrap; }
.time span { display: block; }
.person span, .time span, .points { color: var(--text-secondary); font-size: 13px; margin-top: 4px; }
.points strong { color: var(--link-primary); font-size: 17px; }
.ai-state { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.summary { line-height: 1.65; min-width: 205px; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden; }
td:last-child { white-space: nowrap; }
</style>
