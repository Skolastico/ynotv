import { useEffect, useCallback, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { DialogSurface } from './common/DialogSurface';
import i18n from '../i18n';
import './Modal.css';

export type ModalType = 'info' | 'confirm' | 'error' | 'success';

interface ModalProps {
    isOpen: boolean;
    title: string;
    message: string;
    type?: ModalType;
    confirmText?: string;
    cancelText?: string;
    neutralText?: string;
    onConfirm?: (value?: string) => void;
    onCancel?: () => void;
    onNeutral?: () => void;
    onClose?: () => void;
    showInput?: boolean;
    inputPlaceholder?: string;
    initialValue?: string;
    closeOnOverlayClick?: boolean;
}

export function Modal({
    isOpen,
    title,
    message,
    type = 'info',
    confirmText = i18n.t('common:ok'),
    cancelText = i18n.t('common:cancel'),
    neutralText,
    onConfirm,
    onCancel,
    onNeutral,
    onClose,
    showInput = false,
    inputPlaceholder = '',
    initialValue = '',
    closeOnOverlayClick = true,
}: ModalProps) {
    const [inputValue, setInputValue] = useState(initialValue);
    const messageId = useId();

    useEffect(() => {
        setInputValue(initialValue);
    }, [isOpen, initialValue]);

    const handleClose = useCallback(() => {
        onClose?.();
        onCancel?.();
    }, [onClose, onCancel]);

    const handleConfirm = useCallback(() => {
        onClose?.();
        onConfirm?.(showInput ? inputValue : undefined);
    }, [onConfirm, onClose, showInput, inputValue]);

    const handleNeutral = useCallback(() => {
        onClose?.();
        onNeutral?.();
    }, [onNeutral, onClose]);

    if (!isOpen) return null;

    const icon = getIconForType(type);

    return createPortal(
        <div className="modal-overlay confirmation-overlay" onClick={(event) => {
            event.stopPropagation();
            if (event.target === event.currentTarget && closeOnOverlayClick) handleClose();
        }}>
            <DialogSurface className={`modal-container modal-type-${type}`}
                label={title} descriptionId={messageId} onDismiss={handleClose}>
                <div className="modal-header">
                    <div className={`modal-icon modal-icon-${type}`} aria-hidden="true">
                        {icon}
                    </div>
                    <h3 className="modal-title">{title}</h3>
                    <button className="modal-close-btn" onClick={handleClose} aria-label={i18n.t('common:close')}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>

                <div className="modal-body">
                    <p className="modal-message" id={messageId}>{message}</p>
                    {showInput && (
                        <input
                            type="text"
                            className="modal-input"
                            aria-label={inputPlaceholder || title}
                            placeholder={inputPlaceholder}
                            value={inputValue}
                            onChange={(e) => setInputValue(e.target.value)}
                            onKeyDown={(event) => {
                                if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.repeat) return;
                                event.preventDefault();
                                event.stopPropagation();
                                handleConfirm();
                            }}
                            autoFocus
                        />
                    )}
                </div>

                <div className="modal-footer">
                    {type === 'confirm' ? (
                        <>
                            <button
                                className="modal-btn modal-btn-secondary"
                                onClick={handleClose}
                                autoFocus={!showInput}
                            >
                                {cancelText}
                            </button>
                            {neutralText && (
                                <button
                                    className="modal-btn modal-btn-neutral"
                                    onClick={handleNeutral}
                                >
                                    {neutralText}
                                </button>
                            )}
                            <button
                                className="modal-btn modal-btn-primary"
                                onClick={handleConfirm}
                            >
                                {confirmText}
                            </button>
                        </>
                    ) : (
                        <button
                            className="modal-btn modal-btn-primary"
                            onClick={handleConfirm}
                            autoFocus
                        >
                            {confirmText}
                        </button>
                    )}
                </div>
            </DialogSurface>
        </div>,
        document.body
    );
}

function getIconForType(type: ModalType): React.ReactNode {
    switch (type) {
        case 'confirm':
            return (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <path d="M9.2 9a2.8 2.8 0 1 1 4.1 2.5c-1 .6-1.3 1-1.3 2M12 17h.01" strokeLinecap="round" />
                </svg>
            );
        case 'error':
            return (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="15" y1="9" x2="9" y2="15" />
                    <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
            );
        case 'success':
            return (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="9 12 12 15 17 9" />
                </svg>
            );
        default:
            return (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
            );
    }
}

