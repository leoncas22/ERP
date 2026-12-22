/**
 * Error codes and HTTP mapping (03 §2 business exception catalog, plus transport codes).
 * Every code has a message in every supported language (src/i18n/locales, key `errors.<CODE>`).
 */

export const ERROR_HTTP_STATUS = {
  // Transport / platform
  REQUEST_ERROR: 400,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  VALIDATION_FAILED: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  // Tenant state
  TENANT_SUSPENDED: 403,
  SUPPORT_SESSION_READ_ONLY: 403,
  // Business rules (03 §2): the request was understood but conflicts with current state
  CROSS_COMPANY_REFERENCE: 422,
  INACTIVE_MASTER_RECORD: 422,
  SUPPLIER_ON_HOLD: 422,
  INVALID_STATUS_TRANSITION: 409,
  STALE_VERSION: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  CONCURRENT_UPDATE: 409,
  PERIOD_LOCKED: 409,
  FUTURE_DATED_STOCK_DOCUMENT: 422,
  VALUATION_SEQUENCE_VIOLATION: 409,
  INSUFFICIENT_STOCK: 409,
  INSUFFICIENT_AVAILABLE_STOCK: 409,
  NEGATIVE_VALUE_PREVENTED: 409,
  OVER_RECEIPT: 409,
  REVERSAL_NOT_SAFE: 409,
  OPNAME_FREEZE_ACTIVE: 409,
  COST_REQUIRED: 422,
  OPENING_STOCK_EXISTS: 409,
  SOD_VIOLATION: 403,
  APPROVAL_NOT_AUTHORIZED: 403,
  APPROVAL_INVALIDATED: 409,
  CREDIT_LIMIT_EXCEEDED: 409,
  INVOICE_QTY_EXCEEDS_SHIPPED: 409,
  INVOICE_MISMATCH: 409,
  ALLOCATION_EXCEEDS_BALANCE: 409,
  PROBABLE_DUPLICATE: 409,
  NOTE_EXCEEDS_SOURCE: 409,
  REFUND_EXCEEDS_CREDIT: 409,
  VOID_NOT_ALLOWED: 409,
  TAX_VERSION_IMMUTABLE: 409,
  TAX_VERSION_OVERLAP: 409,
  TAX_RULE_NOT_FOUND: 422,
  VAT_NOT_ALLOWED_NON_PKP: 422,
  IDENTIFIER_FORMAT_INVALID: 422,
  NPWP_NITKU_MISMATCH: 422,
  BASE_CURRENCY_LOCKED: 409,
  ITEM_ATTRIBUTE_LOCKED: 409,
  DEACTIVATION_BLOCKED: 409,
  LAST_OWNER: 409,
  SELF_ROLE_ASSIGNMENT_PROHIBITED: 403,
  INVITATION_INVALID: 410,
  MFA_REQUIRED: 401,
  MFA_FACTOR_LOCKED: 423,
  MFA_RESET_PATH_P_REQUIRED: 403,
  MFA_SELF_RESET_FORBIDDEN: 403,
  // Authentication and sessions (P0.4; ADR-006)
  AUTH_INVALID_CREDENTIALS: 401,
  MFA_CODE_INVALID: 401,
  MFA_ENROLLMENT_REQUIRED: 403,
  MFA_ALREADY_ENROLLED: 409,
  CSRF_REJECTED: 403,
  TENANT_SELECTION_REQUIRED: 409,
  RESERVATION_RELEASED: 409,
  IMPORT_VALIDATION_FAILED: 422,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;
export const ERROR_CODES = Object.keys(ERROR_HTTP_STATUS) as ErrorCode[];

export interface FieldIssue {
  /** Dotted path of the offending field, e.g. `lines.0.quantity`. */
  field: string;
  /** Stable machine code, e.g. `too_small`. */
  code: string;
}

/**
 * An expected, client-facing failure. Messages are produced from the code at the HTTP edge in
 * the caller's language; `detail` is for server logs only and is never sent to the client.
 */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    readonly options: {
      fields?: FieldIssue[];
      detail?: string;
      cause?: unknown;
      /** Overrides the code's default status (framework 4xx errors keep their own status). */
      status?: number;
      /** RATE_LIMITED / MFA_FACTOR_LOCKED: sent as `Retry-After` (seconds). */
      retryAfterSeconds?: number;
    } = {},
  ) {
    super(options.detail ?? code, { cause: options.cause });
    this.name = 'AppError';
    this.status = options.status ?? ERROR_HTTP_STATUS[code];
  }
}
