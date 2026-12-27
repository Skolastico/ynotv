import i18n from '../../i18n';
import { useUIStore } from '../../stores/uiStore';
import type { useModal } from '../Modal';

type ShowConfirmation = ReturnType<typeof useModal>['showConfirmThree'];

/** Both Settings and the standalone page can initiate navigation. Check the
 * current store so a confirmed close cannot immediately open a second prompt. */
export function confirmNuvioLayoutChange(showConfirmation: ShowConfirmation, leave: () => void) {
  const { nuvioHasUnsavedHomeLayout, nuvioTabSaveFn } = useUIStore.getState();
  if (!nuvioHasUnsavedHomeLayout) {
    leave();
    return;
  }

  const finishEditing = () => {
    useUIStore.setState({ nuvioHasUnsavedHomeLayout: false });
    leave();
  };
  showConfirmation(
    i18n.t('settings:unsavedChanges'),
    i18n.t('settings:unsavedHomeLayoutConfirm'),
    async () => {
      if (!nuvioTabSaveFn) return;
      try {
        await nuvioTabSaveFn();
      } catch {
        // The editor reports save failures. Keep the draft and the editor open.
        return;
      }
      finishEditing();
    },
    finishEditing,
    undefined, // Cancel, the close button and Escape all keep the draft.
    i18n.t('common:save'),
    i18n.t('settings:discardChanges'),
  );
}
