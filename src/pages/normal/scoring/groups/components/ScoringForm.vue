<template>
  <!-- 此表是动态item，所以表中的数据都可以不用BaseForm安全克隆，拿到直接改就行 -->
  <el-form @submit.prevent v-loading="submitLoading" ref="baseFormRef" :model="formData" :rules="scoringFormRules"
    label-width="120px" :disabled="disabled">

    <!-- 动态生成的打分指标 -->
    <el-form-item v-for="(indicator, index) in indicators" :key="indicator.id" :label="indicator.name"
      :prop="`scores.${index}`" :rules="getIndicatorRules(indicator)">
      <div class="indicator-container">
        <div class="score-input-group">
          <el-input-number v-model="formData.scores[index]" :min="indicator.minScore" :max="indicator.maxScore"
            :step="0.5" :precision="1" controls-position="right" style="width: 100px">
          </el-input-number>
          <span class="score-range">/ {{ indicator.maxScore }}</span>
        </div>
        <span v-if="formatIndicatorDescription(indicator)" class="indicator-desc">{{
          formatIndicatorDescription(indicator)
          }}</span>
      </div>
    </el-form-item>

    <!-- 总分显示 -->
    <el-form-item label="总分">
      <span class="total-score">{{ totalScore }}</span>
    </el-form-item>

    <!-- 备注 -->
    <!-- <el-form-item label="备注" prop="remark">
      <el-input v-model="formData.remark" type="textarea" :rows="3" placeholder="可选：添加打分备注..."></el-input>
    </el-form-item> -->
  </el-form>
  <!-- <div class="form-footer">
    <el-button @click="handleCancel">取消</el-button>
    <el-button type="primary" :loading="submitLoading" @click="handleSubmit">提交打分</el-button>
  </div> -->

</template>

<script setup>
import { ref, computed, onUnmounted, watch } from 'vue';
import { ScoringApi } from '@/api/scoring';
import { isSessionSupersededError } from '@/domain/auth/session';
import { useProjectStore } from '@/stores/modules/projectStore';
import { useScoreStore } from '@/stores/modules/scoreStore';
import { ElMessage } from 'element-plus';
import { useLoading } from '@/composables/useLoading';
import { getIndicatorsFromStandard, normalizeScoringId } from '@/utils/scoringStandard';

const props = defineProps({
  disabled: {
    type: Boolean,
    default: false
  },
  projectId: {
    type: [String, Number],
    default: 0
  },
  groupId: {
    type: [String, Number],
    default: 0
  },
  isSessionCurrent: {
    type: Function,
    default: null,
  },
});

const emit = defineEmits(['update:visible', 'refresh', 'submit']);

const baseFormRef = ref(null);
const { isLoading: submitLoading, start: startSubmitLoading, end: endSubmitLoading } = useLoading('scoringGroupForm:submit');
const indicators = ref([]);
let mounted = true;
onUnmounted(() => { mounted = false; });
const formData = ref({
  scores: [],
  remark: ''
});
// 缓存入口：项目详情（含 standardId）与打分标准都走 store
const projectStore = useProjectStore();
const scoreStore = useScoreStore();

// 验证规则
const scoringFormRules = {
  remark: [
    { max: 500, message: '备注不超过500个字符', trigger: 'blur' }
  ]
};

// 计算总分
const totalScore = computed(() => {
  if (!formData.value.scores || formData.value.scores.length === 0) {
    return 0;
  }
  return formData.value.scores.reduce((sum, score) => sum + (score || 0), 0).toFixed(1);
});

// 获取指标的验证规则
const getIndicatorRules = (indicator) => {
  return [
    {
      required: true,
      type: 'number',
      message: `请为${indicator.name}评分`,
      trigger: 'change'
    },
    {
      type: 'number',
      min: indicator.minScore,
      max: indicator.maxScore,
      message: `分值应在 ${indicator.minScore} - ${indicator.maxScore} 之间`,
      trigger: 'change'
    }
  ];
};

const formatIndicatorDescription = (indicator) => {
  const categoryDescription = typeof indicator?.categoryDescription === 'string'
    ? indicator.categoryDescription.trim()
    : '';
  const indicatorDescription = typeof indicator?.description === 'string'
    ? indicator.description.trim()
    : '';

  if (categoryDescription && indicatorDescription) {
    return `${categoryDescription}:${indicatorDescription}`;
  }
  return indicatorDescription || categoryDescription;
};

