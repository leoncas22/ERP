import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  byStatusThenCode,
  changedFields,
  DOCUMENT_TYPES,
  holds,
  listAll,
  localTime,
  newIdempotencyKey,
  nullable,
} from './manage';

afterEach(() => vi.unstubAllGlobals());

describe('organization setup helpers', () => {
  it('an edit sends only what changed, with the version it was loaded at (API-03)', () => {
    const unit = { id: 'u1', code: 'HO', name: 'Head Office', address: null, version: 4 };
    expect(changedFields(unit, { code: 'HO', name: 'Kantor Pusat', address: null })).toEqual({
      name: 'Kantor Pusat',
      version: 4,
    });
    expect(changedFields(unit, { code: 'HO', name: 'Head Office', address: null })).toEqual({
      version: 4,
    });
    // A cleared optional field is sent as null, not left out.
    const withAddress = { ...unit, address: 'Jl. Sudirman 1' };
    expect(changedFields(withAddress, { address: nullable('  ') })).toEqual({
      address: null,
      version: 4,
    });
  });

  it('permission hints ignore approval-matrix-only grants', () => {
    expect(
      holds([{ code: 'tenant.org.manage', approvalMatrixOnly: false }], 'tenant.org.manage'),
    ).toBe(true);
    expect(
      holds([{ code: 'tenant.org.manage', approvalMatrixOnly: true }], 'tenant.org.manage'),
    ).toBe(false);
    expect(holds([], 'tenant.org.manage')).toBe(false);
  });

  it('each create attempt gets its own key', () => {
    const a = newIdempotencyKey();
    expect(a).toMatch(/^web-[0-9a-f-]{36}$/);
    expect(newIdempotencyKey()).not.toBe(a);
  });

  it("shows a branch's local time in its own timezone (b-5)", () => {
    const at = new Date('2026-03-31T15:30:00Z');
    expect(localTime('Asia/Jakarta', at, 'en')).toBe('22:30');
    expect(localTime('Asia/Jayapura', at, 'en')).toBe('00:30');
    expect(localTime('Asia/Makassar', at, 'id')).toMatch(/^23[.:]30$/);
  });

  it('lists active units first, then by code', () => {
    const u = (code: string, status: 'ACTIVE' | 'INACTIVE') => ({ code, status });
    expect(
      byStatusThenCode([u('B', 'INACTIVE'), u('C', 'ACTIVE'), u('A', 'ACTIVE')]).map((x) => x.code),
    ).toEqual(['A', 'C', 'B']);
  });

  it('follows the cursor until the last page', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(url);
      const page = url.includes('cursor=c2')
        ? { items: [{ id: '3' }], nextCursor: null }
        : { items: [{ id: '1' }, { id: '2' }], nextCursor: 'c2' };
      return Promise.resolve(new Response(JSON.stringify(page), { status: 200 }));
    });
    const all = await listAll('warehouse', { companyId: 'c-1' });
    expect(all.map((w) => w.id)).toEqual(['1', '2', '3']);
    expect(urls[0]).toBe('/api/v1/org/warehouses?companyId=c-1&limit=200');
    expect(urls[1]).toContain('cursor=c2');
  });

  it('knows the 22 SD-04 document types', () => {
    expect(new Set(DOCUMENT_TYPES).size).toBe(22);
  });
});
