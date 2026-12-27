<template>

  <div class="overview-card" :style="customCardsStyle">
    <!-- 传入title ，date，icon -->
    <div class="card-top">
      <div class="card-icon" :style="customIconStyle">
        <el-icon :size=iconSize>
          <component :is="`${icon}`" :color=iconColor></component>
        </el-icon>
      </div>
      <p class="card-title">{{ title }}</p>
    </div>
    <div class="card-data">
      <!-- <h2 class="card-content">{{ data }}</h2> -->
      <button class="btn">TEST</button>
      <button class="btn-out">TEST</button>
    </div>
  </div>


</template>
<script setup>
import { ref } from 'vue';

const props = defineProps({
  width: {
    type: [String, Number],
    default: '100%'
  },
  height: {
    type: [String, Number],
    default: '120px'
  },
  icon: {
    type: String,
    required: false,
    default: 'User'
  },
  iconColor: {
    type: String,
    required: false,
    default: 'var(--link-primary)'
  },
  iconBackground: {
    type: String,
    required: false,
    default: 'var(--primary-light)'
  },
  iconSize: {
    type: [String, Number],
    default: 30
  },
  iconBackgroundSize: {
    type: [String, Number],
    default: 40
  },
  title: {
    type: String,
    required: false,
    default: 'none'
  },
  data: {
    type: String,
    required: false,
    default: 'none'
  }
})
const customCardsStyle = ref({
  'width': props.width,
  'height': props.height,
})
const customIconStyle = ref({
  'width': props.iconBackgroundSize + 'px',
  'height': props.iconBackgroundSize + 'px',
  'background-color': props.iconBackground
})
// console.log(customIconStyle.value)

</script>
<style scoped>
* {
  margin: 0;
  padding: 0;
}

.overview-card {
  height: 120px;
  /* width: 300px; */
  width: 100%;
  /* max-width: 400px; */
  background-image: linear-gradient(154deg, var(--border), var(--surface));
  display: flex;
  flex-direction: column;

  padding: 10px 20px;
  margin: 10px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-sm);

  transition: all 0.2s ease-in-out;
}

.btn {
  margin: 5px;
  width: 100px;
  height: 50px;
  border: none;
  border-radius: 16px;
  box-shadow: var(--shadow-md);
  background-image: linear-gradient(154deg, var(--border), var(--bg-secondary));
}

.btn-out {
  width: 100px;
  height: 50px;
  border: none;
  border-radius: 16px;
  box-shadow: var(--shadow-md);
  background-image: linear-gradient(154deg, var(--bg-secondary), var(--border));
  transition: all 0.3s ease-in-out;
}

.btn-out:active {
  box-shadow: var(--shadow-md);
  background-image: linear-gradient(154deg, var(--border), var(--bg-secondary));
}

.overview-card:hover {
  box-shadow: var(--shadow-md);
  transform: translateY(-5px);
}

.card-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  border-radius: 10px;
}

.card-top {
  width: 100%;
  height: 50%;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.card-data {
  /* margin-top: ; */
  width: 100%;
  height: 50%;
  display: flex;
  flex-direction: row;
  justify-content: flex-end;
  align-items: center;
}
</style>
