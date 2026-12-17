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

// Coalesce calls until the request starts. A change during the request
// needs a fresh snapshot, so all later callers share one queued pass.
export function createChatRefresh(run: (fromSync: boolean) => Promise<void>) {
  let tail = Promise.resolve();
  let queued: Promise<void> | undefined;
  let syncRequested = false;
  return function refresh(fromSync = false) {
    syncRequested ||= fromSync;
    if (queued) return queued;
    queued = tail.then(() => {
      const sync = syncRequested;
      syncRequested = false;
      queued = undefined;
      return run(sync);
    });
    // Report failures to the original callers without poisoning the next pass.
    tail = queued.catch(() => {});
    return queued;
  };
}

function transient(e: unknown) {
  return (
    e instanceof ApiError &&
    (e.kind === 'timeout' ||
      e.kind === 'network' ||
      (e.kind === 'http' && [408, 500, 502, 503, 504].includes(e.status)))
  );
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
        if (i >= 2 || !transient(e)) throw e;
        await delay(300 * (i + 1));
      }
    }
  }
  return function sync() {
    if (running) {
      again = true;
      return running;
    }
    again = false;
    running = Promise.resolve().then(async () => {
      try {
        // Merge requests during a pass. Pace sustained bursts after the first follow-up.
        for (let pass = 0; ; pass++) {
          if (pass >= 2) await delay(Math.min(5000, 250 * 2 ** (pass - 2)));
          if (pass > 0) again = false;
          await attempt();
          if (!again) break;
        }
      } finally {
        running = undefined;
      }
    });
    return running;
  };
}

// A failed snapshot is no longer running, but it is still unsafe to acknowledge reads.
export function createReadReconciler(
  run: () => Promise<void>,
  onReady: () => void,
  onError: (error: unknown) => void,
) {
  const sync = createSync(async () => {
    if (!stopped) await run();
  });
  let current: Promise<void> | undefined;
  let ready = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let backoff = 2000;

  function reconcile() {
    if (stopped) return Promise.resolve();
    clearTimeout(timer);
    ready = false;
    const task = sync();
    if (current === task) return task;
    current = task;
    task.then(
      () => {
        if (current !== task) return;
        current = undefined;
        backoff = 2000;
        ready = true;
        onReady();
      },
      (error: unknown) => {
        if (current !== task) return;
        current = undefined;
        const aborted = error instanceof ApiError && error.kind === 'abort';
        const notify = !aborted && (backoff === 2000 || !transient(error));
        if (aborted || transient(error)) {
          timer = setTimeout(() => {
            void reconcile().catch(() => {});
          }, backoff);
          backoff = Math.min(30000, backoff * 2);
        }
        if (notify) onError(error);
      },
    );
    return task;
  }
  return {
    reconcile,
    canRead: () => ready,
    stop() {
      stopped = true;
      ready = false;
      current = undefined;
      clearTimeout(timer);
    },
  };
}
