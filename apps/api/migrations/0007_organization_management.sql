-- 0007 · Organization management (P0.5b; 09 §5.12; FR-ORG-02/03, FR-L10N-02/04/06…09,
-- SD-04; strategy §8.6 DB-14, §8.7).
--
--   * company settings and Indonesian identity fields on tenancy.companies; identifiers are
--     stored digits-only (FR-L10N-06). Exact lengths are configuration in the service
--     (src/tenancy/identifiers.ts), so the database checks only "digits, bounded length";
--   * Tax Business Locations (NITKU), company-owned; a branch may link to one (PRD §4.2a);
--   * numbering settings per company and one prefix per document type (SD-04, A-08);
--   * optimistic concurrency: every managed row carries `version` (API-03);
--   * the base currency is immutable once the company has posted (D-03): a trigger backs the
--     service check. `first_posted_at` is set by the posting service from P1.4;
--   * column-limited UPDATE for app_runtime. No DELETE: units are deactivated.
--   * numbering defaults for existing companies are written as the owner, so FORCE row level
--     security is switched off for tenancy.companies and on again in this transaction (DB-16).

-- ---- Company settings ------------------------------------------------------------------

alter table tenancy.companies
  add column legal_name             text,
  add column npwp                   text,
  add column legacy_npwp            text,
  add column pkp                    boolean     not null default false,
  add column pkp_effective_date     date,
  add column nib                    text,
  add column base_currency          text        not null default 'IDR',
  add column locale                 text        not null default 'id-ID',
  add column timezone               text        not null default 'Asia/Jakarta',
  add column fiscal_year_start_month smallint   not null default 1,
  add column bu_mandatory           boolean     not null default false,
  add column first_posted_at        timestamptz,
  add column version                integer     not null default 1,
  add constraint companies_legal_name_length
    check (legal_name is null or char_length(btrim(legal_name)) between 1 and 200),
  add constraint companies_npwp_digits check (npwp is null or npwp ~ '^[0-9]{1,32}$'),
  add constraint companies_legacy_npwp_digits
    check (legacy_npwp is null or legacy_npwp ~ '^[0-9]{1,32}$'),
  add constraint companies_nib_digits check (nib is null or nib ~ '^[0-9]{1,32}$'),
  add constraint companies_pkp_date check (pkp = (pkp_effective_date is not null)),
  add constraint companies_base_currency_format check (base_currency ~ '^[A-Z]{3}$'),
  add constraint companies_locale_check check (locale in ('id-ID', 'en-US')),
  add constraint companies_timezone_check
    check (timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  add constraint companies_fiscal_month_check check (fiscal_year_start_month between 1 and 12),
  add constraint companies_version_positive check (version >= 1);

-- D-03: the base currency is fixed after the first posting. Defense in depth behind the
-- service's BASE_CURRENCY_LOCKED check.
create function tenancy.guard_base_currency() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  if new.base_currency is distinct from old.base_currency and old.first_posted_at is not null then
    raise exception 'base currency is locked after the first posting'
      using errcode = '23514', constraint = 'companies_base_currency_locked';
  end if;
  return new;
end;
$$;
create trigger companies_base_currency_locked
  before update of base_currency on tenancy.companies
  for each row execute function tenancy.guard_base_currency();

-- ---- Tax Business Locations (PRD §4.2a, FR-L10N-07) ------------------------------------

create table tenancy.tax_business_locations (
  tenant_id      uuid        not null default kernel.current_tenant_id(),
  id             uuid        not null default gen_random_uuid(),
  company_id     uuid        not null,
  code           text        not null,
  name           text        not null,
  nitku          text        not null,
  status         text        not null default 'ACTIVE',
  is_head_office boolean     not null default false,
  address        text,
  version        integer     not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint tax_business_locations_pkey primary key (tenant_id, id),
  constraint tax_business_locations_company_ref_key unique (tenant_id, company_id, id),
  constraint tax_business_locations_company_fkey foreign key (tenant_id, company_id)
    references tenancy.companies (tenant_id, id),
  constraint tax_business_locations_code_key unique (tenant_id, company_id, code),
  constraint tax_business_locations_nitku_key unique (tenant_id, nitku),
  constraint tax_business_locations_code_format check (code ~ '^[A-Z0-9-]{2,20}$'),
  constraint tax_business_locations_name_length
    check (char_length(btrim(name)) between 1 and 120),
  constraint tax_business_locations_nitku_digits check (nitku ~ '^[0-9]{1,32}$'),
  constraint tax_business_locations_status_check check (status in ('ACTIVE', 'INACTIVE')),
  constraint tax_business_locations_address_length
    check (address is null or char_length(address) <= 500),
  constraint tax_business_locations_version_positive check (version >= 1)
);
create unique index tax_business_locations_one_head_office
  on tenancy.tax_business_locations (tenant_id, company_id) where is_head_office;

-- ---- Branch, business unit and warehouse additions -------------------------------------

alter table tenancy.branches
  add column timezone_override text,
  add column tax_location_id   uuid,
  add column version           integer not null default 1,
  add constraint branches_timezone_override_check check (
    timezone_override is null
    or timezone_override in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  -- The linked location belongs to the branch's own company (composite key).
  add constraint branches_tax_location_fkey foreign key (tenant_id, company_id, tax_location_id)
    references tenancy.tax_business_locations (tenant_id, company_id, id),
  add constraint branches_version_positive check (version >= 1);
create index branches_tax_location_idx on tenancy.branches (tenant_id, tax_location_id)
  where tax_location_id is not null;

alter table tenancy.business_units
  add column version integer not null default 1,
  add constraint business_units_version_positive check (version >= 1);
alter table tenancy.warehouses
  add column version integer not null default 1,
  add constraint warehouses_version_positive check (version >= 1);

-- ---- Numbering settings (SD-04, A-08) ---------------------------------------------------

create table tenancy.numbering_settings (
  tenant_id      uuid        not null default kernel.current_tenant_id(),
  company_id     uuid        not null,
  branch_segment boolean     not null default false,
  version        integer     not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint numbering_settings_pkey primary key (tenant_id, company_id),
  constraint numbering_settings_company_fkey foreign key (tenant_id, company_id)
    references tenancy.companies (tenant_id, id),
  constraint numbering_settings_version_positive check (version >= 1)
);

create table tenancy.document_prefixes (
  tenant_id     uuid        not null default kernel.current_tenant_id(),
  company_id    uuid        not null,
  document_type text        not null,
  prefix        text        not null,
  updated_at    timestamptz not null default now(),
  constraint document_prefixes_pkey primary key (tenant_id, company_id, document_type),
  constraint document_prefixes_settings_fkey foreign key (tenant_id, company_id)
    references tenancy.numbering_settings (tenant_id, company_id),
  -- Two document types with one prefix would produce identical numbers.
  constraint document_prefixes_prefix_key unique (tenant_id, company_id, prefix)
    deferrable initially deferred,
  constraint document_prefixes_prefix_format check (prefix ~ '^[A-Z][A-Z0-9-]{0,9}$'),
  constraint document_prefixes_type_check check (document_type in (
    'PURCHASE_REQUEST', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'SUPPLIER_INVOICE',
    'SUPPLIER_PAYMENT', 'SALES_ORDER', 'PICK_LIST', 'SHIPMENT', 'SALES_INVOICE',
    'CUSTOMER_PAYMENT', 'CREDIT_NOTE', 'DEBIT_NOTE', 'REFUND', 'TRANSFER', 'STOCK_ISSUE',
    'STOCK_ADJUSTMENT', 'STOCK_OPNAME', 'BIN_MOVE', 'SALES_RETURN', 'PURCHASE_RETURN',
    'OPENING_STOCK', 'WRITE_OFF'))
);

-- Defaults for companies created before this migration (same values as the service).
alter table tenancy.companies no force row level security;

insert into tenancy.numbering_settings (tenant_id, company_id)
  select tenant_id, id from tenancy.companies;

insert into tenancy.document_prefixes (tenant_id, company_id, document_type, prefix)
  select c.tenant_id, c.id, d.document_type, d.prefix
  from tenancy.companies c
  cross join (values
    ('PURCHASE_REQUEST', 'PR'), ('PURCHASE_ORDER', 'PO'), ('GOODS_RECEIPT', 'GR'),
    ('SUPPLIER_INVOICE', 'SI-AP'), ('SUPPLIER_PAYMENT', 'PAY-AP'), ('SALES_ORDER', 'SO'),
    ('PICK_LIST', 'PK'), ('SHIPMENT', 'SHP'), ('SALES_INVOICE', 'INV'),
    ('CUSTOMER_PAYMENT', 'PAY-AR'), ('CREDIT_NOTE', 'CN'), ('DEBIT_NOTE', 'DN'),
    ('REFUND', 'RF'), ('TRANSFER', 'TR'), ('STOCK_ISSUE', 'IS'), ('STOCK_ADJUSTMENT', 'ADJ'),
    ('STOCK_OPNAME', 'OPN'), ('BIN_MOVE', 'BM'), ('SALES_RETURN', 'RTS'),
    ('PURCHASE_RETURN', 'RTP'), ('OPENING_STOCK', 'OS'), ('WRITE_OFF', 'WO')
  ) as d (document_type, prefix);

alter table tenancy.companies force row level security;

-- ---- Access -----------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['tax_business_locations', 'numbering_settings', 'document_prefixes']
  loop
    execute format('alter table tenancy.%I enable row level security', t);
    execute format('alter table tenancy.%I force row level security', t);
    execute format(
      'create policy tenant_isolation on tenancy.%I for all to app_runtime '
      'using (tenant_id = kernel.current_tenant_id()) '
      'with check (tenant_id = kernel.current_tenant_id())', t);
    execute format('grant select, insert on tenancy.%I to app_runtime', t);
  end loop;
end;
$$;

-- Column-limited updates (no tenant, company, id, timestamps of creation, head-office flags,
-- or first_posted_at, which only the posting service will set from P1.4).
grant update (code, name, address, status, legal_name, npwp, legacy_npwp, pkp,
              pkp_effective_date, nib, base_currency, locale, timezone,
              fiscal_year_start_month, bu_mandatory, version, updated_at)
  on tenancy.companies to app_runtime;
grant update (code, name, address, status, timezone_override, tax_location_id, version,
              updated_at)
  on tenancy.branches to app_runtime;
grant update (code, name, address, status, version, updated_at)
  on tenancy.business_units to app_runtime;
grant update (code, name, address, status, sellable, version, updated_at)
  on tenancy.warehouses to app_runtime;
grant update (code, name, nitku, address, status, version, updated_at)
  on tenancy.tax_business_locations to app_runtime;
grant update (branch_segment, version, updated_at) on tenancy.numbering_settings to app_runtime;
grant update (prefix, updated_at) on tenancy.document_prefixes to app_runtime;
