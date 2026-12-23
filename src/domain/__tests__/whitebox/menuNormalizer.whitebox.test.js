/**
 * 白盒测试 - menuNormalizer.js
 *
 * 覆盖目标：
 * - normalizeMenuType: 所有 if/else 分支 (catalog→dir, dir/menu/button 保留, 其他→menu)
 * - normalizeBool: value 为 true/1/'1' → true, 其他 → false
 * - normalizeRoleCodes: 数组/字符串/null 分支, 去重逻辑
 * - normalizeMenuNode: 递归, 默认值处理
 * - normalizeMenuRecord: 所有字段默认值
 * - cloneMenuTree: 递归克隆
 */
import { describe, expect, it } from 'vitest';
import {
    cloneMenuTree,
    normalizeBool,
    normalizeMenuNode,
    normalizeMenuRecord,
    normalizeMenuType,
    normalizeRoleCodes,
} from '../../menu/menuNormalizer';

describe('[白盒] menuNormalizer.js - 语句与分支覆盖', () => {
    /* ============ normalizeMenuType ============ */
    describe('normalizeMenuType', () => {
        it('分支1: "catalog" → "dir"', () => {
            expect(normalizeMenuType('catalog')).toBe('dir');
        });
        it('分支2: "dir" → "dir"', () => {
            expect(normalizeMenuType('dir')).toBe('dir');
        });
        it('分支3: "menu" → "menu"', () => {
            expect(normalizeMenuType('menu')).toBe('menu');
        });
        it('分支4: "button" → "button"', () => {
            expect(normalizeMenuType('button')).toBe('button');
        });
        it('分支5(else): 其他值 → "menu"', () => {
            expect(normalizeMenuType('')).toBe('menu');
            expect(normalizeMenuType(null)).toBe('menu');
            expect(normalizeMenuType(undefined)).toBe('menu');
            expect(normalizeMenuType('unknown')).toBe('menu');
            expect(normalizeMenuType(0)).toBe('menu');
        });
    });

    /* ============ normalizeBool ============ */
    describe('normalizeBool', () => {
        it('true / 1 / "1" → true', () => {
            expect(normalizeBool(true)).toBe(true);
            expect(normalizeBool(1)).toBe(true);
            expect(normalizeBool('1')).toBe(true);
        });
        it('其他所有值 → false', () => {
            expect(normalizeBool(false)).toBe(false);
            expect(normalizeBool(0)).toBe(false);
            expect(normalizeBool('0')).toBe(false);
            expect(normalizeBool('true')).toBe(false);
            expect(normalizeBool(null)).toBe(false);
            expect(normalizeBool(undefined)).toBe(false);
            expect(normalizeBool('')).toBe(false);
            expect(normalizeBool(2)).toBe(false);
        });
    });

    /* ============ normalizeRoleCodes ============ */
    describe('normalizeRoleCodes', () => {
        it('分支1: 数组输入 → 过滤空值+去重', () => {
            // String(null) → 'null' (非空字符串), 所以 null 会被转为字符串 'null'
            expect(normalizeRoleCodes([' admin', 'admin', '', null])).toEqual(['admin', 'null']);
        });
        it('分支1: 数组 input 去重保留顺序', () => {
            expect(normalizeRoleCodes(['b', 'a', 'b', 'c'])).toEqual(['b', 'a', 'c']);
        });
        it('分支2: 逗号分隔字符串 → 拆分+去重', () => {
            expect(normalizeRoleCodes('admin, user, admin')).toEqual(['admin', 'user']);
        });
        it('分支2: 字符串无逗号 → 单元素数组', () => {
            expect(normalizeRoleCodes('admin')).toEqual(['admin']);
        });
        it('分支3(else): 非数组/字符串 → []', () => {
            expect(normalizeRoleCodes(null)).toEqual([]);
            expect(normalizeRoleCodes(undefined)).toEqual([]);
            expect(normalizeRoleCodes(123)).toEqual([]);
            expect(normalizeRoleCodes({})).toEqual([]);
        });
    });

    /* ============ normalizeMenuNode ============ */
    describe('normalizeMenuNode', () => {
        it('应规范化完整节点', () => {
            const node = {
                id: 1,
                menuType: 'catalog',
                hidden: 1,
                roleCodes: 'admin, user',
                children: [{ id: 2, menuType: 'menu', hidden: false }],
            };
            const result = normalizeMenuNode(node);
            expect(result.menuType).toBe('dir');
            expect(result.hidden).toBe(true);
            expect(result.roleCodes).toEqual(['admin', 'user']);
            expect(result.children).toHaveLength(1);
            expect(result.children[0].menuType).toBe('menu');
        });

        it('isEnabled 默认值为 true', () => {
            expect(normalizeMenuNode({}).isEnabled).toBe(true);
            expect(normalizeMenuNode({ isEnabled: false }).isEnabled).toBe(false);
        });

        it('children 非数组则变为 []', () => {
            expect(normalizeMenuNode({ children: null }).children).toEqual([]);
            expect(normalizeMenuNode({}).children).toEqual([]);
        });

        it('递归规范化子节点', () => {
            const node = {
                children: [
                    { children: [{ id: 3 }] },
                ],
            };
            const result = normalizeMenuNode(node);
            expect(result.children[0].children[0].id).toBe(3);
            expect(result.children[0].children[0].isEnabled).toBe(true);
        });
    });

    /* ============ cloneMenuTree ============ */
    describe('cloneMenuTree', () => {
        it('应深度克隆每个节点', () => {
            const tree = [{ id: 1, menuType: 'catalog', children: [{ id: 2 }] }];
            const cloned = cloneMenuTree(tree);
            expect(cloned).toHaveLength(1);
            expect(cloned[0].menuType).toBe('dir');
            expect(cloned[0]).not.toBe(tree[0]); // 深拷贝
        });
        it('空数组 → []', () => {
            expect(cloneMenuTree([])).toEqual([]);
        });
        it('undefined → []', () => {
            expect(cloneMenuTree()).toEqual([]);
        });
    });

    /* ============ normalizeMenuRecord ============ */
    describe('normalizeMenuRecord', () => {
        it('完整记录规范化', () => {
            const record = {
                parentId: 0,
                menuCode: 'test',
                menuType: 'catalog',
                title: 'Test',
                path: '/test',
                routeName: 'test',
                icon: 'icon',
                hidden: 1,
                componentCode: 'comp',
                sortNum: '5',
                isEnabled: 0,
                roleCodes: ['admin'],
            };
            const result = normalizeMenuRecord(record);
            expect(result.menuType).toBe('dir');
            expect(result.hidden).toBe(true);
            expect(result.isEnabled).toBe(false);
            expect(result.sortNum).toBe(5);
        });

        it('空对象应使用默认值', () => {
            const result = normalizeMenuRecord({});
            expect(result.parentId).toBe(null);
            expect(result.menuCode).toBe('');
            expect(result.menuType).toBe('menu');
            expect(result.title).toBe('');
            expect(result.isEnabled).toBe(true);
            expect(result.roleCodes).toEqual([]);
            expect(result.sortNum).toBe(0);
        });

        it('null 输入使用默认值', () => {
            const result = normalizeMenuRecord(null);
            expect(result.parentId).toBe(null);
            expect(result.isEnabled).toBe(true);
        });
    });
});
