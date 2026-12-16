import { compareMessages } from '../core/message-order.ts';
import { ApiError } from '../lib/api.ts';
import type { MessageRow } from '../lib/api-types.ts';

type Page = (path: string) => Promise<MessageRow[] | null>;
export async function collectRange(
  chat: string,
  boundary: string | undefined,
  oldest: string | undefined,
  get: Page,
) {
  const path = `/api/chats/${encodeURIComponent(chat)}/messages`;
  const latest = (await get(`${path}?limit=50`)) ?? [];
  const rows = new Map(latest.map((row) => [row.id, row]));
  // Only a previously confirmed REST row proves overlap. Live rows are not cursors.
  if (!boundary) return { rows: latest, rebuild: false };
  let first = latest[0];
  while (first && (!rows.has(boundary) || (oldest && !rows.has(oldest)))) {
    const page =
      (await get(
        path +
          '?limit=200&localOnly=1&beforeTs=' +
          first.timestamp +
          '&beforeId=' +
          encodeURIComponent(first.id),
      )) ?? [];
    const previous = page[0];
    if (!previous || compareMessages(previous, first) >= 0) break;
    for (const row of page) rows.set(row.id, row);
    first = previous;
  }
  if (!rows.has(boundary)) return { rows: latest, rebuild: true };
  return { rows: [...rows.values()].sort(compareMessages), rebuild: false };
}

export function createSync(
  run: () => Promise<void>,
  delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  let running: Promise<void> | undefined;
  let again = false;
  async function attempt() {
    for (let i = 0; ; i++) {
      try {
        await run();
        return;
      } catch (e) {
        if (
          i >= 2 ||
          !(e instanceof ApiError) ||
          !(
            e.kind === 'timeout' ||
            e.kind === 'network' ||
            (e.kind === 'http' && [408, 500, 502, 503, 504].includes(e.status))
          )
        )
          throw e;
        await delay(300 * (i + 1));
      }
    }
  }
  return function sync() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        again = false;
        await attempt();
        if (again) await attempt();
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
}
