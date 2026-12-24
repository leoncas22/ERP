/** English server messages (FR-L10N-01). The reference catalog: every language mirrors it. */
export const en = {
  errors: {
    REQUEST_ERROR: 'The request could not be processed.',
    UNAUTHENTICATED: 'Please sign in to continue.',
    NOT_FOUND: 'The requested resource was not found.',
    FORBIDDEN: 'You do not have permission to perform this action.',
    VALIDATION_FAILED: 'Some fields are invalid. Please check and try again.',
    RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
    INTERNAL_ERROR: 'Something went wrong on our side. Please try again later.',
    SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Please try again later.',
    TENANT_SUSPENDED: 'This organization is suspended. Changes are not allowed.',
    SUPPORT_SESSION_READ_ONLY: 'This support session is read-only.',
    CROSS_COMPANY_REFERENCE: 'A referenced record belongs to a different company.',
    INACTIVE_MASTER_RECORD: 'A referenced record is inactive or not enabled for this company.',
    SUPPLIER_ON_HOLD: 'The supplier is on hold.',
    INVALID_STATUS_TRANSITION: 'This action is not allowed in the current status.',
    STALE_VERSION: 'This record was changed by someone else. Reload and try again.',
    IDEMPOTENCY_KEY_REUSED: 'This request key was already used for a different request.',
    CONCURRENT_UPDATE: 'Another change is in progress. Nothing was saved; please try again.',
    PERIOD_LOCKED: 'The posting date falls in a locked period.',
    FUTURE_DATED_STOCK_DOCUMENT: 'Stock documents cannot be dated in the future.',
    VALUATION_SEQUENCE_VIOLATION:
      'This back-dated posting would precede a later movement of the same item.',
    INSUFFICIENT_STOCK: 'There is not enough stock on hand.',
    INSUFFICIENT_AVAILABLE_STOCK: 'There is not enough available stock.',
    NEGATIVE_VALUE_PREVENTED: 'This posting would make the inventory value negative.',
    OVER_RECEIPT: 'The received quantity exceeds the allowed tolerance.',
    REVERSAL_NOT_SAFE: 'This document cannot be reversed because stock has since moved out.',
    OPNAME_FREEZE_ACTIVE: 'The item or bin is frozen for a stock count.',
    COST_REQUIRED: 'A unit cost is required for this movement.',
    OPENING_STOCK_EXISTS: 'Opening stock has already been posted for this item and warehouse.',
    SOD_VIOLATION: 'Segregation of duties does not allow you to perform this action.',
    APPROVAL_NOT_AUTHORIZED: 'You are not authorized to decide on this approval.',
    APPROVAL_INVALIDATED: 'The document changed after approval; approval is required again.',
    CREDIT_LIMIT_EXCEEDED: 'The customer credit limit would be exceeded.',
    INVOICE_QTY_EXCEEDS_SHIPPED: 'The invoiced quantity exceeds the shipped quantity.',
    INVOICE_MISMATCH: 'The supplier invoice does not match the order or receipt.',
    ALLOCATION_EXCEEDS_BALANCE: 'The allocation exceeds the open balance.',
    PROBABLE_DUPLICATE: 'This looks like a duplicate. Confirm to continue.',
    NOTE_EXCEEDS_SOURCE: 'The note total exceeds the source document amount.',
    REFUND_EXCEEDS_CREDIT: 'The refund exceeds the available credit.',
    VOID_NOT_ALLOWED: 'This document cannot be voided because it has applications.',
    TAX_VERSION_IMMUTABLE: 'This tax version can no longer be changed.',
    TAX_VERSION_OVERLAP: 'This tax version overlaps an existing version.',
    TAX_RULE_NOT_FOUND: 'No tax rule applies to this line.',
    VAT_NOT_ALLOWED_NON_PKP: 'VAT cannot be charged by a company that is not VAT-registered.',
    IDENTIFIER_FORMAT_INVALID: 'The identifier format is invalid.',
    NPWP_NITKU_MISMATCH: 'The NITKU does not match the NPWP.',
    BASE_CURRENCY_LOCKED: 'The base currency can no longer be changed.',
    ITEM_ATTRIBUTE_LOCKED: 'This item attribute can no longer be changed.',
    DEACTIVATION_BLOCKED: 'This record cannot be deactivated while it is in use.',
    LAST_OWNER: 'The last owner of the organization cannot be removed.',
    SELF_ROLE_ASSIGNMENT_PROHIBITED: 'You cannot change your own roles or scope.',
    LINK_INVALID: 'This link is no longer valid.',
    MFA_REQUIRED: 'Multi-factor authentication is required.',
    MFA_FACTOR_LOCKED: 'The authentication factor is locked. Please try again later.',
    MFA_RESET_PATH_P_REQUIRED: 'This MFA reset requires platform verification.',
    MFA_SELF_RESET_FORBIDDEN: 'You cannot reset your own multi-factor authentication.',
    RESERVATION_RELEASED: 'The stock reservation has been released.',
    IMPORT_VALIDATION_FAILED: 'The import file contains errors. Nothing was imported.',
    AUTH_INVALID_CREDENTIALS: 'The email or password is incorrect.',
    MFA_CODE_INVALID: 'The verification code is incorrect or has expired.',
    MFA_ENROLLMENT_REQUIRED: 'Set up two-step verification before continuing.',
    MFA_ALREADY_ENROLLED: 'Two-step verification is already set up.',
    CSRF_REJECTED: 'The request was blocked because it did not come from this application.',
    TENANT_SELECTION_REQUIRED: 'Choose an organization to continue.',
  },
  validation: {
    required: 'This field is required.',
    invalid_type: 'The value has the wrong type.',
    invalid_format: 'The value has an invalid format.',
    invalid_value: 'The value is not one of the allowed options.',
    too_small: 'The value is too small or too short.',
    too_big: 'The value is too large or too long.',
    unrecognized_keys: 'The request contains fields that are not allowed.',
    not_multiple_of: 'The value has too many decimal places.',
    invalid: 'The value is invalid.',
    password_too_short: 'Use at least 15 characters.',
    password_too_long: 'Use at most 128 characters.',
    password_compromised: 'This password is too common or predictable. Choose another one.',
    password_contains_email: 'The password must not contain your email name.',
    password_unchanged: 'The new password must be different from the current one.',
    scope_not_allowed: 'This role cannot be assigned at that scope level.',
    duplicate: 'This value is already used here.',
    parent_inactive: 'The unit it belongs to is inactive.',
    npwp_required: 'Set the company NPWP first.',
    active_children: 'Active units still belong to it.',
    last_active_branch: 'A company needs at least one active branch.',
    in_use: 'Active branches are still linked to it.',
    npwp_mismatch:
      'The first 16 digits of every NITKU must be the company NPWP. This value breaks that.',
    head_office_tax_location:
      'The head-office tax location is required while the company has an NPWP.',
    already_member: 'This person is already a user of the organization.',
    already_invited: 'An open invitation for this address already exists. Resend or revoke it.',
    mismatch: 'This does not match. Type it exactly as shown.',
    unchanged: 'The new value is the same as the current one.',
    unknown_account: 'No account uses this address.',
    operator_address: 'This address belongs to a platform operator. Use another one.',
    range_too_long: 'Choose a period of at most 366 days.',
  },
  /** Emails (FR-NOTIF-01, FR-NOTIF-06, FR-IAM-03, FR-IAM-09). */
  mail: {
    footer: 'This message was sent automatically by STOCKWISE. Replies are not read.',
    invitation: {
      subject: 'Invitation to join {{tenant}} on STOCKWISE',
      intro: '{{inviter}} invites you to join {{tenant}} on STOCKWISE.',
      button: 'Accept the invitation',
      expiry: 'The link works once and expires on {{expires}}.',
      ignore: 'If you did not expect this invitation, ignore this email. Do not forward the link.',
    },
    privilegedRole: {
      title: 'Administrator roles changed in {{tenant}}',
      added: '{{subject}} now has the role {{role}} in {{tenant}}.',
      removed: '{{subject}} no longer has the role {{role}} in {{tenant}}.',
      advice:
        'You receive this because you are an Owner. If you did not expect this change, review it on the Users page.',
    },
    ownRole: {
      title: 'Your role in {{tenant}} changed',
      added: 'You now have the role {{role}} in {{tenant}}.',
      removed: 'You no longer have the role {{role}} in {{tenant}}.',
      advice: 'If you did not expect this change, contact an Owner of {{tenant}}.',
    },
    passwordReset: {
      subject: 'Reset your STOCKWISE password',
      intro:
        'Someone asked to reset the password of your STOCKWISE account. Choose a new password with the link below.',
      button: 'Choose a new password',
      expiry:
        'The link works once and expires on {{expires}}. If you asked more than once, only the link in the latest email works.',
      secondFactor:
        'If you use two-step verification, you still need its code the next time you sign in.',
      ignore:
        'If you did not ask for this, ignore this email: your password stays the same. Do not forward the link.',
    },
    security: {
      advice:
        'If this was not you, choose a new password now with "Forgot your password?" on the sign-in page, and tell an Owner of your organization.',
      password_changed: {
        title: 'Your password was changed',
        text: 'The password of your STOCKWISE account was changed on {{at}}. All other devices were signed out.',
      },
      password_reset: {
        title: 'Your password was reset',
        text: 'A new password was set for your STOCKWISE account on {{at}}, with a link sent by email. All devices were signed out.',
      },
      factor_enrolled: {
        title: 'Two-step verification is on',
        text: 'An authenticator app was linked to your STOCKWISE account on {{at}}. You need its code every time you sign in.',
      },
      factor_replaced: {
        title: 'Your authenticator app was replaced',
        text: 'A new authenticator app was linked to your STOCKWISE account on {{at}}. The previous app and the previous recovery codes no longer work.',
      },
      recovery_used: {
        title: 'A recovery code was used',
        text: 'A recovery code was used to sign in to your STOCKWISE account on {{at}}. That code no longer works, and an authenticator app must be set up again before any data is shown.',
      },
      recovery_renewed: {
        title: 'New recovery codes were created',
        text: 'New recovery codes were created for your STOCKWISE account on {{at}}. The previous codes no longer work.',
      },
      recovery_locked: {
        title: 'Too many wrong recovery codes',
        text: 'Somebody who knows your password entered too many wrong recovery codes for your STOCKWISE account. Since {{at}}, recovery codes are refused for up to one hour.',
      },
      email_changed: {
        title: 'The email address of your account was changed',
        text: 'STOCKWISE support changed the sign-in address of your account on {{at}}. This is the new address: use it from now on. All devices were signed out.',
      },
      former_changed:
        'STOCKWISE support changed the sign-in address of your account on {{at}}. This address can no longer be used to sign in or to reset the password. All devices were signed out.',
      former_reason:
        'You receive this copy because this address belonged to the account until recently.',
      former_advice:
        'If you did not ask for the address to be changed, tell an Owner of your organization and STOCKWISE support at once.',
    },
    tenantStatus: {
      suspended: {
        title: '{{tenant}} is suspended',
        text: 'STOCKWISE support suspended {{tenant}} on {{at}}. Everyone can still sign in and read the data, but nothing can be changed.',
        advice:
          'You receive this because you are an Owner. Contact STOCKWISE support if you have questions.',
      },
      reactivated: {
        title: '{{tenant}} is active again',
        text: 'STOCKWISE support reactivated {{tenant}} on {{at}}. All functions work again.',
        advice:
          'You receive this because you are an Owner. Contact STOCKWISE support if you have questions.',
      },
    },
    memberSecurity: {
      title: 'Security notice about a user of {{tenant}}',
      password_changed: 'The password of {{subject}} ({{email}}) was changed on {{at}}.',
      password_reset:
        'The password of {{subject}} ({{email}}) was reset on {{at}} with a link sent to their email address.',
      factor_replaced: '{{subject}} ({{email}}) set up a new authenticator app on {{at}}.',
      recovery_used: '{{subject}} ({{email}}) signed in with a recovery code on {{at}}.',
      recovery_locked:
        'Too many wrong recovery codes were entered for {{subject}} ({{email}}). Since {{at}}, recovery codes of this account are refused for up to one hour.',
      email_changed:
        'STOCKWISE support changed the sign-in address of {{subject}} to {{email}} on {{at}}.',
      advice:
        'You receive this because you are an Owner of {{tenant}}. If you did not expect this, contact the person. You can disable their access on the Users page.',
    },
  },
  /** Predefined role names (05 §2; 10 §3.5, API-05). */
  roles: {
    TO: 'Tenant Owner',
    TA: 'Tenant Administrator',
    CM: 'Company Manager',
    PUR: 'Purchasing Staff',
    WH: 'Warehouse Staff',
    SAL: 'Sales Staff',
    FIN: 'Finance Staff',
    AUD: 'Auditor / Read-only',
    AUDX: 'Auditor with Export',
  },
} as const;
