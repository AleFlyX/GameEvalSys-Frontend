import { normalizeScoringId } from '@/utils/scoringStandard';

export const DEFAULT_RANK_MIN_SCORES = 3;
export const CLASSROOM_PROJECT_LIMITS = Object.freeze({ classrooms: 20, teams: 100, students: 1000, guests: 30 });

const SCORING_MODES = new Set(['TEACHER', 'PEER', 'BOTH']);
const ACCOUNT_HEADERS = new Set(['账号', '用户名', '学号', 'username', 'account']);
const ACCOUNT_SEPARATOR = /[\r\n,，;；]+/;
const MISSING_ACCOUNT_HEADER = '首行未找到账号列，请使用支持的表头，或取消「首行是表头」';

export function parseClassroomUsernames(input) {
  return input.split(ACCOUNT_SEPARATOR).map(value => value.trim()).filter(Boolean);
}

const hasFormula = cell => Boolean(cell.f || cell.F);

function readAccountCell(cell, utils) {
  if (hasFormula(cell)) throw new Error('Excel 账号列含公式，请复制结果为文本后重新导入');
  if ((cell.t === 's' || cell.t === 'str') && typeof cell.v === 'string') {
    const account = cell.v.trim();
    if (!ACCOUNT_SEPARATOR.test(account)) return account;
    throw new Error('Excel 账号单元格含分隔符，请核对后重新导入');
  }

  // Excel 的数值输入最多保留 15 位有效数字，超过该长度的账号须使用文本。
  if (cell.t === 'n' && Number.isSafeInteger(cell.v) && Math.abs(cell.v) < 10 ** 15) {
    const displayed = utils.format_cell(cell).trim();
    if (/^-?\d+$/.test(displayed) && displayed.replace(/^(-?)0+(?=\d)/, '$1') === String(cell.v)) {
      return displayed;
    }
  }
  throw new Error('请将 Excel 账号列设为文本格式，并核对账号后重新导入');
}

export function parseClassroomSheet(sheet, utils, { hasHeader = false } = {}) {
  if (!sheet?.['!ref']) {
    if (hasHeader) throw new Error(MISSING_ACCOUNT_HEADER);
    return [];
  }
  const cells = Object.entries(sheet)
    .filter(([address, cell]) => !address.startsWith('!') && (hasFormula(cell) || (cell.v != null && cell.v !== '')))
    .map(([address, cell]) => ({ ...utils.decode_cell(address), cell }))
    .sort((a, b) => a.r - b.r || a.c - b.c);
  const firstRow = cells[0]?.r;
  const heading = hasHeader ? cells.find(({ r, cell }) => r === firstRow
    && typeof cell.v === 'string' && ACCOUNT_HEADERS.has(cell.v.trim().toLowerCase())) : null;
  if (hasHeader && !heading) throw new Error(MISSING_ACCOUNT_HEADER);
  if (heading && hasFormula(heading.cell)) throw new Error('Excel 账号列表头含公式，请将表头改为文本');

  const accountColumn = heading?.c ?? utils.decode_range(sheet['!ref']).s.c;
  return cells.filter(({ r, c }) => c === accountColumn && (!heading || r !== firstRow))
    .map(({ cell }) => readAccountCell(cell, utils))
    .filter(Boolean);
}

export function selectClassroomMembers(classrooms, classroomIds) {
  const selected = new Set(classroomIds);
  const members = new Map();
  for (const classroom of classrooms) {
    if (!selected.has(normalizeScoringId(classroom.id))) continue;
    for (const student of classroom.members) {
      const id = normalizeScoringId(student.id);
      if (!id) continue;
      const member = members.get(id);
      if (member) member.classrooms.push(classroom.name);
      else members.set(id, { ...student, id, classrooms: [classroom.name] });
    }
  }
  return [...members.values()];
}

export function hasDuplicateNames(values) {
  return new Set(values).size !== values.length;
}

