<template>
  <section class="materials">
    <h2>提交材料</h2>
    <p v-if="record.description">{{ record.description }}</p>
    <div v-for="file in files" :key="file.type" class="file">
      <div class="filename">
        <small>{{ file.label }}<span v-if="file.size">&ensp;{{ formatSize(file.size) }}</span></small>
        <strong>{{ file.name || '未上传' }}</strong>
      </div>
      <el-button v-if="file.name" :icon="Download" :loading="busy === file.type" :disabled="!!busy"
        :aria-label="'下载' + file.label" @click="download(file.type)">下载</el-button>
    </div>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue';
import { Download } from '@element-plus/icons-vue';
import { useMessage } from '@/composables/useMessage';
import { downloadSubmissionFile } from '@/domain/submissionDownload';

const props = defineProps({ record: { type: Object, required: true } });
const busy = ref('');
const message = useMessage();
const files = computed(() => {
  const r = props.record;
  const result = [{ type: 'project', label: '项目文件', name: r.fileOriginalName, size: r.fileSize }];
  if (r.pptOriginalName) result.push({ type: 'ppt', label: '答辩材料', name: r.pptOriginalName, size: r.pptSize });
  return result;
});
const formatSize = (size) => size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.ceil(size / 1024) + ' KB';
async function download(type) {
  if (busy.value) return;
  busy.value = type;
  try {
    await downloadSubmissionFile(props.record, type);
  } catch (error) {
    message.error(error.message);
  } finally {
    busy.value = '';
  }
}
</script>

<style scoped>
.materials { display: grid; gap: 14px; min-width: 0; }
h2, p { margin: 0; }
h2 { font-size: 17px; }
p, strong { overflow-wrap: anywhere; white-space: pre-wrap; line-height: 1.65; font-size: 14px; }
.file { display: flex; align-items: center; gap: 12px; justify-content: space-between; }
.filename { display: grid; gap: 4px; min-width: 0; }
small { color: var(--text-secondary); }
</style>
