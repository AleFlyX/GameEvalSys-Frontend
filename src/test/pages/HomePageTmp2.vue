<template>
  <div class="zen-dashboard-container">
    <header class="zen-header fade-in-up">
      <h1 class="title">洞察 <span class="dot">·</span> 禅意</h1>
      <p class="subtitle">在数据的洪流中，寻找静谧的真相。</p>
    </header>

    <el-row :gutter="24" class="zen-kpi-row fade-in-up" style="animation-delay: 0.1s">
      <el-col :span="6" v-for="(kpi, index) in kpiData" :key="index">
        <el-card class="zen-card kpi-card" shadow="never">
          <div class="kpi-content">
            <span class="kpi-label">{{ kpi.label }}</span>
            <div class="kpi-value-wrapper">
              <span class="kpi-value">{{ kpi.value }}</span>
              <span :class="['kpi-trend', kpi.isUp ? 'trend-up' : 'trend-down']">
                {{ kpi.isUp ? '↑' : '↓' }} {{ kpi.trend }}%
              </span>
            </div>
            <div class="breathing-glow" :style="{ backgroundColor: kpi.isUp ? '#88D18A' : '#FFB7C5' }"></div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <el-row :gutter="24" class="zen-chart-row fade-in-up" style="animation-delay: 0.2s">
      <el-col :span="16">
        <el-card class="zen-card chart-card" shadow="never">
          <div class="chart-header">
            <span class="chart-title">心流趋势 / Flow Trend</span>
          </div>
          <div ref="trendChartRef" class="echart-container"></div>
        </el-card>
      </el-col>

      <el-col :span="8">
        <el-card class="zen-card chart-card" shadow="never">
          <div class="chart-header">
            <span class="chart-title">能量分布 / Energy Ring</span>
          </div>
          <div ref="ringChartRef" class="echart-container"></div>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted, markRaw } from 'vue'
import * as echarts from 'echarts'

// --- 数据准备 ---
const kpiData = ref([
  { label: '总浏览量 (Views)', value: '124,592', trend: '12.5', isUp: true },
  { label: '活跃用户 (Active)', value: '8,234', trend: '5.2', isUp: true },
  { label: '跳出率 (Bounce)', value: '32.1%', trend: '1.4', isUp: false },
  { label: '转化意向 (Intent)', value: '1,024', trend: '8.9', isUp: true },
])

// --- DOM 引用 ---
const trendChartRef = ref(null)
const ringChartRef = ref(null)

// 保存图表实例，用于销毁和 Resize
let trendChart = null
let ringChart = null

// --- 初始化趋势图 (水墨/平滑折线) ---
const initTrendChart = () => {
  trendChart = markRaw(echarts.init(trendChartRef.value))

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      backgroundColor: 'rgba(248, 246, 241, 0.9)',
      borderColor: '#2D3142',
      textStyle: { color: '#2D3142' },
      axisPointer: { type: 'line', lineStyle: { color: '#2D3142', type: 'dashed', opacity: 0.2 } }
    },
    grid: { top: '10%', left: '2%', right: '2%', bottom: '5%', containLabel: true },
    xAxis: {
      type: 'category',
      data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: '#2D3142', opacity: 0.6, margin: 15 }
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: '#2D3142', opacity: 0.05, type: 'dashed' } },
      axisLabel: { color: '#2D3142', opacity: 0.6 }
    },
    series: [
      {
        name: '平滑趋势',
        type: 'line',
        smooth: true, // 核心：平滑曲线模拟水墨
        symbol: 'none',
        lineStyle: { color: '#88D18A', width: 3 }, // 抹茶绿
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(136, 209, 138, 0.4)' },
            { offset: 1, color: 'rgba(136, 209, 138, 0.0)' }
          ])
        },
        data: [120, 182, 191, 134, 250, 210, 310]
      }
    ]
  }
  trendChart.setOption(option)
}

// --- 初始化环形图 (留白与均衡) ---
const initRingChart = () => {
  ringChart = markRaw(echarts.init(ringChartRef.value))

  const option = {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'item', backgroundColor: 'rgba(248, 246, 241, 0.9)' },
    legend: { bottom: '0%', icon: 'circle', textStyle: { color: '#2D3142', opacity: 0.8 } },
    series: [
      {
        name: '能量分布',
        type: 'pie',
        radius: ['55%', '75%'], // 极简细环
        avoidLabelOverlap: false,
        itemStyle: {
          borderColor: '#F8F6F1', // 使用背景色作为边框，创造留白间隙
          borderWidth: 4
        },
        label: { show: false, position: 'center' },
        emphasis: {
          label: {
            show: true,
            fontSize: 20,
            fontWeight: 'bold',
            color: '#2D3142'
          }
        },
        labelLine: { show: false },
        data: [
          { value: 1048, name: '自然流量', itemStyle: { color: '#88D18A' } }, // 抹茶绿
          { value: 735, name: '社交媒体', itemStyle: { color: '#FFB7C5' } },  // 樱花粉
          { value: 580, name: '直接访问', itemStyle: { color: '#2D3142', opacity: 0.6 } } // 炭灰
        ]
      }
    ]
  }
  ringChart.setOption(option)
}

