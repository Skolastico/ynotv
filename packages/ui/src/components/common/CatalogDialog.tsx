import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isMouseBackButtonActive } from '../../constants/shortcuts';
import { useSettingsStore } from '../../stores/settingsStore';
import { DialogSurface } from './DialogSurface';
import './CatalogDialog.css';

interface CatalogDialogProps {
  className: string;
  label: string;
  onDismiss: () => void;
  children: ReactNode;
}

/** A transformed catalog page clips fixed descendants below the title bar.
 * Keep the backdrop outside the page and apply the user's scale once. */
export function CatalogDialog({ className, label, onDismiss, children }: CatalogDialogProps) {
  return createPortal(
    <div
      className="catalog-dialog-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
      onMouseDown={(event) => {
        if (isMouseBackButtonActive(useSettingsStore.getState().shortcuts, event.button)) {
          event.stopPropagation();
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      <DialogSurface className={`catalog-dialog ${className}`} label={label} onDismiss={onDismiss}>
        {children}
      </DialogSurface>
    </div>,
    document.body,
  );
}
