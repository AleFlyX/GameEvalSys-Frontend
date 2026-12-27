<template>
  <!-- 查看打分详情 -->
  <BaseDialogModal v-bind="$attrs" @update:visible="$emit('update:visible', $event)">
    <template #header>
      <ScoringModalHeader :title="`${selectedGroup?.name || ''} - 打分详情`" description="按当前评分标准展示每项指标的得分与范围。" />
    </template>
    <template #body>
      <div v-if="selectedGroup" class="scoring-detail">
        <section class="score-summary-card">
          <span class="summary-label">总分</span>
          <strong class="summary-value">{{ totalScore }}</strong>
        </section>

        <div class="indicator-list">
          <ScoringIndicatorRow v-for="indicator in scoringDetailsRes" :key="indicator.id" :indicator="indicator" />
        </div>
      </div>
      <div v-else class="empty-state">
        暂无打分详情
      </div>
    </template>
    <template #footer>
      <MyBtn type="default" @click="$emit('update:visible', false)">关闭</MyBtn>
    </template>
  </BaseDialogModal>
</template>
<script setup>
import MyBtn from '@/components/common/form/MyBtn.vue';
import { ref, watch } from 'vue';
import { getIndicatorsFromStandard, normalizeScoringId } from '@/utils/scoringStandard';
import ScoringModalHeader from './ScoringModalHeader.vue';
import ScoringIndicatorRow from './ScoringIndicatorRow.vue';
const props = defineProps({
  selectedGroup: {
    type: Object,
    default: () => ({})
  },
  scoringDetails: {
    type: Object,
    default: () => ({})
  },
  scoringStdDetails: {
    type: Object,
    default: () => ({})
  },
  totalScore: {
    type: [Number, String],
    default: 0
  }
})
defineEmits(['update:visible'])
// todo:将评分标准做个缓存机制？？ 然后按照 kv结构：id-indicatorName 读取

const scoringDetailsRes = ref([])
watch(
  () => [props.scoringDetails, props.scoringStdDetails],
  ([newScoringDetails, newScoringStdDetails]) => {
    const scoreItems = Array.isArray(newScoringDetails)
      ? newScoringDetails
      : (Array.isArray(newScoringDetails?.scores) ? newScoringDetails.scores : []);
    const standardIndicators = getIndicatorsFromStandard(newScoringStdDetails);

    if (!standardIndicators.length || !scoreItems.length) {
      scoringDetailsRes.value = [];
      return;
    }

    const scoreMap = new Map(
      scoreItems.map((item) => [normalizeScoringId(item?.indicatorId), Number(item?.score ?? 0)])
    );

    scoringDetailsRes.value = standardIndicators.map((indicator, index) => {
      const indicatorId = normalizeScoringId(indicator?.id);
      const mappedScore = scoreMap.get(indicatorId);

      return {
        ...indicator,
        score: Number.isFinite(mappedScore)
          ? mappedScore
          : Number(scoreItems[index]?.score ?? 0),
      };
    });
  },
  { immediate: true }
)
</script>
<style scoped>
.scoring-detail {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 8px 0 0;
}

.score-summary-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px;
  border-radius: 14px;
  background: linear-gradient(
    135deg,
    var(--primary-light),
    color-mix(in srgb, var(--accent-teal) 8%, var(--surface))
  );
  border: 1px solid var(--border);
}

.summary-label {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.3px;
  color: var(--text-secondary);
}

.summary-value {
  font-size: 32px;
  font-weight: 700;
  line-height: 1;
  color: var(--danger);
  letter-spacing: -0.5px;
}

.indicator-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.empty-state {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 14px;
}

@media (max-width: 768px) {
  .scoring-detail {
    gap: 16px;
  }

  .score-summary-card {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .summary-value {
    font-size: 28px;
  }
}
</style>
