<template>
  <div class="classroom-project-form">
    <ClassroomRosterPanel ref="rosterRef" v-model:classrooms="classrooms" v-model:classroom-ids="draft.classroomIds"
      :disabled="disabled" />

    <section aria-labelledby="classroom-teams-title" class="classroom-section">
      <h3 id="classroom-teams-title">作品分组</h3>
      <div v-for="(team, index) in draft.teams" :key="team.key" class="field-row">
        <el-input v-model="team.name" :aria-label="`第 ${index + 1} 个作品组名称`" maxlength="100"
          :disabled="disabled" />
        <el-button :disabled="disabled || draft.teams.length < 2" :aria-label="`移除第 ${index + 1} 个作品组`"
          @click="removeTeam(team.key)">移除</el-button>
      </div>
      <el-button :disabled="disabled || draft.teams.length >= CLASSROOM_PROJECT_LIMITS.teams" class="section-action"
        @click="addTeam">添加作品组</el-button>

      <template v-if="prepared.members.length">
        <p class="field-note" aria-live="polite">已分组 {{ prepared.members.length - prepared.unassigned }} / {{ prepared.members.length }} 人</p>
        <div class="field-row">
          <el-select v-model="batchMemberIds" multiple collapse-tags collapse-tags-tooltip filterable
            aria-label="选择批量分组的学生" placeholder="选学生进行批量分组" :disabled="disabled">
            <el-option v-for="student in prepared.members" :key="student.id" :value="student.id"
              :label="studentLabel(student)" :disabled="student.available === false" />
          </el-select>
          <el-select v-model="batchTeamKey" aria-label="批量分组目标" placeholder="选择作品组" :disabled="disabled">
            <el-option v-for="team in draft.teams" :key="team.key" :value="team.key" :label="team.name" />
          </el-select>
          <el-button :disabled="disabled || !batchMemberIds.length || batchTeamKey == null" @click="assignBatch">
            分配学生
          </el-button>
        </div>
        <el-input v-if="prepared.members.length > assignmentPageSize" v-model="studentQuery" clearable
          aria-label="查找学生" placeholder="按姓名、账号或班级查找学生" :disabled="disabled" />
        <ul v-if="visibleStudents.length" class="student-assignments" aria-label="学生分组名单">
          <li v-for="student in visibleStudents" :key="student.id" class="field-row">
            <span class="student-name">{{ studentLabel(student) }}</span>
            <span v-if="student.available === false" class="unavailable">账号停用</span>
            <el-select v-else v-model="draft.assignmentByMember[student.id]" clearable
              :aria-label="`选择 ${studentLabel(student)} 的作品组`" placeholder="待分组" :disabled="disabled">
              <el-option v-for="team in draft.teams" :key="team.key" :value="team.key" :label="team.name" />
            </el-select>
          </li>
        </ul>
        <p v-else class="field-note">没有匹配的学生</p>
        <el-pagination v-if="filteredStudents.length > assignmentPageSize" v-model:current-page="assignmentPage"
          :page-size="assignmentPageSize" :total="filteredStudents.length" layout="prev, pager, next"
          aria-label="学生分组分页" :disabled="disabled" />
      </template>
    </section>

    <section aria-labelledby="classroom-scoring-title" class="classroom-section">
      <h3 id="classroom-scoring-title">评分方式</h3>
      <el-radio-group v-model="draft.scoringMode" aria-labelledby="classroom-scoring-title" :disabled="disabled">
        <el-radio value="TEACHER">教师评分</el-radio>
        <el-radio value="PEER">学生互评</el-radio>
        <el-radio value="BOTH">两种都用</el-radio>
      </el-radio-group>
      <p v-if="draft.scoringMode" class="field-note">{{ scoringModeHelp[draft.scoringMode] }}</p>
      <label for="classroom-guest-accounts">嘉宾账号（可选）</label>
      <el-input id="classroom-guest-accounts" v-model="draft.guestInput" type="textarea" :rows="2"
        :disabled="disabled" placeholder="每行一个已注册的嘉宾账号，发布时核对" />
      <p class="field-note">每行按原样匹配账号，请核对首尾空格。</p>
    </section>

    <section v-if="draft.scoringMode && prepared.members.length" aria-labelledby="classroom-preview-title"
      class="classroom-section">
      <h3 id="classroom-preview-title">评分预览</h3>
      <p class="field-note">按分配和嘉宾名单估算。报告排名默认需要至少 {{ DEFAULT_RANK_MIN_SCORES }} 份有效评分。</p>
      <ul class="team-preview">
        <li v-for="(team, index) in prepared.teams" :key="team.key">
          <strong>{{ team.name || `第 ${index + 1} 组` }}</strong>
          <span>{{ team.memberIds.length }} 名组员 · 预计 {{ team.expectedScores }} 份评分</span>
          <span v-if="team.expectedScores < DEFAULT_RANK_MIN_SCORES" class="unavailable">低于默认排名门槛</span>
        </li>
      </ul>
    </section>

    <div v-if="validationErrors.length" class="validation-errors" role="alert">
      <p>发布前请核对</p>
      <ul>
        <li v-for="error in validationErrors" :key="error">{{ error }}</li>
      </ul>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import ClassroomRosterPanel from './ClassroomRosterPanel.vue';
