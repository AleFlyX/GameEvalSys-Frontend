import { describe, expect, it } from 'vitest';
import { read, utils, write } from 'xlsx';
import {
  buildClassroomProjectRequest,
  parseClassroomSheet,
  parseClassroomUsernames,
  prepareClassroomProject,
} from '@/domain/classroomProject';

const first = '9007199254740992';
const second = '9007199254740993';
const withHeader = { hasHeader: true };
const classrooms = [
  { id: '91', name: '游戏一班', members: [{ id: first, username: 'stu1' }, { id: second, username: 'stu2' }] },
  { id: '92', name: '游戏二班', members: [{ id: first, username: 'stu1' }, { id: '3', username: 'stu3' }] },
];

const draft = {
  classroomIds: ['91', '92'],
  teams: [{ key: 1, name: '甲组' }, { key: 2, name: '乙组' }],
  assignmentByMember: { [first]: 1, [second]: 1, 3: 2 },
  scoringMode: 'PEER',
  guestInput: 'guest01\n',
};

describe('班级项目发布准备', () => {
  it('合并跨班重复学生，保留相邻长 ID 并计算不足三份的作品组', () => {
    const prepared = prepareClassroomProject(classrooms, draft);
    expect(prepared.errors).toEqual([]);
    expect(prepared.members.map(({ id }) => id)).toEqual([first, second, '3']);
    expect(prepared.teams.map(({ name, memberIds, expectedScores }) => [name, memberIds, expectedScores]))
      .toEqual([['甲组', [first, second], 2], ['乙组', ['3'], 3]]);
    expect(prepared.payload).toEqual({
      classroomIds: ['91', '92'],
      teams: [{ name: '甲组', memberIds: [first, second] }, { name: '乙组', memberIds: ['3'] }],
      scoringMode: 'PEER',
      guestUsernames: ['guest01'],
    });
  });

  it('两种评分并行时，教师作业成绩不进入互评票数', () => {
    const both = prepareClassroomProject(classrooms, { ...draft, scoringMode: 'BOTH' });
    const teacher = prepareClassroomProject(classrooms, { ...draft, scoringMode: 'TEACHER' });
    expect(both.teams.map(({ expectedScores }) => expectedScores)).toEqual([2, 3]);
    expect(teacher.teams.map(({ expectedScores }) => expectedScores)).toEqual([2, 2]);
  });

  it('阻止漏分组、重名作品组及学生重复作为嘉宾提交', () => {
    const prepared = prepareClassroomProject(classrooms, {
      ...draft,
      teams: [{ key: 1, name: '甲组' }, { key: 2, name: ' 甲组 ' }],
      assignmentByMember: { [first]: 1, [second]: 1 },
      guestInput: 'stu1\nguest01\nguest01',
    });
    expect(prepared.errors).toEqual(expect.arrayContaining([
      '作品组名称不能重复',
      '还有 1 名学生未分组',
      '班级学生已在项目名单中，请从嘉宾名单移除',
      '嘉宾账号不能重复',
    ]));
    expect(prepared.payload).toBeNull();
  });

  it('发布请求沿用项目配置，不夹带旧评审团和项目组选项', () => {
    const prepared = prepareClassroomProject(classrooms, draft);
    expect(buildClassroomProjectRequest({
      name: '联合答辩',
      standardId: first,
      allowSubmission: true,
      groupIds: ['200'],
      reviewerGroupId: '91',
      scorerIds: ['2'],
    }, prepared.payload)).toEqual({
      project: { name: '联合答辩', standardId: first, allowSubmission: true },
      ...prepared.payload,
    });
  });

  it('停用学生与项目发布者都不会被错误加入评分范围', () => {
    const changedClassrooms = classrooms.map(({ members, ...classroom }) => ({
      ...classroom,
      members: members.map(member => ({ ...member, available: member.id !== second })),
    }));
    const prepared = prepareClassroomProject(changedClassrooms, {
      ...draft, teacherUsername: 'exactTeacher', guestInput: 'exactTeacher',
    });
    expect(prepared.errors).toEqual([
      '名单含停用账号，请编辑班级名单后再发布',
      '请从嘉宾名单中移除当前教师账号',
    ]);
    expect(prepared.payload).toBeNull();
  });

  it('嘉宾原样匹配，首尾空白不同的账号不会和教师、学生或其他嘉宾混为一人', () => {
    const prepared = prepareClassroomProject(classrooms, {
      ...draft,
      teacherUsername: ' coach',
      guestInput: 'coach\r\n stu1\n guest01\t\nguest01\t',
    });

    expect(prepared.errors).toEqual([]);
    expect(prepared.payload.guestUsernames).toEqual(['coach', ' stu1', ' guest01\t', 'guest01\t']);
  });

  it('拒绝重复填写含空格的当前教师账号', () => {
    const prepared = prepareClassroomProject(classrooms, {
      ...draft, teacherUsername: ' coach ', guestInput: ' coach \n coach ',
    });

    expect(prepared.errors).toEqual(['请从嘉宾名单中移除当前教师账号', '嘉宾账号不能重复']);
    expect(prepared.payload).toBeNull();
  });

  it('粘贴名单以换行分隔并按原值读取每个非空账号', () => {
    expect(parseClassroomUsernames(' 00001\r\nStU2，tag；group\n\t \r\n00001 '))
      .toEqual([' 00001', 'StU2，tag；group', '00001 ']);
  });

  it('保留账号拼写及前导零，拒绝已舍入的 Excel 数字账号', () => {
    expect(parseClassroomUsernames('00001\r\nStU2\n00001')).toEqual(['00001', 'StU2', '00001']);
    const sheet = utils.aoa_to_sheet([['姓名', '账号'], ['测试同学', '00012'], [], ['测试同学乙', 32]]);
    expect(parseClassroomSheet(sheet, utils, withHeader)).toEqual(['00012', '32']);
    expect(parseClassroomSheet(utils.aoa_to_sheet([['0001'], [32]]), utils)).toEqual(['0001', '32']);
    expect(() => parseClassroomSheet(utils.aoa_to_sheet([['账号'], [9007199254740992]]), utils, withHeader)).toThrow('文本格式');
    expect(() => parseClassroomSheet(utils.aoa_to_sheet([['账号'], [1234567890123456]]), utils, withHeader)).toThrow('文本格式');
  });

  it.each(['xlsx', 'xls'])('导入同一张真实 %s 表内显示为 000123 和 123 的两个账号', bookType => {
    const sheet = utils.aoa_to_sheet([['姓名', '账号'], ['测试同学甲', 123], ['测试同学乙', 123]]);
    sheet.B2.z = '000000';
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, sheet, '班级');
    const imported = read(write(workbook, { type: 'array', bookType })).Sheets.班级;

    expect(imported.B2.v).toBe(123);
    expect(imported.B2.w).toBe('000123');
    expect(parseClassroomSheet(imported, utils, withHeader)).toEqual(['000123', '123']);
  });

  it('导入真实工作簿并回填编辑框时保留账号首尾空白及标点', () => {
    const sheet = utils.aoa_to_sheet([['姓名', '账号'], ['甲', ' 00012'], ['乙', '00012 '], ['丙', 'stu,2;tag'], ['丁', ' \t']]);
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, sheet, '班级');
    const imported = read(write(workbook, { type: 'array', bookType: 'xlsx' })).Sheets.班级;

    expect(parseClassroomUsernames(parseClassroomSheet(imported, utils, withHeader).join('\n')))
      .toEqual([' 00012', '00012 ', 'stu,2;tag']);
  });

  it('拒绝含换行的非空账号单元格，以免回填时拆成多个账号', () => {
    const sheet = utils.aoa_to_sheet([['账号'], ['\r\nstu2']]);
    expect(() => parseClassroomSheet(sheet, utils, withHeader)).toThrow('含换行');
  });

  it.each(['account', 'username', '账号'])('无表头工作簿保留首行账号 %s', account => {
    const sheet = utils.aoa_to_sheet([[account], ['00012']]);
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, sheet, '班级');
    const imported = read(write(workbook, { type: 'array', bookType: 'xlsx' })).Sheets.班级;

    expect(parseClassroomSheet(imported, utils)).toEqual([account, '00012']);
    expect(parseClassroomSheet(imported, utils, withHeader)).toEqual(['00012']);
  });

  it('勾选表头时找不到支持的账号列表头就报错', () => {
    const sheet = utils.aoa_to_sheet([['学生标识'], ['00012']]);
    expect(() => parseClassroomSheet(sheet, utils, withHeader)).toThrow('首行未找到账号列');
    expect(parseClassroomSheet(sheet, utils)).toEqual(['学生标识', '00012']);
  });

  it('拒绝账号公式，忽略其他列的公式', () => {
    const sheet = utils.aoa_to_sheet([['姓名', '账号'], ['测试同学', '00012']]);
    sheet.A2.f = '"测试同学"';
    expect(parseClassroomSheet(sheet, utils, withHeader)).toEqual(['00012']);
    sheet.B2.f = 'TEXT(12,"00000")';
    expect(() => parseClassroomSheet(sheet, utils, withHeader)).toThrow('含公式');
  });

  it.each(['0.00', 'yyyy-mm-dd', '0.0E+00', '#,##0', '0" "'])('拒绝被 %s 格式改变的数值账号', format => {
    const sheet = utils.aoa_to_sheet([['账号'], [1234]]);
    sheet.A2.z = format;
    expect(() => parseClassroomSheet(sheet, utils, withHeader)).toThrow('文本格式');
  });
});
