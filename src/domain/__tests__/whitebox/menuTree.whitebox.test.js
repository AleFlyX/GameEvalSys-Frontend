/**
 * 白盒测试 - menuTree.js
 *
 * 覆盖目标：
 * - flattenMenus: 递归, depth 缩进, blockedParentIds, 空节点, disabled 标记
 * - collectDescendantIds: 路径覆盖 - 找到/未找到/递归搜索/无children
 * - flattenRenderedMenus: expandedMenuIds 控制递归, depth 递增
 * - collectBranchExpandableIds: 有children收集/无children跳过, 递归
 * - applyStatusFilter: isEnabled/hidden 过滤组合, 子节点穿透
 * - applyKeywordFilter: 多字段搜索, 大小写不敏感, 父节点命中保留children
 */
import { describe, expect, it } from 'vitest';
import {
    applyKeywordFilter,
    applyStatusFilter,
    collectBranchExpandableIds,
    collectDescendantIds,
    flattenMenus,
    flattenRenderedMenus,
} from '../../menu/menuTree';

describe('[白盒] menuTree.js - 语句与路径覆盖', () => {
    /* ============ flattenMenus ============ */
    describe('flattenMenus', () => {
        it('扁平化带深度缩进', () => {
            const tree = [
                { id: 1, title: 'root', children: [{ id: 2, title: 'child', children: [] }] },
            ];
            const result = flattenMenus(tree);
            expect(result).toHaveLength(2);
            expect(result[0].label).toContain('root');
            expect(result[1].label).toContain('　child');
        });

        it('disabled 标记 - blockedParentIds', () => {
            const tree = [
                { id: 1, title: 'parent', children: [{ id: 2, title: 'child' }] },
            ];
            const result = flattenMenus(tree, 0, [], new Set([1]));
            expect(result[0].disabled).toBe(true);
            expect(result[1].disabled).toBe(false);
        });

        it('空树 → []', () => {
            expect(flattenMenus([])).toEqual([]);
            expect(flattenMenus()).toEqual([]);
        });

        it('title/menuCode/id 降级显示', () => {
            const tree = [
                { id: 1 },
                { id: 2, menuCode: 'codeOnly' },
            ];
            const result = flattenMenus(tree);
            expect(result[0].label).toContain('菜单 1');
            expect(result[1].label).toContain('codeOnly');
        });
    });

    /* ============ collectDescendantIds ============ */
    describe('collectDescendantIds', () => {
        const tree = [
            {
                id: 1, children: [
                    { id: 2, children: [{ id: 3, children: [] }] },
                    { id: 4, children: [] },
                ],
            },
        ];

        it('路径1: 找到 targetId 并递归收集所有后代', () => {
            expect(collectDescendantIds(tree, 1)).toEqual([2, 3, 4]);
        });

        it('路径2: targetId 不存在 → []', () => {
            expect(collectDescendantIds(tree, 999)).toEqual([]);
        });

        it('路径3: targetId 无 children → []', () => {
            expect(collectDescendantIds(tree, 4)).toEqual([]);
        });

        it('路径4: 空输入 → []', () => {
            expect(collectDescendantIds([], 1)).toEqual([]);
            // null 传入会导致迭代错误，因为默认值只在 undefined 时生效
            // 此处只测试空数组情况
        });

        it('路径5: 多层嵌套未找到', () => {
            const deep = [{ id: 1, children: [{ id: 2, children: [] }] }];
            expect(collectDescendantIds(deep, 3)).toEqual([]);
        });
    });

    /* ============ flattenRenderedMenus ============ */
    describe('flattenRenderedMenus', () => {
        it('expandedMenuIds 控制递归', () => {
            const tree = [
                {
                    id: 1, title: 'root',
                    children: [
                        { id: 2, title: 'child', children: [{ id: 3, title: 'grandchild', children: [] }] },
                    ],
                },
            ];
            // 只展开了 root, child 未展开
            const result = flattenRenderedMenus(tree, new Set([1]));
            expect(result).toHaveLength(2);
            expect(result[0].id).toBe(1);
            expect(result[0].depth).toBe(0);
            expect(result[1].id).toBe(2);
            expect(result[1].depth).toBe(1);
            expect(result[1].hasChildren).toBe(true);
        });

        it('全部展开', () => {
            const tree = [
                { id: 1, title: 'a', children: [{ id: 2, title: 'b', children: [] }] },
            ];
            const result = flattenRenderedMenus(tree, new Set([1, 2]));
            expect(result).toHaveLength(2);
        });

        it('空输入 → []', () => {
            expect(flattenRenderedMenus([], new Set())).toEqual([]);
            expect(flattenRenderedMenus()).toEqual([]);
        });
    });

    /* ============ collectBranchExpandableIds ============ */
    describe('collectBranchExpandableIds', () => {
        it('收集有 children 的节点 ID', () => {
            const tree = [
                { id: 1, children: [{ id: 2, children: [] }] },
                { id: 3, children: [] },
            ];
            expect(collectBranchExpandableIds(tree)).toEqual([1]);
        });

        it('多层嵌套递归收集', () => {
            const tree = [
                { id: 1, children: [{ id: 2, children: [{ id: 3, children: [] }] }] },
            ];
            expect(collectBranchExpandableIds(tree)).toEqual([1, 2]);
        });

        it('空输入 → []', () => {
            expect(collectBranchExpandableIds([])).toEqual([]);
            expect(collectBranchExpandableIds()).toEqual([]);
        });
    });

    /* ============ applyStatusFilter ============ */
    describe('applyStatusFilter', () => {
        const tree = [
            {
                id: 1, title: 'root', isEnabled: true, hidden: false,
                children: [
                    { id: 2, title: 'child1', isEnabled: false, hidden: false, children: [] },
                    { id: 3, title: 'child2', isEnabled: true, hidden: true, children: [] },
                ],
            },
        ];

        it('不过滤 → 全部保留', () => {
            const result = applyStatusFilter(tree, { isEnabled: '', hidden: '' });
            expect(result).toHaveLength(1);
            expect(result[0].children).toHaveLength(2);
        });

        it('过滤 isEnabled = true', () => {
            const result = applyStatusFilter(tree, { isEnabled: true, hidden: '' });
            expect(result).toHaveLength(1);
            expect(result[0].children).toHaveLength(1);
            expect(result[0].children[0].id).toBe(3);
        });

        it('过滤 hidden = true', () => {
            const result = applyStatusFilter(tree, { isEnabled: '', hidden: true });
            expect(result).toHaveLength(1);
            expect(result[0].children).toHaveLength(1);
            expect(result[0].children[0].id).toBe(3);
        });

        it('父节点不匹配但子节点匹配 → 保留父节点+匹配子节点', () => {
            // 父节点 isEnabled = true, 过滤 isEnabled = false
            const result = applyStatusFilter(tree, { isEnabled: false, hidden: '' });
            expect(result).toHaveLength(1);
            expect(result[0].children).toHaveLength(1);
            expect(result[0].children[0].id).toBe(2);
        });

        it('空输入 → []', () => {
            expect(applyStatusFilter([], {})).toEqual([]);
            expect(applyStatusFilter()).toEqual([]);
        });
    });

    /* ============ applyKeywordFilter ============ */
    describe('applyKeywordFilter', () => {
        const tree = [
            {
                id: 1, title: '项目管理', menuCode: 'projectMgmt',
                children: [
                    { id: 2, title: '创建项目', path: '/project/create', children: [] },
                    { id: 3, title: '评分管理', routeName: 'scoringMgmt', children: [] },
                    { id: 4, title: '其他', icon: 'el-icon-setting', children: [] },
                ],
            },
        ];

        it('空关键词 → 原样返回', () => {
            expect(applyKeywordFilter(tree, '')).toEqual(tree);
            expect(applyKeywordFilter(tree, '  ')).toEqual(tree);
        });

        it('在 title 中匹配', () => {
            const result = applyKeywordFilter(tree, '项目');
            expect(result).toHaveLength(1);
            expect(result[0].id).toBe(1);
            // 父节点命中了，所以 children 全部保留
            expect(result[0].children).toHaveLength(3);
        });

        it('在子节点 title 中匹配', () => {
            const result = applyKeywordFilter(tree, '创建');
            expect(result).toHaveLength(1);
            expect(result[0].children).toHaveLength(1);
            expect(result[0].children[0].id).toBe(2);
        });

        it('在 routeName 中匹配', () => {
            const result = applyKeywordFilter(tree, 'scoringMgmt');
            expect(result).toHaveLength(1);
            expect(result[0].children).toHaveLength(1);
        });

        it('在 roleCodes 中匹配', () => {
            const treeWithRoles = [
                {
                    id: 1, title: 'Admin', roleCodes: ['super_admin', 'admin'],
                    children: [{ id: 2, title: 'User', roleCodes: ['normal'], children: [] }],
                },
            ];
            const result = applyKeywordFilter(treeWithRoles, 'admin');
            expect(result).toHaveLength(1);
            expect(result[0].id).toBe(1);
        });

        it('大小写不敏感', () => {
            const result = applyKeywordFilter(tree, 'PROJECT');
            expect(result).toHaveLength(1);
        });

        it('无匹配 → []', () => {
            const result = applyKeywordFilter(tree, 'zzzznotfound');
            expect(result).toEqual([]);
        });

        it('空输入 → []', () => {
            expect(applyKeywordFilter([], 'test')).toEqual([]);
            expect(applyKeywordFilter()).toEqual([]);
        });
    });
});
