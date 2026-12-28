<template>
  <BaseCard v-for="group in groups" :key="group.id" class="group-card" :class="`status-${group.scoreStatus}`"
    :body-style="BODY_STYLE" interactive shadow="hover">
    <div class="group-card-main">
      <div class="group-card-basic">
        <div>
          <div class="group-id">小组 ID · {{ group.id }}</div>
          <h4>{{ group.name }}</h4>
        </div>
      </div>
    </div>
    <div class="group-card-actions">
      <el-tag effect="light" round :type="getScoreStatusTag(group.scoreStatus)">
        {{ formatScoreStatus(group.scoreStatus) }}
      </el-tag>
      <el-button v-if="canScore" type="primary" @click="handleScoring(group)">
        {{ group.scoreStatus === 'scored' ? '重新评分' : group.scoreStatus === 'unknown' ? '进入评分' : '开始评分' }}
      </el-button>
      <el-button v-if="group.scoreStatus === 'scored'" @click="handleViewScore(group)">
        查看评分
      </el-button>
    </div>
  </BaseCard>
</template>
<script setup>
import { useHandleDataStatus } from '../composables/useHandleDataStatus';
import BaseCard from '@/components/common/data/BaseCard.vue';
defineProps({
  groups: {
    type: Array,
    required: true
  },
  canScore: {
    type: Boolean,
    default: true,
  },
  filterStatus: {
    type: String,
    default: 'all'
  }
});
const emit = defineEmits(['score', 'view-score']);

const BODY_STYLE = {
  'display': 'flex',
  'flex-direction': 'row',
  'flex-wrap': 'wrap',
  'align-items': 'center',
  'justify-content': 'space-between',
  'gap': '20px',
}

const { formatScoreStatus, getScoreStatusTag } = useHandleDataStatus();
const handleScoring = (group) => {
  emit('score', group);
};
const handleViewScore = (group) => {
  emit('view-score', group);
};
</script>
<style scoped>
.group-card {
  border: 1px solid var(--border);
  border-radius: 24px;
  padding: 22px 24px;
}

.group-card.status-not_scored {
  border-color: color-mix(in srgb, var(--el-color-primary) 24%, var(--surface));
}

.group-card.status-scored {
  border-color: color-mix(in srgb, var(--success) 24%, var(--surface));
}

.group-card-main {
  display: flex;
  flex: 1;
  gap: 16px;
  min-width: 0;
}

.group-card-basic {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.group-id {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}

.group-card-basic h4 {
  margin: 0;
  font-size: 22px;
  line-height: 1.4;
  color: var(--text);
  word-break: break-word;
}

.group-card-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 220px));
  gap: 12px;
}

.group-card-actions {
  display: flex;
  gap: 20px;
  align-items: center;
  flex-shrink: 0;
}

.group-card-actions .el-button {
  min-width: 104px;
}

@media (max-width:960px) {
  .group-card-actions {
    width: 100%;
  }

  .group-card-actions .el-button {
    flex: 1;
  }
}

@media (max-width: 640px) {
  .group-card-main {
    flex-direction: column;
    align-items: stretch;
  }

  .group-card-meta {
    grid-template-columns: 1fr;
  }

  .group-card-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .group-card-actions .el-button {
    min-width: unset;
    padding: 6px 16px;
  }
}
</style>
