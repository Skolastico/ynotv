import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import i18n from '../i18n';
import { DialogSurface } from './common/DialogSurface';
import { OnScreenKeyboard } from './OnScreenKeyboard';
import './OnScreenKeyboardModal.css';

interface OnScreenKeyboardModalProps {
  initialValue: string;
  title?: string;
  /** Live value updates as keys are pressed (lets the host filter live). */
  onValueChange?: (value: string) => void;
  /** Done pressed — commit the edited text. */
  onCommit: (value: string) => void;
  /** Cancel / Back — discard and close. */
  onCancel: () => void;
}

/**
 * Full-screen on-screen keyboard overlay used when a search box is activated
 * with a controller. Class ends in `-modal` so the spatial-nav engine traps
 * focus inside it; the ✕ close comes after the keys in DOM order so
 * auto-focus lands on a letter key.
 */
export function OnScreenKeyboardModal({
  initialValue,
  title = 'Enter text',
  onValueChange,
  onCommit,
  onCancel,
}: OnScreenKeyboardModalProps) {
  const [value, setValue] = useState(initialValue);
  const original = useRef(initialValue);

  const setValueAndNotify = (next: string) => {
    setValue(next);
    onValueChange?.(next);
  };

  const cancel = () => {
    if (value !== original.current) onValueChange?.(original.current);
    onCancel();
  };

  // The host can be a transformed, clipped toolbar inside another dialog.
  return createPortal(
    <div className="osk-input-overlay" onClick={(event) => {
      event.stopPropagation();
      if (event.target === event.currentTarget) cancel();
    }}>
      <DialogSurface className="osk-input-modal" label={title} onDismiss={cancel}>
        <div className="osk-input-title" data-typing={Boolean(value)}>{title}</div>
        <OnScreenKeyboard
          value={value}
          onKeyPress={(char) => setValueAndNotify(value + char)}
          onBackspace={() => setValueAndNotify(Array.from(value).slice(0, -1).join(''))}
          onClear={() => setValueAndNotify('')}
          onDone={() => onCommit(value)}
          onCancel={cancel}
        />
        <button
          type="button"
          className="modal-close osk-input-close"
          onClick={cancel}
          title={i18n.t('common:close')}
          aria-label={i18n.t('common:close')}
        >
          ✕
        </button>
      </DialogSurface>
    </div>,
    document.body,
  );
}