// 获取打分标准详情
const fetchScoringStandard = async () => {
  const targetProjectId = normalizeScoringId(props.projectId);
  const isCurrent = () => mounted && targetProjectId === normalizeScoringId(props.projectId) &&
    (!props.isSessionCurrent || props.isSessionCurrent());
  if (!isCurrent()) return;
  if (!targetProjectId) {
    setDefaultIndicators();
    return;
  }

  try {
    // 1) 先拿项目详情（优先命中缓存），再取 standardId
    const projectDetail = await projectStore.fetchProjectDetails(targetProjectId);
    if (!isCurrent()) return;
    const standardId = normalizeScoringId(projectDetail?.standardId);
    if (standardId) {
      // 2) 再拿标准详情（优先命中缓存）
      const standardDetail = await scoreStore.fetchScoreStandard(standardId);
      if (!isCurrent()) return;
      const standardIndicators = getIndicatorsFromStandard(standardDetail);
      if (standardIndicators.length) {
        indicators.value = standardIndicators;
        formData.value.scores = new Array(indicators.value.length).fill(null);
      } else {
        setDefaultIndicators();
      }
    } else {
      setDefaultIndicators();
    }
  } catch (error) {
    if (!isCurrent()) return;
    console.error('Error fetching scoring standard:', error);
    setDefaultIndicators();
  }
};

// 设置默认指标（当获取失败时）
const setDefaultIndicators = () => {
  indicators.value = [
    {
      id: 0,
      name: '当你看到此标准时说明页面数据加载异常',
      description: '请刷新或重新登录',
      minScore: 1,
      maxScore: 999
    },
    {
      id: 1,
      name: '复杂程度',
      description: '课题的技术复杂程度',
      minScore: 1,
      maxScore: 5
    },
    {
      id: 2,
      name: '创新性',
      description: '课题的创新程度',
      minScore: 1,
      maxScore: 5
    },
    {
      id: 3,
      name: '完成度',
      description: '课题的完成程度',
      minScore: 1,
      maxScore: 5
    }
  ];
  // 初始化为 0 而不是 null，便于检测
  formData.value.scores = new Array(indicators.value.length).fill(0);
};

// 处理提交
const handleSubmit = async () => {
  const projectId = normalizeScoringId(props.projectId);
  const groupId = normalizeScoringId(props.groupId);
  const sessionIsCurrent = props.isSessionCurrent;
  const isCurrent = token => mounted && projectId === normalizeScoringId(props.projectId) &&
    groupId === normalizeScoringId(props.groupId) && (!sessionIsCurrent || sessionIsCurrent(token));
  if (!projectId || !groupId || !isCurrent()) return;

  if (!formData.value.scores || formData.value.scores.length === 0) {
    ElMessage.error('未初始化打分指标');
    return Promise.reject(new Error('Validation failed: no scoring indicators initialized')); // 阻止提交并抛出错误
  }

  const allScoresFilled = formData.value.scores.every(score => score !== null && score !== undefined && score !== '');
  if (!allScoresFilled) {
    ElMessage.error('请为所有指标评分');
    return Promise.reject(new Error('Validation failed: not all indicators scored')); // 阻止提交并抛出错误
  }

  // 验证表单其他字段
  const valid = await baseFormRef.value?.validate().catch(() => false);
  if (!isCurrent()) return;
  if (!valid) {
    ElMessage.error('请填写所有必填项');
    return Promise.reject(new Error('Validation failed: form validation failed')); // 阻止提交并抛出错误
  }

  startSubmitLoading();
  try {
    const scores = indicators.value.map((indicator, index) => ({
      indicatorId: indicator.id,
      score: formData.value.scores[index]
    }));

    const response = await ScoringApi.submitScoring({
      projectId,
      groupId,
      scores: scores,
      remark: formData.value.remark
    }, isCurrent);
    if (!isCurrent()) return;

    if (response.code === 200) {
      // 提交成功后失效当前小组评分缓存，避免查看详情读到旧数据
      scoreStore.clearScoringRecordsCache(projectId, groupId);

      ElMessage.success('打分成功');
      emit('submit', {
        projectId,
        groupId,
        scores: scores,
        totalScore: totalScore.value
      });
      // 通知父组件刷新列表状态（scored/not_scored）
      emit('refresh');
      // handleCancel();
    } else {
      ElMessage.error(response.message || '打分失败');
    }
  } catch (error) {
    if (isSessionSupersededError(error) || !isCurrent()) return;
    ElMessage.error('打分失败: ' + (error?.message || error));
    throw error;
  } finally {
    endSubmitLoading();
  }
};
defineExpose({
  submit: handleSubmit
})

watch(() => props.projectId, () => {
  fetchScoringStandard();
}, { immediate: true });
</script>

<style scoped>
.indicator-container {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
}

.score-input-group {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: space-between;
}

.score-range {
  font-size: 13px;
  color: var(--text-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
}

.indicator-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.total-score {
  font-size: 20px;
  font-weight: 700;
  color: var(--danger);
  line-height: 1.2;
}

:deep(.el-form-item) {
  margin-bottom: 16px;
}

:deep(.el-form-item:last-child) {
  margin-bottom: 0;
}

:deep(.el-input-number) {
  width: 100%;
  flex: 1;
}

:deep(.el-input-number .el-input__wrapper) {
  border-radius: 8px;
}

@media (max-width: 768px) {
  .indicator-container {
    padding: 12px 14px;
  }

  .score-input-group {
    flex-direction: column;
    align-items: stretch;
  }

  .score-range {
    order: -1;
  }
}
</style>
