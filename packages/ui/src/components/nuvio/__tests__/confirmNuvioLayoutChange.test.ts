import { beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmNuvioLayoutChange } from '../confirmNuvioLayoutChange';

const layout = vi.hoisted(() => ({
  nuvioHasUnsavedHomeLayout: true,
  nuvioTabSaveFn: null as (() => Promise<void>) | null,
}));

vi.mock('../../../i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('../../../stores/uiStore', () => ({
  useUIStore: {
    getState: () => layout,
    setState: (patch: Partial<typeof layout>) => Object.assign(layout, patch),
  },
}));

describe('Nuvio layout navigation', () => {
  const confirm = vi.fn<Parameters<typeof confirmNuvioLayoutChange>[0]>();
  const leave = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    layout.nuvioHasUnsavedHomeLayout = true;
    layout.nuvioTabSaveFn = null;
  });

  it('navigates immediately when the layout is unchanged', () => {
    layout.nuvioHasUnsavedHomeLayout = false;
    confirmNuvioLayoutChange(confirm, leave);
    expect(confirm).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledOnce();
  });

  it('keeps the editor and draft intact on cancel or close', () => {
    layout.nuvioTabSaveFn = vi.fn();
    confirmNuvioLayoutChange(confirm, leave);
    const cancel = confirm.mock.calls[0][4];
    cancel?.();
    expect(leave).not.toHaveBeenCalled();
    expect(layout.nuvioTabSaveFn).not.toHaveBeenCalled();
    expect(layout.nuvioHasUnsavedHomeLayout).toBe(true);
  });

  it('discards once, even when a second navigation guard runs', () => {
    layout.nuvioTabSaveFn = vi.fn();
    confirmNuvioLayoutChange(confirm, () => confirmNuvioLayoutChange(confirm, leave));
    const discard = confirm.mock.calls[0][3];
    discard();
    expect(confirm).toHaveBeenCalledOnce();
    expect(leave).toHaveBeenCalledOnce();
    expect(layout.nuvioTabSaveFn).not.toHaveBeenCalled();
    expect(layout.nuvioHasUnsavedHomeLayout).toBe(false);
  });

  it('waits for the save to finish before leaving', async () => {
    let finish!: () => void;
    layout.nuvioTabSaveFn = () => new Promise(resolve => { finish = resolve; });
    confirmNuvioLayoutChange(confirm, leave);
    const save = confirm.mock.calls[0][2];
    const pending = save();
    expect(leave).not.toHaveBeenCalled();
    expect(layout.nuvioHasUnsavedHomeLayout).toBe(true);
    finish();
    await pending;
    expect(leave).toHaveBeenCalledOnce();
    expect(layout.nuvioHasUnsavedHomeLayout).toBe(false);
  });

  it('preserves the draft when saving fails', async () => {
    layout.nuvioTabSaveFn = vi.fn().mockRejectedValue(new Error('offline'));
    confirmNuvioLayoutChange(confirm, leave);
    const save = confirm.mock.calls[0][2];
    await save();
    expect(leave).not.toHaveBeenCalled();
    expect(layout.nuvioHasUnsavedHomeLayout).toBe(true);
  });
});
