<template>
  <section aria-labelledby="classroom-roster-title" class="classroom-roster">
    <h3 id="classroom-roster-title">班级名单</h3>
    <div class="classroom-controls">
      <el-select v-model="classroomIds" multiple collapse-tags collapse-tags-tooltip filterable
        aria-label="参与班级" placeholder="选择一个或多个班级" :loading="loading" :disabled="disabled || Boolean(editor)">
        <el-option v-for="classroom in classrooms" :key="classroom.id" :value="classroom.id"
          :label="`${classroom.name}（${classroom.members.length} 人）`" />
      </el-select>
      <el-button :disabled="disabled || loading || Boolean(editor)" @click="openEditor()">新增班级</el-button>
      <el-button v-if="selectedClassroom" :disabled="disabled || Boolean(editor)" @click="openEditor(selectedClassroom)">
        编辑名单
      </el-button>
    </div>
    <p v-if="!loading && !loadError && !classrooms.length && !editor" class="field-note">
      暂无班级。新增班级后可按账号导入学生。
    </p>
    <div v-if="loadError" class="classroom-controls" role="alert">
      <span>{{ loadError }}</span>
      <el-button :disabled="disabled || loading" link @click="loadClassrooms">重试</el-button>
    </div>

    <section v-if="editor" class="roster-editor" aria-label="核对班级名单">
      <label for="classroom-roster-name">班级名称</label>
      <el-input id="classroom-roster-name" v-model="editor.name" maxlength="100"
        placeholder="例如：游戏一班" :disabled="disabled || saving" />
      <label for="classroom-roster-usernames">学生账号</label>
      <el-input id="classroom-roster-usernames" v-model="editor.usernames" type="textarea" :rows="4"
        placeholder="每行一个已有账号" :disabled="disabled || saving || importing" />
      <p class="field-note">每行按原样匹配账号，请核对首尾空格。</p>
      <label for="classroom-roster-excel">从 Excel 读取账号</label>
      <el-checkbox v-model="editor.hasHeader" :disabled="disabled || saving || importing">首行是表头</el-checkbox>
      <p id="classroom-excel-format" class="field-note">
        选好模式后再选择文件。勾选时识别账号、用户名、学号、username 或 account。取消勾选时读取首列并保留首行。
      </p>
      <input id="classroom-roster-excel" type="file" accept=".xlsx,.xls" aria-describedby="classroom-excel-format"
        :disabled="disabled || saving || importing" @change="importExcel" />
      <p v-if="importing" class="field-note" aria-live="polite">正在读取名单</p>

      <template v-if="parsedAccounts.length">
        <p id="classroom-roster-preview" class="field-note">
          待保存 {{ parsedAccounts.length }} 个账号。
        </p>
        <ul class="account-preview" aria-labelledby="classroom-roster-preview">
          <li v-for="(account, index) in parsedAccounts" :key="index">「{{ account }}」</li>
        </ul>
      </template>
      <p v-else class="field-note">保存后本班暂无学生，可以稍后补充。</p>
      <el-alert v-if="editorError" :title="editorError" type="error" :closable="false" show-icon />
      <div class="classroom-controls">
        <el-button type="primary" :loading="saving" :disabled="disabled || importing || !canSave"
          @click="saveRoster">核对并保存班级</el-button>
        <el-button :disabled="disabled || saving" @click="closeEditor">取消编辑</el-button>
      </div>
    </section>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { createClassroom, getClassrooms, updateClassroom } from '@/api/classroom';
import { trackSessionOwner } from '@/domain/auth/session';
import { hasDuplicateNames, parseClassroomSheet, parseClassroomUsernames } from '@/domain/classroomProject';
import { normalizeScoringId } from '@/utils/scoringStandard';

const props = defineProps({ disabled: Boolean });
const classrooms = defineModel('classrooms', { type: Array, required: true });
const classroomIds = defineModel('classroomIds', { type: Array, required: true });

const loading = ref(false);
const loadError = ref('');
const editor = ref(null);
const editorError = ref('');
const importing = ref(false);
const saving = ref(false);
const owner = trackSessionOwner(() => {
  classrooms.value = [];
  classroomIds.value = [];
  closeEditor();
});
const selectedClassroom = computed(() => classroomIds.value.length === 1
  ? classrooms.value.find(item => item.id === classroomIds.value[0])
  : null);
