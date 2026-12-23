<template>
  <div class="chunked-upload-test">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span class="card-title">分片上传测试</span>
        </div>
      </template>

      <div class="test-area">
        <el-form label-position="top">
          <el-form-item label="选择文件">
            <div
              class="file-selector"
              :class="{ 'is-dragover': isDragover }"
              @dragover.prevent="isDragover = true"
              @dragleave="isDragover = false"
              @drop.prevent="handleDrop"
              @click="triggerSelect"
            >
              <el-icon><Upload /></el-icon>
              <p class="text">{{ selectedFile ? selectedFile.name : '点击或拖拽文件到此处' }}</p>
              <p v-if="selectedFile" class="file-meta">{{ formatSize(selectedFile.size) }}</p>
            </div>
            <input ref="fileInput" type="file" class="hidden" @change="handleFileSelect" />
          </el-form-item>

          <el-form-item label="分片大小">
            <el-select v-model="chunkSize" style="width: 200px;">
              <el-option label="1 MB" :value="1 * 1024 * 1024" />
              <el-option label="2 MB" :value="2 * 1024 * 1024" />
              <el-option label="5 MB" :value="5 * 1024 * 1024" />
              <el-option label="10 MB" :value="10 * 1024 * 1024" />
            </el-select>
          </el-form-item>

          <el-form-item>
            <el-button type="primary" :disabled="!selectedFile" @click="startUpload" :loading="status === 'computing' || status === 'uploading'">
              <template #icon v-if="status === 'computing'">
                <el-icon><Loading /></el-icon>
              </template>
              {{ buttonText }}
            </el-button>
            <el-button v-if="uploader && (status === 'computing' || status === 'uploading')" @click="cancel">
              取消
            </el-button>
          </el-form-item>
        </el-form>

        <div class="progress-section" v-if="selectedFile">
          <div class="progress-item">
            <div class="label">
              哈希计算
              <span v-if="status !== 'idle'" class="percent">{{ hashComputeProgress }}%</span>
            </div>
            <el-progress :percentage="hashComputeProgress" :status="hashComputeProgress === 100 ? 'success' : undefined" />
          </div>

          <div class="progress-item" v-if="hashComputeProgress === 100">
            <div class="label">
              文件上传
              <span class="percent">{{ uploadProgress }}%</span>
            </div>
            <el-progress :percentage="uploadProgress" :status="uploadProgress === 100 ? 'success' : undefined" />
          </div>
        </div>

        <div class="chunks-info" v-if="chunks.length > 0">
          <h4>分片信息</h4>
          <ul>
            <li v-for="chunk in chunks" :key="chunk.index">
              <span class="index">#{{ chunk.index }}</span>
              <span class="range">{{ formatSize(chunk.start) }} - {{ formatSize(chunk.end) }}</span>
              <span class="hash">{{ chunk.hash.slice(0, 12) }}...</span>
            </li>
          </ul>
        </div>

        <div class="log-section">
          <h4>控制台日志</h4>
          <div class="log-list">
            <div v-for="(log, i) in logs" :key="i" class="log-item" :class="log.type">
              <span class="time">{{ log.time }}</span>
              <span class="message">{{ log.message }}</span>
            </div>
          </div>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { Upload, Loading } from '@element-plus/icons-vue';
import { ChunkedUploader } from '@/utils/chunked-upload';
import { ElMessage } from 'element-plus';

const fileInput = ref(null);
const selectedFile = ref(null);
const isDragover = ref(false);
const chunkSize = ref(5 * 1024 * 1024);
const hashComputeProgress = ref(0);
const uploadProgress = ref(0);
const chunks = ref([]);
const logs = ref([]);
const status = ref('idle');
const uploader = ref(null);
const fileHash = ref('');

const buttonText = computed(() => {
  if (status.value === 'computing') return '计算哈希中...';
  if (status.value === 'uploading') return '上传中...';
  return '开始测试';
});

const addLog = (message, type = 'info') => {
  const now = new Date();
  const time = [
    now.getHours().toString().padStart(2, '0'),
    now.getMinutes().toString().padStart(2, '0'),
    now.getSeconds().toString().padStart(2, '0')
  ].join(':');
  logs.value.push({ time, message, type });
  logs.value = logs.value.slice(-50);
};

