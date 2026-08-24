/**
 * 白盒测试 - menuSql.js
 *
 * 覆盖目标：
 * - escapeSqlValue: 所有数据类型分支 (null/undefined, number, boolean, string含引号)
 * - buildMenuPayload: menuType=dir时删除componentCode, 字段格式化
 * - buildMenuSql: 完整SQL构造, roleCodes为空/非空分支, 事务包裹
 * - extractSqlText: 多种字段名 fallback (fullSql/sql/sqlText/content)
 * - extractSqlMeta: menuCount/generatedAt 字段 fallback
 * - extractSavedMenuSqlMeta: data/payload 字段 fallback
 */
import { describe, expect, it } from 'vitest';
import {
  buildMenuPayload,
  buildMenuSql,
  escapeSqlValue,
  extractSavedMenuSqlMeta,
  extractSqlMeta,
  extractSqlText,
} from '../../menu/menuSql';
import { normalizeMenuType } from '../../menu/menuNormalizer';
import { createDefaultMenuFormModel } from '../../menu/menuConstants';

describe('[白盒] menuSql.js - 语句与分支覆盖', () => {
  /* ============ escapeSqlValue ============ */
  describe('escapeSqlValue', () => {
    it('分支1: null/undefined → "NULL"', () => {
      expect(escapeSqlValue(null)).toBe('NULL');
      expect(escapeSqlValue(undefined)).toBe('NULL');
    });

    it('分支2: 有限数字 → 数字字符串', () => {
      expect(escapeSqlValue(123)).toBe('123');
      expect(escapeSqlValue(0)).toBe('0');
      expect(escapeSqlValue(-5)).toBe('-5');
    });

    it('分支2: 非有限数字(Infinity/NaN) → 走字符串分支', () => {
      // Number.isFinite(Infinity) 为 false
      expect(escapeSqlValue(Infinity)).toBe("'Infinity'");
      expect(escapeSqlValue(NaN)).toBe("'NaN'");
    });

    it('分支3: boolean true → "1", false → "0"', () => {
      expect(escapeSqlValue(true)).toBe('1');
      expect(escapeSqlValue(false)).toBe('0');
    });

    it('分支4(else): 字符串安全转义', () => {
      expect(escapeSqlValue("it's")).toBe("'it''s'");
      expect(escapeSqlValue('hello')).toBe("'hello'");
      expect(escapeSqlValue('')).toBe("''");
    });
  });

  /* ============ buildMenuPayload ============ */
  describe('buildMenuPayload', () => {
    it('dir类型 → 删除 componentCode', () => {
      const form = { ...createDefaultMenuFormModel(), menuType: 'dir', componentCode: 'should-be-deleted' };
      const p = buildMenuPayload(form, normalizeMenuType);
      expect(p.componentCode).toBeUndefined();
    });

    it('menu类型 → 保留 componentCode', () => {
      const form = { ...createDefaultMenuFormModel(), menuType: 'menu', componentCode: 'keep-me' };
      const p = buildMenuPayload(form, normalizeMenuType);
      expect(p.componentCode).toBe('keep-me');
    });

    it('空 roleCodes → []', () => {
      const p = buildMenuPayload({ ...createDefaultMenuFormModel(), roleCodes: null }, normalizeMenuType);
      expect(p.roleCodes).toEqual([]);
    });

    it('空 icon 转为 undefined', () => {
      const p = buildMenuPayload({ ...createDefaultMenuFormModel(), icon: '' }, normalizeMenuType);
      expect(p.icon).toBeUndefined();
    });

    it('hidden 转为布尔值', () => {
      const p1 = buildMenuPayload({ ...createDefaultMenuFormModel(), hidden: true }, normalizeMenuType);
      expect(p1.hidden).toBe(true);
      const p2 = buildMenuPayload({ ...createDefaultMenuFormModel(), hidden: false }, normalizeMenuType);
      expect(p2.hidden).toBe(false);
    });
  });

  /* ============ buildMenuSql ============ */
  describe('buildMenuSql', () => {
    it('有角色 → 生成 role_menu SQL', () => {
      const form = {
        ...createDefaultMenuFormModel(),
        menuCode: 'test', menuType: 'menu', title: 'Test', roleCodes: ['admin'],
      };
      const sql = buildMenuSql(form, normalizeMenuType);
      expect(sql.fullSql).toContain('INSERT INTO `sys_role_menu`');
      expect(sql.payload.menuCode).toBe('test');
    });

    it('无角色 → 不生成 role_menu SQL', () => {
      const form = {
        ...createDefaultMenuFormModel(),
        menuCode: 'test', menuType: 'menu', title: 'Test', roleCodes: [],
      };
      const sql = buildMenuSql(form, normalizeMenuType);
      expect(sql.fullSql).not.toContain('sys_role_menu');
    });

    it('多个角色 → 多条 VALUES', () => {
      const form = {
        ...createDefaultMenuFormModel(),
        menuCode: 'multi', menuType: 'menu', title: 'Multi', roleCodes: ['admin', 'scorer'],
      };
      const sql = buildMenuSql(form, normalizeMenuType);
      // 应包含两条 role_menu VALUES
      const roleMenuSection = sql.roleMenuSql;
      expect(roleMenuSection).toContain("'admin'");
      expect(roleMenuSection).toContain("'scorer'");
    });

    it('SQL 包含事务包裹', () => {
      const form = {
        ...createDefaultMenuFormModel(),
        menuCode: 'tx', menuType: 'menu', title: 'Tx', roleCodes: ['admin'],
      };
      const sql = buildMenuSql(form, normalizeMenuType);
      expect(sql.fullSql).toMatch(/START TRANSACTION/);
      expect(sql.fullSql).toMatch(/COMMIT/);
      expect(sql.fullSql).toMatch(/-- 自动生成的菜单备份 SQL/);
    });
  });

  /* ============ extractSqlText ============ */
  describe('extractSqlText', () => {
    it('fullSql 优先', () => {
      expect(extractSqlText({ data: { fullSql: 'FULL', sql: 'SQL', sqlText: 'TEXT', content: 'CT' } })).toBe('FULL');
    });
    it('sql fallback', () => {
      expect(extractSqlText({ data: { sql: 'SQL' } })).toBe('SQL');
    });
    it('sqlText fallback', () => {
      expect(extractSqlText({ data: { sqlText: 'TEXT' } })).toBe('TEXT');
    });
    it('content fallback', () => {
      expect(extractSqlText({ data: { content: 'CT' } })).toBe('CT');
    });
    it('无匹配 → ""', () => {
      expect(extractSqlText({ data: {} })).toBe('');
      expect(extractSqlText({})).toBe('');
      expect(extractSqlText(null)).toBe('');
    });
  });

  /* ============ extractSqlMeta ============ */
  describe('extractSqlMeta', () => {
    it('menuCount / generatedAt', () => {
      expect(extractSqlMeta({ data: { menuCount: 3, generatedAt: '2026-01-01' } })).toEqual({
        menuCount: 3, generatedAt: '2026-01-01',
      });
    });
    it('total / createTime fallback', () => {
      expect(extractSqlMeta({ data: { total: 5, createTime: '2026-02-01' } })).toEqual({
        menuCount: 5, generatedAt: '2026-02-01',
      });
    });
    it('无数据 → 默认值', () => {
      expect(extractSqlMeta({ data: {} })).toEqual({ menuCount: 0, generatedAt: '' });
      expect(extractSqlMeta({})).toEqual({ menuCount: 0, generatedAt: '' });
    });
  });

  /* ============ extractSavedMenuSqlMeta ============ */
  describe('extractSavedMenuSqlMeta', () => {
    it('data.id 优先于 payload.id', () => {
      const m = extractSavedMenuSqlMeta({ data: { id: 10 } }, { id: 5 });
      expect(m.menuId).toBe(10);
    });
    it('payload.id fallback', () => {
      const m = extractSavedMenuSqlMeta({ data: {} }, { id: 5, menuCode: 'fallback' });
      expect(m.menuId).toBe(5);
      expect(m.menuCode).toBe('fallback');
    });
    it('data.menuCode 优先', () => {
      const m = extractSavedMenuSqlMeta({ data: { menuCode: 'fromData' } }, { menuCode: 'fromPayload' });
      expect(m.menuCode).toBe('fromData');
    });
    it('完全空 → 默认空值', () => {
      const m = extractSavedMenuSqlMeta({}, {});
      expect(m.menuId).toBe('');
      expect(m.menuCode).toBe('');
    });
  });
});