// Hook for using modals

interface ModalState {
    isOpen: boolean;
    title: string;
    message: string;
    type: ModalType;
    confirmText?: string;
    cancelText?: string;
    neutralText?: string;
    showInput?: boolean;
    inputPlaceholder?: string;
    initialValue?: string;
    closeOnOverlayClick?: boolean;
    onConfirm?: (value?: string) => void;
    onCancel?: () => void;
    onNeutral?: () => void;
}

const initialState: ModalState = {
    isOpen: false,
    title: '',
    message: '',
    type: 'info',
    confirmText: i18n.t('common:ok'),
    cancelText: i18n.t('common:cancel'),
};

export function useModal() {
    const [state, setState] = useState<ModalState>(initialState);

    const showModal = useCallback((options: Omit<ModalState, 'isOpen'>) => {
        setState({ ...options, isOpen: true });
    }, []);

    const showInfo = useCallback((title: string, message: string, confirmText = i18n.t('common:ok')) => {
        setState({
            ...initialState,
            isOpen: true,
            title,
            message,
            type: 'info',
            confirmText,
        });
    }, []);

    const showSuccess = useCallback((title: string, message: string, confirmText = i18n.t('common:ok')) => {
        setState({
            ...initialState,
            isOpen: true,
            title,
            message,
            type: 'success',
            confirmText,
        });
    }, []);

    const showError = useCallback((title: string, message: string, confirmText = i18n.t('common:ok')) => {
        setState({
            ...initialState,
            isOpen: true,
            title,
            message,
            type: 'error',
            confirmText,
        });
    }, []);

    const showConfirm = useCallback((
        title: string,
        message: string,
        onConfirm: () => void,
        onCancel?: () => void,
        confirmText = i18n.t('common:confirm'),
        cancelText = i18n.t('common:cancel')
    ) => {
        setState({
            ...initialState,
            isOpen: true,
            title,
            message,
            type: 'confirm',
            confirmText,
            cancelText,
            onConfirm,
            onCancel,
        });
    }, []);

    const showConfirmThree = useCallback((
        title: string,
        message: string,
        onConfirm: () => void,
        onNeutral: () => void,
        onCancel?: () => void,
        confirmText = i18n.t('common:confirm'),
        neutralText = i18n.t('common:ignore'),
        cancelText = i18n.t('common:cancel')
    ) => {
        setState({
            ...initialState,
            isOpen: true,
            title,
            message,
            type: 'confirm',
            confirmText,
            cancelText,
            neutralText,
            onConfirm,
            onNeutral,
            onCancel,
        });
    }, []);

    const showPrompt = useCallback((
        title: string,
        message: string,
        onConfirm: (value: string) => void,
        onCancel?: () => void,
        inputPlaceholder = '',
        initialValue = '',
        confirmText = i18n.t('common:ok'),
        cancelText = i18n.t('common:cancel'),
        closeOnOverlayClick = true
    ) => {
        setState({
            ...initialState,
            isOpen: true,
            title,
            message,
            type: 'confirm', // Use confirm style for prompts
            showInput: true,
            inputPlaceholder,
            initialValue,
            confirmText,
            cancelText,
            closeOnOverlayClick,
            onConfirm: (val) => onConfirm(val || ''),
            onCancel,
        });
    }, []);

    const closeModal = useCallback(() => {
        setState(prev => ({ ...prev, isOpen: false }));
    }, []);

    const ModalComponent = useCallback(() => (
        <Modal
            isOpen={state.isOpen}
            title={state.title}
            message={state.message}
            type={state.type}
            confirmText={state.confirmText}
            cancelText={state.cancelText}
            neutralText={state.neutralText}
            showInput={state.showInput}
            inputPlaceholder={state.inputPlaceholder}
            initialValue={state.initialValue}
            closeOnOverlayClick={state.closeOnOverlayClick}
            onConfirm={state.onConfirm}
            onCancel={state.onCancel}
            onNeutral={state.onNeutral}
            onClose={closeModal}
        />
    ), [state, closeModal]);

    return {
        showModal,
        showInfo,
        showSuccess,
        showError,
        showConfirmThree,
        showConfirm,
        showPrompt,
        closeModal,
        ModalComponent,
        isOpen: state.isOpen,
    };
}

export default Modal;
