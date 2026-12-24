import { describe, expect, it } from 'vitest';
import { CATALOGS } from '../i18n';
import { actionKey, auditPath, eventDetails, PLATFORM_ACTIONS, tenantsPath } from './platform';

describe('platform console helpers', () => {
  it('asks for tenants with the filters that are set only', () => {
    expect(tenantsPath({ search: '', status: '' })).toBe('/api/v1/platform/tenants?');
    expect(tenantsPath({ search: ' A&B ', status: 'ACTIVE' })).toBe(
      '/api/v1/platform/tenants?search=A%26B&status=ACTIVE',
    );
  });

  it('reads days as whole days in WIB, the last one included', () => {
    const none = { from: '', to: '', action: '', tenantId: '' };
    expect(auditPath(none)).toBe('/api/v1/platform/audit?');
    const url = new URL(auditPath({ ...none, from: '2026-12-01', to: '2026-12-31' }), 'http://x');
    expect(url.searchParams.get('from')).toBe('2026-11-30T17:00:00.000Z');
    expect(url.searchParams.get('to')).toBe('2026-12-31T17:00:00.000Z');
  });

  it('has a text for every action', () => {
    const texts = Object.keys(CATALOGS.en.platform.actions).sort();
    expect(PLATFORM_ACTIONS.map(actionKey).sort()).toEqual(texts);
  });

  it('lists changes and metadata, and leaves out what is empty', () => {
    expect(
      eventDetails({
        changes: { status: { before: 'ACTIVE', after: 'SUSPENDED' }, name: {} },
        metadata: { reason: 'Unpaid', sessions_revoked: 0 },
      }),
    ).toEqual([
      { field: 'status', before: 'ACTIVE', after: 'SUSPENDED' },
      { field: 'reason', before: null, after: 'Unpaid' },
      { field: 'sessions_revoked', before: null, after: 0 },
    ]);
  });
});