// 响应式 Resize
const handleResize = () => {
  trendChart?.resize()
  ringChart?.resize()
}

onMounted(() => {
  initTrendChart()
  initRingChart()
  window.addEventListener('resize', handleResize)
})

onUnmounted(() => {
  window.removeEventListener('resize', handleResize)
  trendChart?.dispose()
  ringChart?.dispose()
})
</script>

<style scoped>
/* 🎨 禅意色彩系统与基础变量
*/
.zen-dashboard-container {
  --zen-bg: #F8F6F1;
  --zen-text: #2D3142;
  --zen-pink: #FFB7C5;
  --zen-green: #88D18A;

  min-height: 100vh;
  background-color: var(--zen-bg);
  background-image: radial-gradient(circle at 50% 0%, rgba(255, 255, 255, 0.6) 0%, transparent 70%);
  color: var(--zen-text);
  padding: 40px;
  font-family: 'Helvetica Neue', Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  box-sizing: border-box;
}

/* 🌸 顶部排版 */
.zen-header {
  margin-bottom: 48px;
  text-align: center;
}

.zen-header .title {
  font-size: 28px;
  font-weight: 300;
  letter-spacing: 4px;
  margin: 0 0 12px 0;
  color: var(--zen-text);
}

.zen-header .dot {
  color: var(--zen-green);
  font-weight: bold;
}

.zen-header .subtitle {
  font-size: 14px;
  color: var(--zen-text);
  opacity: 0.5;
  letter-spacing: 2px;
  margin: 0;
}

/* ✨ 禅意卡片全局样式：磨砂、大圆角、无边框、精细阴影 */
:deep(.zen-card) {
  background: rgba(255, 255, 255, 0.4) !important;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.5) !important;
  border-radius: 20px !important;
  box-shadow: 0 10px 30px -10px rgba(45, 49, 66, 0.05) !important;
  transition: all 0.5s cubic-bezier(0.25, 1, 0.5, 1);
}

:deep(.zen-card:hover) {
  transform: translateY(-4px);
  box-shadow: 0 20px 40px -10px rgba(45, 49, 66, 0.1) !important;
}

/* 📊 KPI 卡片细节 */
.zen-kpi-row {
  margin-bottom: 24px;
}

.kpi-content {
  position: relative;
  padding: 8px;
}

.kpi-label {
  display: block;
  font-size: 13px;
  color: var(--zen-text);
  opacity: 0.6;
  margin-bottom: 16px;
  letter-spacing: 1px;
}

.kpi-value-wrapper {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.kpi-value {
  font-size: 32px;
  font-weight: 300;
  color: var(--zen-text);
}

.kpi-trend {
  font-size: 12px;
  font-weight: 600;
}

.trend-up {
  color: var(--zen-green);
}

.trend-down {
  color: var(--zen-pink);
}

/* 动态光效：呼吸式的点缀 */
.breathing-glow {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  animation: breathe 3s infinite ease-in-out;
}

/* 📈 图表容器 */
.chart-card {
  height: 420px;
  display: flex;
  flex-direction: column;
}

.chart-header {
  padding: 8px 12px;
}

.chart-title {
  font-size: 14px;
  letter-spacing: 1px;
  opacity: 0.7;
}

.echart-container {
  flex: 1;
  width: 100%;
  height: 100%;
  min-height: 300px;
}

/* 🎪 动画特效 */
@keyframes breathe {

  0%,
  100% {
    opacity: 0.3;
    transform: scale(1);
    box-shadow: 0 0 0 rgba(0, 0, 0, 0);
  }

  50% {
    opacity: 1;
    transform: scale(1.2);
    box-shadow: 0 0 8px currentColor;
  }
}

.fade-in-up {
  opacity: 0;
  transform: translateY(20px);
  animation: fadeInUp 0.8s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
}

@keyframes fadeInUp {
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* 响应式调整 */
@media (max-width: 992px) {

  .zen-kpi-row .el-col,
  .zen-chart-row .el-col {
    width: 100%;
    flex: none;
    max-width: 100%;
    margin-bottom: 24px;
  }
}
</style>
