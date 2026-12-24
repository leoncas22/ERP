/** The emailed links the SPA opens (10 §5, §6). Each has its token in the URL fragment. */
const PATHS = {
  '/invitation': 'invitation',
  '/password-reset': 'password-reset',
} as const;

export interface EmailedLink {
  kind: (typeof PATHS)[keyof typeof PATHS];
  token: string;
}

/**
 * The token of an emailed link, removed from the address bar and the browser history at once.
 * It is kept in memory only.
 */
export function takeEmailedLink(
  location: Pick<Location, 'pathname' | 'hash'>,
  history: Pick<History, 'replaceState'>,
): EmailedLink | null {
  const kind = Object.entries(PATHS).find(([path]) => path === location.pathname)?.[1];
  if (!kind) return null;
  const token = location.hash.slice(1);
  history.replaceState(null, '', '/');
  return { kind, token };
}
