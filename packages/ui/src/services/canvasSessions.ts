// Players live in a native map keyed by slot ID. A remount replaces a React
// component immediately, but the previous asynchronous stop may still be in
// flight. Order commands for a single slot without delaying the other cells.
const tails = new Map<number, Promise<void>>();

export function queueCanvasChange(slotId: number, change: () => Promise<void>): Promise<void> {
  const operation = (tails.get(slotId) ?? Promise.resolve()).then(change);
  const completed = operation.catch(() => {});
  tails.set(slotId, completed);
  void completed.then(() => {
    if (tails.get(slotId) === completed) tails.delete(slotId);
  });
  return operation;
}