export function prepareClassroomProject(classrooms, draft) {
  const { classroomIds, assignmentByMember, scoringMode, guestInput } = draft;
  const members = selectClassroomMembers(classrooms, classroomIds);
  const knownClasses = new Set(classrooms.map(({ id }) => normalizeScoringId(id)));
  const guestUsernames = parseClassroomUsernames(guestInput);
  const selectedUsernames = new Set(members.map(member => member.username));
  const usesPeerScoring = scoringMode === 'PEER' || scoringMode === 'BOTH';
  const teams = draft.teams.map(({ name, key }) => ({ key, name: name.trim(), memberIds: [] }));
  const teamsByKey = new Map(teams.map(team => [team.key, team]));
  let unassigned = 0;
  for (const member of members) {
    const team = teamsByKey.get(assignmentByMember[member.id]);
    if (team) team.memberIds.push(member.id);
    else unassigned++;
  }

  const errors = [];
  if (!classroomIds.length) errors.push('请选择至少一个班级');
  if (classroomIds.length > CLASSROOM_PROJECT_LIMITS.classrooms) errors.push('每个项目最多选择 20 个班级');
  if (classroomIds.some(id => !id || !knownClasses.has(id))) errors.push('班级名单已变化，请重新选择');
  if (classroomIds.length && !members.length) errors.push('所选班级没有学生');
  if (members.length > CLASSROOM_PROJECT_LIMITS.students) errors.push('每个项目最多选择 1000 名学生');
  if (members.some(({ available }) => available === false)) errors.push('名单含停用账号，请编辑班级名单后再发布');
  if (!SCORING_MODES.has(scoringMode)) errors.push('请选择评分方式');
  if (teams.length < (usesPeerScoring ? 2 : 1)) {
    errors.push(usesPeerScoring ? '学生互评至少需要两个作品组' : '至少添加一个作品组');
  }
  if (teams.length > CLASSROOM_PROJECT_LIMITS.teams) errors.push('每个项目最多创建 100 个作品组');
  if (teams.some(({ name }) => !name)) errors.push('请填写所有作品组名称');
  if (teams.some(({ name }) => name.length > 100)) errors.push('作品组名称最多 100 个字符');
  if (hasDuplicateNames(teams.map(({ name }) => name).filter(Boolean))) errors.push('作品组名称不能重复');
  if (unassigned) errors.push(`还有 ${unassigned} 名学生未分组`);
  if (teams.some(({ memberIds }) => !memberIds.length)) errors.push('每个作品组至少需要一名学生');
  if (guestUsernames.some(username => selectedUsernames.has(username))) {
    errors.push('班级学生已在项目名单中，请从嘉宾名单移除');
  }
  if (guestUsernames.includes(draft.teacherUsername)) errors.push('请从嘉宾名单中移除当前教师账号');
  if (hasDuplicateNames(guestUsernames)) errors.push('嘉宾账号不能重复');
  if (guestUsernames.length > CLASSROOM_PROJECT_LIMITS.guests) errors.push('每个项目最多邀请 30 位嘉宾');
  if (guestUsernames.some(username => username.length > 100)) errors.push('嘉宾账号最多 100 个字符');

  return {
    members,
    unassigned,
    teams: teams.map(team => ({
      ...team,
      expectedScores: SCORING_MODES.has(scoringMode)
        ? (usesPeerScoring ? members.length - team.memberIds.length : 1) + guestUsernames.length
        : null,
    })),
    errors,
    payload: errors.length ? null : {
      classroomIds,
      teams: teams.map(({ name, memberIds }) => ({ name, memberIds })),
      scoringMode,
      guestUsernames,
    },
  };
}

export function buildClassroomProjectRequest(formData, participation) {
  const project = { ...formData };
  delete project.groupIds;
  delete project.scorerIds;
  delete project.reviewerGroupId;
  return { project, ...participation };
}