const formatSize = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(2))} ${units[i]}`;
};

const triggerSelect = () => fileInput.value?.click();

const handleFileSelect = (e) => {
  const file = e.target.files[0];
  if (file) {
    selectFile(file);
  }
};

const handleDrop = (e) => {
  isDragover.value = false;
  const file = e.dataTransfer.files[0];
  if (file) selectFile(file);
};

const selectFile = (file) => {
  selectedFile.value = file;
  hashComputeProgress.value = 0;
  uploadProgress.value = 0;
  chunks.value = [];
  addLog(`选择文件: ${file.name} (${formatSize(file.size)})`, 'info');
  addLog(`预计分片数: ${Math.ceil(file.size / chunkSize.value)}`, 'info');
};

const startUpload = async () => {
  if (!selectedFile.value) return;
  status.value = 'computing';
  addLog('开始计算哈希...', 'info');

  uploader.value = new ChunkedUploader({
    file: selectedFile.value,
    chunkSize: chunkSize.value,
    concurrent: 3,
    onChunkHashProgress: (p) => {
      hashComputeProgress.value = p;
      if (p % 10 === 0) addLog(`哈希计算进度: ${p}%`, 'info');
    },
    onProgress: (p) => {
      uploadProgress.value = p;
      addLog(`上传进度: ${p}%`, 'info');
    }
  });

  try {
    const result = await uploader.value.init();
    fileHash.value = result.fileHash;
    chunks.value = result.chunks;
    addLog(`计算完成，fileHash: ${result.fileHash.slice(0, 20)}...`, 'success');
    status.value = 'uploading';
    addLog('开始模拟上传...', 'info');
    await uploader.value.start(async (chunk) => {
      await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 300));
      addLog(`分片 ${chunk.index} 上传完成`, 'success');
    });
    status.value = 'success';
    addLog('上传完成！', 'success');
    ElMessage.success('测试完成！');
  } catch (err) {
    addLog(`错误: ${err.message}`, 'error');
    ElMessage.error('测试失败');
  } finally {
    uploader.value?.destroy();
  }
};

const cancel = () => {
  uploader.value?.cancel();
  uploader.value?.destroy();
  status.value = 'idle';
  addLog('已取消', 'info');
};
</script>

<style scoped>
.chunked-upload-test {
  padding: 24px;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.card-title {
  font-size: 18px;
  font-weight: bold;
}

.file-selector {
  border: 2px dashed var(--el-border-color-darker);
  border-radius: 10px;
  padding: 32px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  cursor: pointer;
  transition: all 0.2s;
}

.file-selector:hover,
.file-selector.is-dragover {
  border-color: var(--el-color-primary);
  background-color: var(--el-color-primary-light-9);
}

.file-selector .text {
  color: var(--el-text-color-primary);
  margin: 0;
}

.file-selector .file-meta {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  margin: 0;
}

.hidden {
  display: none;
}

.progress-section {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.progress-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.progress-item .label {
  font-size: 14px;
  display: flex;
  justify-content: space-between;
}

.chunks-info {
  margin-top: 24px;
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 16px;
}

.chunks-info h4,
.log-section h4 {
  font-size: 14px;
  color: var(--el-text-color-secondary);
  margin-bottom: 8px;
}

.chunks-info ul {
  list-style: none;
  padding-left: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 8px;
}

.chunks-info li {
  display: flex;
  gap: 8px;
  padding: 8px 12px;
  background: var(--el-bg-color-page);
  border-radius: 6px;
  font-size: 13px;
}

.chunks-info li .index {
  color: var(--el-text-color-secondary);
  font-weight: bold;
}

.log-section {
  margin-top: 24px;
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 16px;
}

.log-list {
  background: var(--el-bg-color-page);
  border-radius: 8px;
  max-height: 300px;
  overflow-y: auto;
  padding: 12px;
}

.log-item {
  display: flex;
  gap: 8px;
  padding: 4px 0;
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 13px;
}

.log-item .time {
  color: var(--el-text-color-secondary);
}

.log-item.success .message {
  color: var(--el-color-success);
}

.log-item.error .message {
  color: var(--el-color-danger);
}
</style>
