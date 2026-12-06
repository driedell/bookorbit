/** Chapter/part scrape progress. Optional current/total feed Pull + Import UIs. */
export type ScrapeProgressFn = (detail: string, percent?: number, current?: number, total?: number) => void;

export function chapterProgressDetail(current: number, total: number, label = 'chapter'): string {
  return `Fetching ${label} ${current}/${total}…`;
}
