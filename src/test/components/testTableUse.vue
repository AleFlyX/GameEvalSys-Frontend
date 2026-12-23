<template>
  <MyTableColumn v-for="(item, idx) in tableData" :key="idx" :rowData="item"
    :columnConfig="{ prop: 'userName', label: '评分人' }" :rowIndex="idx">
    <!-- 这里通过 #default="scope" 接收组件传递的所有属性，scope 是包含 row/column/index 的对象 -->
    <template #default="scope">
      {{ scope.row.userName || '匿名用户' }}
      {{ scope }}
    </template>
  </MyTableColumn>
</template>

<script setup>
import { ref } from 'vue'
import MyTableColumn from './testTable.vue'

const tableData = ref([
  { userName: '张三', score: 95 },
  { userName: null, score: 88 }
])
</script>
