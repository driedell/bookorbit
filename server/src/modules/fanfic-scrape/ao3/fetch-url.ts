/**
 * Nest has no AO3 session cookies. Mature/Explicit works require `view_adult=true`
 * or AO3 serves the caution interstitial / chapter-1-only HTML instead of the full work.
 */
export function withAo3FetchParams(url: string, opts?: { viewFullWork?: boolean }): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  parsed.searchParams.set('view_adult', 'true');
  if (opts?.viewFullWork) {
    parsed.searchParams.set('view_full_work', 'true');
  }
  return parsed.toString();
}
