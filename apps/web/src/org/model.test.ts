import { describe, expect, it } from 'vitest';
import { CATALOGS, LANGUAGES } from '../i18n';
import {
  type Assignment,
  hasReference,
  type OrgUnits,
  ROLE_CODES,
  scopeUnit,
  sortAssignments,
} from './model';

const tree: OrgUnits = {
  companies: [
    {
      id: 'c1',
      code: 'PTDN',
      name: 'PT Demo Nusantara',
      status: 'ACTIVE',
      access: 'reference',
      businessUnits: [],
      branches: [
        {
          id: 'b1',
          code: 'HO',
          name: 'Head Office',
          status: 'ACTIVE',
          isHeadOffice: true,
          access: 'scoped',
          warehouses: [
            {
              id: 'w1',
              code: 'WH-JKT',
              name: 'Gudang Jakarta',
              status: 'ACTIVE',
              sellable: true,
              access: 'scoped',
            },
          ],
        },
      ],
    },
  ],
};

const at = (id: string, role: Assignment['role'], scope: Assignment['scope']): Assignment => ({
  id,
  role,
  scope,
});

describe('organization page model', () => {
  it('names the unit an assignment points at', () => {
    expect(scopeUnit(at('1', 'TO', { level: 'T' }), tree)).toBeNull();
    expect(scopeUnit(at('2', 'CM', { level: 'C', companyId: 'c1' }), tree)).toBe(
      'PTDN · PT Demo Nusantara',
    );
    expect(scopeUnit(at('3', 'CM', { level: 'B', companyId: 'c1', branchId: 'b1' }), tree)).toBe(
      'HO · Head Office',
    );
    expect(
      scopeUnit(
        at('4', 'WH', { level: 'W', companyId: 'c1', branchId: 'b1', warehouseId: 'w1' }),
        tree,
      ),
    ).toBe('WH-JKT · Gudang Jakarta');
    expect(scopeUnit(at('5', 'CM', { level: 'C', companyId: 'gone' }), tree)).toBe('—');
  });

  it('flags trees that contain context-only units', () => {
    expect(hasReference(tree)).toBe(true);
    const scoped: OrgUnits = {
      companies: tree.companies.map((c) => ({ ...c, access: 'scoped' as const })),
    };
    expect(hasReference(scoped)).toBe(false);
  });

  it('sorts roles in catalog order', () => {
    const list = [
      at('a', 'WH', { level: 'W', companyId: 'c1', branchId: 'b1', warehouseId: 'w1' }),
      at('b', 'AUD', { level: 'T' }),
      at('c', 'TO', { level: 'T' }),
    ];
    expect(sortAssignments(list, tree).map((a) => a.role)).toEqual(['TO', 'WH', 'AUD']);
  });

  it('every tenant role has a name in every language', () => {
    for (const lang of LANGUAGES) {
      for (const code of ROLE_CODES) {
        expect(CATALOGS[lang].roles[code], `${lang}.${code}`).toMatch(/\S/);
      }
    }
  });
});
