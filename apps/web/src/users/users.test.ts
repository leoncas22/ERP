import { describe, expect, it, vi } from 'vitest';
import type { OrgUnits } from '../org/model';
import {
  adjustRow,
  fromRow,
  memberActions,
  takeInvitationToken,
  toRow,
  unitOptions,
} from './users';

const unit = (id: string, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') => ({
  id,
  code: id.toUpperCase(),
  name: `Unit ${id}`,
  status,
});
const wh = (id: string, status?: 'ACTIVE' | 'INACTIVE') => ({
  ...unit(id, status),
  sellable: true,
  access: 'scoped' as const,
});
const tree: OrgUnits = {
  companies: [
    {
      ...unit('co'),
      access: 'scoped',
      businessUnits: [unit('bu')],
      branches: [
        {
          ...unit('ho'),
          isHeadOffice: true,
          access: 'scoped',
          warehouses: [wh('w0', 'INACTIVE'), wh('w1')],
        },
      ],
    },
  ],
};

describe('user administration helpers', () => {
  it('converts between API roles and editor rows', () => {
    for (const r of [
      { role: 'TA', scope: { level: 'T' } },
      { role: 'FIN', scope: { level: 'C', companyId: 'co' } },
      { role: 'WH', scope: { level: 'W', warehouseId: 'w1' } },
    ] as const) {
      expect(fromRow(toRow(r))).toEqual(r);
    }
  });

  it('offers units with their path, and never a business unit (US-IAM-02 AC2)', () => {
    expect(unitOptions(tree, 'T')).toEqual([]);
    expect(unitOptions(tree, 'W').map((o) => [o.label, o.inactive])).toEqual([
      ['CO / HO / W0 · Unit w0', true],
      ['CO / HO / W1 · Unit w1', false],
    ]);
    const all = (['C', 'B', 'W'] as const).flatMap((l) => unitOptions(tree, l));
    expect(all.map((o) => o.value)).not.toContain('bu');
  });

  it('a changed role keeps a valid scope or takes the first active unit', () => {
    expect(adjustRow({ role: 'WH', level: 'T', unitId: '' }, tree)).toEqual({
      role: 'WH',
      level: 'B',
      unitId: 'ho',
    });
    expect(adjustRow({ role: 'WH', level: 'W', unitId: 'co' }, tree).unitId).toBe('w1');
    expect(adjustRow({ role: 'WH', level: 'W', unitId: 'w0' }, tree).unitId).toBe('w0');
    expect(adjustRow({ role: 'TO', level: 'W', unitId: 'w1' }, tree)).toEqual({
      role: 'TO',
      level: 'T',
      unitId: '',
    });
  });

  it('offers no action on yourself, and Owner-only actions to Owners only', () => {
    const m = (role: 'TO' | 'TA' | 'WH', extra: object = {}) => ({
      isSelf: false,
      status: 'ACTIVE' as const,
      roles: [{ role, scope: { level: 'T' as const } }],
      ...extra,
    });
    expect(memberActions(m('WH', { isSelf: true }), true)).toMatchObject({
      roles: false,
      status: false,
    });
    expect(memberActions(m('TO'), false)).toMatchObject({ roles: false, status: false });
    expect(memberActions(m('TA'), false)).toEqual({ roles: true, keepsAdmin: true, status: false });
    expect(memberActions(m('TA'), true)).toEqual({ roles: true, keepsAdmin: false, status: true });
    expect(memberActions(m('TO'), true)).toMatchObject({ roles: true, status: true });
    expect(memberActions(m('WH', { status: 'DISABLED' }), false)).toEqual({
      roles: false,
      keepsAdmin: false,
      status: true,
    });
  });

  it('takes the invitation token out of the address bar at once', () => {
    const replaceState = vi.fn();
    expect(
      takeInvitationToken({ pathname: '/invitation', hash: '#link-token' }, { replaceState }),
    ).toBe('link-token');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(
      takeInvitationToken({ pathname: '/', hash: '#link-token' }, { replaceState }),
    ).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
  });
});
