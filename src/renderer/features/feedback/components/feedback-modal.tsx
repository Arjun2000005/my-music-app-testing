import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react';

import { type ContextModalProps, openContextModal } from '@mantine/modals';
import clsx from 'clsx';
import i18next from 'i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './feedback-modal.module.css';

import {
    compressOversizedImageIfNeeded,
    resolveFeedbackClientMeta,
    submitFeedbackReport,
} from '/@/renderer/features/feedback/api/feedback-api';
import { useProfileStore } from '/@/renderer/store/profile.store';
import { logger } from '/@/renderer/utils/logger';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { DragDropZone } from '/@/shared/components/drag-drop-zone/drag-drop-zone';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { Textarea } from '/@/shared/components/textarea/textarea';
import { toast } from '/@/shared/components/toast/toast';
import {
    FEEDBACK_EXTENSION_MIME_MAP,
    FEEDBACK_IMAGE_MIME_TYPES,
    FEEDBACK_MAX_MESSAGE_LENGTH,
    FEEDBACK_MIN_MESSAGE_LENGTH,
    type FeedbackClientMeta,
    type FeedbackType,
    formatFeedbackFileSize,
    getFileExtension,
    isFeedbackImageMimeType,
    validateFeedbackAttachmentMeta,
} from '/@/shared/types/feedback';

const FEEDBACK_IMAGE_ACCEPT = FEEDBACK_IMAGE_MIME_TYPES.join(',');

function isAllowedFeedbackImage(file: File): boolean {
    if (isFeedbackImageMimeType(file.type)) {
        return true;
    }
    if (file.type) {
        return false;
    }
    const extMimes = FEEDBACK_EXTENSION_MIME_MAP[getFileExtension(file.name)];
    return Boolean(extMimes?.some((mime) => isFeedbackImageMimeType(mime)));
}

