import type { en } from './locales/en.js';

/** Same keys as the English catalog, any string values: a missing key fails type-checking. */
type Shape<T> = { readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export type Catalog = Shape<typeof en>;

/** Flattens a catalog to dotted keys, e.g. `errors.NOT_FOUND`. */
export function flattenKeys(tree: object, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null
      ? flattenKeys(v as object, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );
}
