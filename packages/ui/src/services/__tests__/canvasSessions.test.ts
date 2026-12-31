import { expect, test } from 'vitest';
import { queueCanvasChange } from '../canvasSessions';

test('a late native stop cannot close the next viewer and never blocks another slot', async () => {
  const events: string[] = [];
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const first = queueCanvasChange(2, async () => {
    events.push('opening');
    await wait;
    events.push('open');
  });
  const stop = queueCanvasChange(2, async () => { events.push('stop'); });
  const reopen = queueCanvasChange(2, async () => { events.push('reopen'); });
  await queueCanvasChange(3, async () => { events.push('other'); });
  expect(events).toEqual(['opening', 'other']);
  release();
  await Promise.all([first, stop, reopen]);
  expect(events).toEqual(['opening', 'other', 'open', 'stop', 'reopen']);
});

test('failed startup does not prevent retry or cleanup', async () => {
  const first = queueCanvasChange(2, async () => { throw new Error('test'); });
  const next = queueCanvasChange(2, async () => {});
  await expect(first).rejects.toThrow('test');
  await expect(next).resolves.toBeUndefined();
});