const parsedAccounts = computed(() => parseClassroomUsernames(editor.value?.usernames ?? ''));
const canSave = computed(() => Boolean(editor.value?.name.trim()));

function normalizeClassroom(classroom) {
  const id = normalizeScoringId(classroom?.id);
  if (!id || !Array.isArray(classroom.members)) throw new Error('班级名单返回格式异常');
  const members = classroom.members.map(member => {
    const memberId = normalizeScoringId(member?.id);
    if (!memberId || typeof member.username !== 'string') throw new Error('学生信息返回格式异常');
    return { ...member, id: memberId };
  });
  return { ...classroom, id, members };
}

async function loadClassrooms() {
  if (loading.value || !owner.isCurrent()) return;
  loading.value = true;
  loadError.value = '';
  try {
    const { data } = await getClassrooms(owner.isCurrent);
    if (!owner.isCurrent()) return;
    if (!Array.isArray(data)) throw new Error('班级名单返回格式异常');
    classrooms.value = data.map(normalizeClassroom);
  } catch (error) {
    if (owner.isCurrent()) loadError.value = error?.message || '加载班级失败，请重试';
  } finally {
    loading.value = false;
  }
}

function openEditor(classroom) {
  if (!owner.isCurrent()) return;
  editorError.value = '';
  editor.value = {
    id: classroom?.id,
    name: classroom?.name ?? '',
    usernames: classroom?.members.map(member => member.username).join('\n') ?? '',
    hasHeader: false,
  };
}

function closeEditor() {
  editor.value = null;
  editorError.value = '';
  importing.value = false;
}

async function importExcel(event) {
  const [file] = event.target.files;
  event.target.value = '';
  const target = editor.value;
  if (!file || !target || !owner.isCurrent()) return;
  if (!/\.xlsx?$/i.test(file.name)) {
    editorError.value = '请选择 .xlsx 或 .xls 文件';
    return;
  }
  const { hasHeader } = target;
  importing.value = true;
  editorError.value = '';
  try {
    const [xlsx, buffer] = await Promise.all([import('xlsx'), file.arrayBuffer()]);
    if (!owner.isCurrent() || editor.value !== target) return;
    const workbook = xlsx.read(buffer);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const accounts = parseClassroomSheet(sheet, xlsx.utils, { hasHeader });
    if (!accounts.length) throw new Error('这个工作表没有可以导入的账号');
    target.usernames = accounts.join('\n');
  } catch (error) {
    if (owner.isCurrent() && editor.value === target) editorError.value = error?.message || '读取 Excel 失败';
  } finally {
    if (editor.value === target) importing.value = false;
  }
}

async function saveRoster() {
  if (props.disabled || saving.value || importing.value || !canSave.value || !owner.isCurrent()) return;
  const target = editor.value;
  if (hasDuplicateNames(parsedAccounts.value)) {
    editorError.value = '账号不能重复，请核对后再保存';
    return;
  }
  if (parsedAccounts.value.some(account => account.length > 50)) {
    editorError.value = '账号最多 50 个字符，请核对后再保存';
    return;
  }
  const payload = { name: target.name.trim(), usernames: [...parsedAccounts.value] };
  saving.value = true;
  editorError.value = '';
  try {
    const { data } = target.id
      ? await updateClassroom(target.id, payload, owner.isCurrent)
      : await createClassroom(payload, owner.isCurrent);
    if (!owner.isCurrent() || editor.value !== target) return;
    const classroom = normalizeClassroom(data);
    classrooms.value = target.id
      ? classrooms.value.map(item => item.id === target.id ? classroom : item)
      : [...classrooms.value, classroom];
    if (!classroomIds.value.includes(classroom.id)) classroomIds.value = [...classroomIds.value, classroom.id];
    closeEditor();
  } catch (error) {
    if (owner.isCurrent() && editor.value === target) editorError.value = error?.message || '保存班级失败';
  } finally {
    saving.value = false;
  }
}

defineExpose({ isEditing: () => Boolean(editor.value) });
onMounted(loadClassrooms);
onBeforeUnmount(() => owner.dispose());
</script>

<style scoped>
.classroom-roster { display: grid; gap: 10px; }
h3, .field-note { margin: 0; }
.classroom-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.classroom-controls .el-select { flex: 1 1 260px; }
.classroom-controls .el-button { margin-left: 0; }
.field-note { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.roster-editor {
  display: grid;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
}
.account-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 120px;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}
.account-preview li {
  padding: 2px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
