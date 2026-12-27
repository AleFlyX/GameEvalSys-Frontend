<template>
  <div class="detail-item">
    <div class="indicator-meta">
      <label>{{ indicator.name }}</label>
      <span class="score-range">分值范围 {{ indicator.minScore }} - {{ indicator.maxScore }}</span>
    </div>
    <div class="score-value">{{ indicator.score }}</div>
  </div>
</template>

<script setup>
defineProps({
  indicator: { type: Object, default: () => ({}) }
});
</script>

<style scoped>
.detail-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  transition: all 0.2s ease;
}

.detail-item:hover {
  background: var(--bg-hover);
  border-color: var(--input-border-hover);
}

.indicator-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.indicator-meta label {
  font-weight: 600;
  font-size: 15px;
  color: var(--text);
  line-height: 1.3;
}

.score-range {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.4;
}

.score-value {
  flex: 0 0 auto;
  min-width: 80px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--primary-light);
  color: var(--link-primary);
  font-weight: 700;
  font-size: 17px;
  text-align: center;
  line-height: 1;
}

@media (max-width: 768px) {
  .detail-item {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }

  .indicator-meta {
    width: 100%;
  }

  .score-value {
    min-width: auto;
    text-align: left;
    padding: 8px 12px;
    font-size: 16px;
  }
}
</style>