import {
  CLASSROOM_PROJECT_LIMITS, DEFAULT_RANK_MIN_SCORES, prepareClassroomProject, selectClassroomMembers,
} from '@/domain/classroomProject';
import { useUserStore } from '@/stores/modules/userStore';

defineProps({ disabled: Boolean });

const scoringModeHelp = {
  TEACHER: '教师和受邀嘉宾可评分。',
  PEER: '学生用已有账号评价本组以外的作品，受邀嘉宾也可评分。',
  BOTH: '学生互评和教师确认作业成绩分开进行。请选择「作业配置」开启提交。',
};

const rosterRef = ref(null);
const classrooms = ref([]);
const userStore = useUserStore();
const draft = reactive({
  classroomIds: [],
  teams: [{ key: 1, name: '第 1 组' }],
  assignmentByMember: {},
  scoringMode: '',
  guestInput: '',
});
let nextTeamKey = 2;
const assignmentPageSize = 25;
const assignmentPage = ref(1);
const studentQuery = ref('');
const batchMemberIds = ref([]);
const batchTeamKey = ref(null);
const validateRequested = ref(false);
const prepared = computed(() => prepareClassroomProject(classrooms.value, {
  ...draft,
  teacherUsername: userStore.userInfo?.username,
}));
const validationErrors = computed(() => validateRequested.value ? prepared.value.errors : []);
const filteredStudents = computed(() => {
  const keyword = studentQuery.value.trim().toLowerCase();
  return prepared.value.members.filter(student => studentLabel(student).toLowerCase().includes(keyword));
});
const visibleStudents = computed(() => {
  const offset = (assignmentPage.value - 1) * assignmentPageSize;
  return filteredStudents.value.slice(offset, offset + assignmentPageSize);
});
watch([studentQuery, () => filteredStudents.value.length], () => { assignmentPage.value = 1; });

function studentLabel(student) {
  const name = student.name ? `${student.name}（${student.username}）` : student.username;
  return `${name} · ${student.classrooms.join('、')}`;
}

function addTeam() {
  draft.teams.push({ key: nextTeamKey, name: `第 ${nextTeamKey} 组` });
  nextTeamKey++;
}

function removeTeam(key) {
  draft.teams = draft.teams.filter(team => team.key !== key);
  for (const [id, assignment] of Object.entries(draft.assignmentByMember)) {
    if (assignment === key) delete draft.assignmentByMember[id];
  }
  if (batchTeamKey.value === key) batchTeamKey.value = null;
}

function assignBatch() {
  for (const id of batchMemberIds.value) draft.assignmentByMember[id] = batchTeamKey.value;
  batchMemberIds.value = [];
}

watch([classrooms, () => draft.classroomIds], () => {
  const available = new Set(selectClassroomMembers(classrooms.value, draft.classroomIds).map(({ id }) => id));
  for (const id of Object.keys(draft.assignmentByMember)) {
    if (!available.has(id)) delete draft.assignmentByMember[id];
  }
  batchMemberIds.value = batchMemberIds.value.filter(id => available.has(id));
});

function validate() {
  validateRequested.value = true;
  if (rosterRef.value?.isEditing()) return { payload: null, error: '请先保存班级名单或结束编辑' };
  return { payload: prepared.value.payload, error: prepared.value.errors[0] };
}

defineExpose({ validate });
</script>

<style scoped>
.classroom-project-form { display: grid; gap: 20px; }
.classroom-section { display: grid; gap: 10px; }
.classroom-section h3, .field-note, .validation-errors p { margin: 0; }
.field-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.field-row .el-input, .field-row .el-select { flex: 1 1 140px; }
.field-row .el-button { margin-left: 0; }
.section-action { justify-self: start; }
.field-note { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.student-assignments, .team-preview { list-style: none; padding: 0; margin: 0; }
.student-assignments { max-height: 260px; overflow: auto; }
.student-assignments li, .team-preview li { padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.student-name { flex: 2 1 200px; overflow-wrap: anywhere; }
.team-preview li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.unavailable { color: var(--el-color-warning); }
.validation-errors { color: var(--el-color-danger); }
.validation-errors ul { margin: 4px 0 0; }
</style>