function makeSubmissionKey(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `sub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const openFeedbackModal = () => {
    openContextModal({
        centered: true,
        closeOnClickOutside: false,
        innerProps: {},
        modal: 'feedback',
        size: '650px',
        styles: {
            body: {
                padding: '6px 26px 24px',
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '16px',
                boxShadow: '0 24px 64px rgb(0 0 0 / 55%)',
                maxWidth: 'min(650px, calc(100vw - 32px))',
                width: '100%',
            },
            header: {
                padding: '20px 26px 10px',
            },
            title: {
                fontSize: '22px',
                fontWeight: 700,
                letterSpacing: '-0.015em',
                textAlign: 'left',
            },
        },
        title: i18next.t('feedback.title'),
        transitionProps: {
            transition: 'pop',
        },
    });
};

export const FeedbackContextModal = ({ context, id }: ContextModalProps<Record<string, never>>) => {
    const { t } = useTranslation();
    const [submissionType, setSubmissionType] = useState<FeedbackType>('Feedback');
    const [message, setMessage] = useState('');
    const [attachment, setAttachment] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<null | string>(null);
    const [clientMeta, setClientMeta] = useState<FeedbackClientMeta | null>(null);
    const [errorMessage, setErrorMessage] = useState<null | string>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isSubmitted, setIsSubmitted] = useState(false);

    const submitLockRef = useRef(false);
    const submissionKeyRef = useRef(makeSubmissionKey());
    const resetFileButtonRef = useRef<() => void>(null);

    useEffect(() => {
        let mounted = true;
        void resolveFeedbackClientMeta().then((meta) => {
            if (mounted) {
                setClientMeta(meta);
            }
        });
        return () => {
            mounted = false;
        };
    }, []);

    useEffect(() => {
        if (!attachment || !isAllowedFeedbackImage(attachment)) {
            setPreviewUrl(null);
            return undefined;
        }
        const url = URL.createObjectURL(attachment);
        setPreviewUrl(url);
        return () => {
            URL.revokeObjectURL(url);
        };
    }, [attachment]);

    const closeThisModal = useCallback(() => {
        if (isSubmitting) return;
        context.closeModal(id);
    }, [context, id, isSubmitting]);

    const handleClearAttachment = useCallback(() => {
        setAttachment(null);
        setErrorMessage(null);
        submissionKeyRef.current = makeSubmissionKey();
        resetFileButtonRef.current?.();
    }, []);

    const handleSelectFile = useCallback(async (file: File | null) => {
        if (!file) return;
        setErrorMessage(null);

        try {
            const processed = await compressOversizedImageIfNeeded(file);
            if (!isAllowedFeedbackImage(processed)) {
                setErrorMessage('Please select a valid image file (PNG, JPG, WEBP, or GIF).');
                resetFileButtonRef.current?.();
                return;
            }
            const validation = validateFeedbackAttachmentMeta({
                filename: processed.name,
                mimeType: processed.type,
                sizeBytes: processed.size,
            });
            if (!validation.valid) {
                setErrorMessage(validation.error || 'Invalid image attachment.');
                resetFileButtonRef.current?.();
                return;
            }
            setAttachment(processed);
            submissionKeyRef.current = makeSubmissionKey();
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to attach image.';
            setErrorMessage(msg);
            resetFileButtonRef.current?.();
        }
    }, []);

    const handlePaste = useCallback(
        (event: ClipboardEvent<HTMLDivElement>) => {
            if (isSubmitting || isSubmitted) return;
            const items = event.clipboardData?.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                    const pasted = item.getAsFile();
                    if (pasted) {
                        event.preventDefault();
                        const named =
                            pasted.name && pasted.name !== 'image.png'
                                ? pasted
                                : new File([pasted], `screenshot-${Date.now()}.png`, {
                                      type: pasted.type || 'image/png',
                                  });
                        void handleSelectFile(named);
                        break;
                    }
                }
            }
        },
        [handleSelectFile, isSubmitted, isSubmitting],
    );

    const handleMessageChange = useCallback((value: string) => {
        setMessage(value);
        setErrorMessage(null);
        submissionKeyRef.current = makeSubmissionKey();
    }, []);

    const handleTypeChange = useCallback((nextValue: FeedbackType) => {
        setSubmissionType(nextValue);
        setErrorMessage(null);
        submissionKeyRef.current = makeSubmissionKey();
    }, []);

    const submitForm = useCallback(async () => {
        if (submitLockRef.current || isSubmitting) {
            return;
        }

        const trimmed = message.trim();
        if (trimmed.length < FEEDBACK_MIN_MESSAGE_LENGTH) {
            setErrorMessage('Please enter a message before submitting.');
            return;
        }

        if (trimmed.length > FEEDBACK_MAX_MESSAGE_LENGTH) {
            setErrorMessage(`Message cannot exceed ${FEEDBACK_MAX_MESSAGE_LENGTH} characters.`);
            return;
        }

        submitLockRef.current = true;
        setIsSubmitting(true);
        setErrorMessage(null);

        try {
            const meta = clientMeta ?? (await resolveFeedbackClientMeta());
            if (!clientMeta) {
                setClientMeta(meta);
            }

            await submitFeedbackReport({
                attachment,
                installId: meta.installId,
                message: trimmed,
                submissionKey: submissionKeyRef.current,
                type: submissionType,
                username: useProfileStore.getState().displayName,
            });

            const successSubtitle =
                submissionType === 'Issue'
                    ? t('feedback.successSubtitleIssue')
                    : t('feedback.successSubtitleFeedback');
            setIsSubmitted(true);
            toast.success({
                message: successSubtitle,
                title: t('feedback.successTitle'),
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to submit report.';
            logger.warn('Feedback submission failed', { error: msg, type: submissionType });
            setErrorMessage(msg);
            toast.error({
                message: msg,
                title: 'Submission failed',
            });
        } finally {
            submitLockRef.current = false;
            setIsSubmitting(false);
        }
    }, [attachment, clientMeta, isSubmitting, message, submissionType, t]);

    const handleFormSubmit = useCallback(
        (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void submitForm();
        },
        [submitForm],
    );

    const handleTextareaKeyDown = useCallback(
        (event: KeyboardEvent<HTMLTextAreaElement>) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                void submitForm();
            }
        },
        [submitForm],
    );

    const handleResetForAnother = useCallback(() => {
        setMessage('');
        setAttachment(null);
        setErrorMessage(null);
        setIsSubmitted(false);
        submissionKeyRef.current = makeSubmissionKey();
        resetFileButtonRef.current?.();
    }, []);

    if (isSubmitted) {
        const successSubtitle =
            submissionType === 'Issue'
                ? t('feedback.successSubtitleIssue')
                : t('feedback.successSubtitleFeedback');

        return (
            <div className={styles.successCard} role="status">
                <div className={styles.successIconRing}>
                    <Icon icon="check" size="xl" />
                </div>
                <h3 className={styles.successTitle}>{t('feedback.successTitle')}</h3>
                <p className={styles.successSubtitle}>{successSubtitle}</p>
                <div className={styles.successActions}>
                    <Button onClick={handleResetForAnother} size="md" variant="default">
                        {t('feedback.submitAnother')}
                    </Button>
                    <Button onClick={() => context.closeModal(id)} size="md" variant="filled">
                        {t('feedback.close')}
                    </Button>
                </div>
            </div>
        );
    }

    const trimmedLength = message.trim().length;
    const isSubmitDisabled = isSubmitting || trimmedLength < FEEDBACK_MIN_MESSAGE_LENGTH;

    return (
        <form noValidate onSubmit={handleFormSubmit}>
            <div className={styles.formStack} onPaste={handlePaste}>
                <div className={styles.fieldGroup}>
                    <span className={styles.fieldLabel}>{t('feedback.typeLabel')}</span>
                    <div
                        aria-label={t('feedback.typeLabel')}
                        className={styles.typeTrack}
                        role="radiogroup"
                    >
                        {(
                            [
                                {
                                    icon: 'feedback',
                                    label: t('feedback.typeFeedback'),
                                    value: 'Feedback',
                                },
                                { icon: 'bug', label: t('feedback.typeIssue'), value: 'Issue' },
                            ] as const
                        ).map((option) => {
                            const isActive = submissionType === option.value;
                            return (
                                <button
                                    aria-checked={isActive}
                                    className={clsx(styles.typeOption, {
                                        [styles.typeOptionActive]: isActive,
                                    })}
                                    disabled={isSubmitting}
                                    key={option.value}
                                    onClick={() => handleTypeChange(option.value)}
                                    role="radio"
                                    type="button"
                                >
                                    <Icon
                                        className={clsx({ [styles.typeIconActive]: isActive })}
                                        icon={option.icon}
                                        size="sm"
                                    />
                                    <span>{option.label}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className={styles.fieldGroup}>
                    <Textarea
                        aria-describedby={errorMessage ? 'feedback-form-error' : undefined}
                        autosize
                        classNames={{ input: styles.textareaInput, label: styles.fieldLabel }}
                        data-autofocus
                        disabled={isSubmitting}
                        label={t('feedback.messageLabel')}
                        maxLength={FEEDBACK_MAX_MESSAGE_LENGTH}
                        maxRows={9}
                        minRows={5}
                        onChange={(e) => handleMessageChange(e.currentTarget.value)}
                        onKeyDown={handleTextareaKeyDown}
                        placeholder={
                            submissionType === 'Feedback'
                                ? t('feedback.messagePlaceholderFeedback')
                                : t('feedback.messagePlaceholderIssue')
                        }
                        required
                        value={message}
                    />
                    <div className={styles.messageFooter}>
                        <Text isMuted size="sm">
                            Ctrl+Enter to submit
                        </Text>
                        <span className={styles.charCount}>
                            {message.length} / {FEEDBACK_MAX_MESSAGE_LENGTH}
                        </span>
                    </div>
                </div>

                <div className={styles.fieldGroup}>
                    <span className={styles.fieldLabel}>{t('feedback.attachmentLabel')}</span>

                    {!attachment ? (
                        <DragDropZone
                            accept={FEEDBACK_IMAGE_ACCEPT}
                            className={styles.uploadRow}
                            mode="file"
                            onFileSelected={(file) => void handleSelectFile(file)}
                        >
                            <div className={styles.uploadInfo}>
                                <div className={styles.uploadIconChip}>
                                    <Icon icon="image" size="md" />
                                </div>
                                <span className={styles.uploadTitle}>
                                    {t('feedback.attachmentUpload')}
                                </span>
                            </div>
                            <FileButton
                                accept={FEEDBACK_IMAGE_ACCEPT}
                                disabled={isSubmitting}
                                onChange={(file) => void handleSelectFile(file)}
                                resetRef={resetFileButtonRef}
                            >
                                {(props) => (
                                    <Button
                                        {...props}
                                        disabled={isSubmitting}
                                        leftSection={<Icon icon="upload" size="xs" />}
                                        size="sm"
                                        type="button"
                                        variant="default"
                                    >
                                        {t('feedback.attachmentChooseFile')}
                                    </Button>
                                )}
                            </FileButton>
                        </DragDropZone>
                    ) : (
                        <div className={styles.previewCard}>
                            {previewUrl ? (
                                <img
                                    alt={attachment.name}
                                    className={styles.previewThumb}
                                    src={previewUrl}
                                />
                            ) : (
                                <div className={styles.previewFileBadge}>
                                    <Icon icon="image" size="lg" />
                                </div>
                            )}
                            <div className={styles.previewMeta}>
                                <div className={styles.previewName} title={attachment.name}>
                                    {attachment.name}
                                </div>
                                <Text isMuted size="sm">
                                    {formatFeedbackFileSize(attachment.size)}
                                </Text>
                            </div>
                            <ActionIcon
                                aria-label={t('feedback.attachmentRemove')}
                                disabled={isSubmitting}
                                icon="delete"
                                onClick={handleClearAttachment}
                                tooltip={{ label: t('feedback.attachmentRemove') }}
                                type="button"
                                variant="subtle"
                            />
                        </div>
                    )}
                </div>

                {errorMessage && (
                    <div className={styles.bannerError} id="feedback-form-error" role="alert">
                        <Icon color="error" icon="warn" size="md" style={{ flexShrink: 0 }} />
                        <span>{errorMessage}</span>
                    </div>
                )}

                <div className={styles.actionsRow}>
                    <Button
                        disabled={isSubmitting}
                        onClick={closeThisModal}
                        size="md"
                        type="button"
                        variant="default"
                    >
                        {t('feedback.cancel')}
                    </Button>
                    <Button
                        disabled={isSubmitDisabled}
                        leftSection={<Icon icon="send" size="sm" />}
                        loading={isSubmitting}
                        size="md"
                        type="submit"
                        variant="filled"
                    >
                        {isSubmitting ? t('feedback.submitting') : t('feedback.submit')}
                    </Button>
                </div>
            </div>
        </form>
    );
};
