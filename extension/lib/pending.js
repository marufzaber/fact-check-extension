// Checks waiting for a side panel to pick them up. Each belongs to the window
// it was started in, so with panels open in two windows it lands in the right
// one. A check nobody takes soon is dropped, so it can't reappear later in a
// panel opened for something else (#22).

export const PENDING_TTL_MS = 10_000;

export function createPendingQueue({ ttlMs = PENDING_TTL_MS, now = Date.now } = {}) {
  let items = []; // { check, windowId, at }

  const prune = () => {
    const t = now();
    items = items.filter((i) => t - i.at < ttlMs);
  };

  return {
    add(check, windowId) {
      prune();
      items.push({ check, windowId, at: now() });
    },
    /** Removes and returns this window's checks, oldest first. */
    take(windowId) {
      prune();
      const mine = items.filter((i) => i.windowId === windowId);
      items = items.filter((i) => i.windowId !== windowId);
      return mine.map((i) => i.check);
    },
    drop(checkId) {
      items = items.filter((i) => i.check.id !== checkId);
    },
    get size() {
      prune();
      return items.length;
    },
  };
}
