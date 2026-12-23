<template>
  <div class="my-table-column">
    <!--
      通过 <slot> 并绑定数据：将当前行数据 row、列信息 column、索引 index
      作为插槽属性传递给父组件
    -->
    <slot :row="rowData" :column="columnConfig" :index="rowIndex"></slot>
  </div>
</template>

<script setup>
// 假设这个组件接收外部传入的行数据（实际场景中可能由父组件传入）
defineProps({
  rowData: {
    type: Object,
    default: () => ({})
  },
  columnConfig: {
    type: Object,
    default: () => ({})
  },
  rowIndex: {
    type: Number,
    default: 0
  }
})
</script>
