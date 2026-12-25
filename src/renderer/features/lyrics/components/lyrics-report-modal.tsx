import type { ClipboardEvent, FormEvent } from 'react';

import { type ContextModalProps } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import styles from './lyrics-report-modal.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import {
    compressOversizedImageIfNeeded,
    resolveFeedbackClientMeta,
} from '/@/renderer/features/feedback/api/feedback-api';
import { type LyricsQueryResult } from '/@/renderer/features/lyrics/api/lyrics-api';
import { submitLyricsReport } from '/@/renderer/features/lyrics/api/lyrics-report-api';
import { usePlayerSong } from '/@/renderer/store';
import { useIsOnline } from '/@/renderer/store/network.store';
import { useProfileStore } from '/@/renderer/store/profile.store';
import { logger } from '/@/renderer/utils/logger';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { DragDropZone } from '/@/shared/components/drag-drop-zone/drag-drop-zone';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Icon } from '/@/shared/components/icon/icon';
import { Textarea } from '/@/shared/components/textarea/textarea';
import { toast } from '/@/shared/components/toast/toast';
import {
    FEEDBACK_EXTENSION_MIME_MAP,
    FEEDBACK_IMAGE_MIME_TYPES,
    formatFeedbackFileSize,
    getFileExtension,
    isFeedbackImageMimeType,
    validateFeedbackAttachmentMeta,
} from '/@/shared/types/feedback';
import {
    LYRICS_REPORT_ISSUE_TYPES,
    LYRICS_REPORT_MAX_MESSAGE_LENGTH,
    type LyricsReportIssueType,
} from '/@/shared/types/lyrics-report';

const LYRICS_REPORT_IMAGE_ACCEPT = FEEDBACK_IMAGE_MIME_TYPES.join(',');

function formatSongDuration(ms?: null | number): string {
    if (!ms || ms <= 0) return '';
    const totalSec = Math.round(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, '0')}`;
}

function isAllowedReportImage(file: File): boolean {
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
    return `lyr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const LyricsReportContextModal = ({
    context,
    id,
}: ContextModalProps<Record<string, never>>) => {
    const queryClient = useQueryClient();
    const currentSong = usePlayerSong();

    const [issueType, setIssueType] = useState<LyricsReportIssueType>('Wrong lyrics');
    const [message, setMessage] = useState('');
    const [attachment, setAttachment] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<null | string>(null);
    const [installId, setInstallId] = useState('');
    const [errorMessage, setErrorMessage] = useState<null | string>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const isOnline = useIsOnline();
    const [submittedId, setSubmittedId] = useState<null | string>(null);

    const submitLockRef = useRef(false);
    const submissionKeyRef = useRef(makeSubmissionKey());
    const resetFileButtonRef = useRef<() => void>(null);

    useEffect(() => {
        if (!attachment || !isAllowedReportImage(attachment)) {
            setPreviewUrl(null);
            return undefined;
        }
        const url = URL.createObjectURL(attachment);
        setPreviewUrl(url);
        return () => {
            URL.revokeObjectURL(url);
        };
    }, [attachment]);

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
            if (!isAllowedReportImage(processed)) {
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
        (event: ClipboardEvent<HTMLFormElement>) => {
            if (isSubmitting || submittedId) return;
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
                                : new File([pasted], `lyrics-screenshot-${Date.now()}.png`, {
                                      type: pasted.type || 'image/png',
                                  });
                        void handleSelectFile(named);
                        break;
                    }
                }
            }
        },
        [handleSelectFile, isSubmitting, submittedId],
    );

    useEffect(() => {
        let active = true;
        void resolveFeedbackClientMeta().then((meta) => {
            if (active) {
                setInstallId(meta.installId);
            }
        });
        return () => {
            active = false;
        };
    }, []);

    const songId = currentSong?.id;
    const serverId = currentSong?._serverId;

    const lyricsMeta = useMemo(() => {
        if (!songId || !serverId) {
            return { source: 'Unknown', syncType: 'None' as const };
        }
        const cached = queryClient.getQueryData<LyricsQueryResult>(
            queryKeys.songs.lyrics(serverId, { songId }),
        );
        const selected = cached?.selected;
        if (!selected) {
            return { source: 'None', syncType: 'None' as const };
        }
        const source =
            'source' in selected && typeof selected.source === 'string' && selected.source
                ? selected.source
                : 'Local';
        const syncType: 'Plain' | 'Synced' = cached.selectedSynced ? 'Synced' : 'Plain';
        return { source, syncType };
    }, [queryClient, serverId, songId]);

    const handleClose = () => {
        context.closeModal(id);
    };

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!currentSong || submitLockRef.current || isSubmitting) {
            return;
        }

        submitLockRef.current = true;
        setIsSubmitting(true);
        setErrorMessage(null);

        try {
            const resolvedInstallId = installId || (await resolveFeedbackClientMeta()).installId;
            const profileName = useProfileStore.getState().displayName?.trim() || undefined;
            const res = await submitLyricsReport({
                album: currentSong.album || undefined,
                artist: currentSong.artistName || 'Unknown',
                attachment,
                duration: formatSongDuration(currentSong.duration) || undefined,
                installId: resolvedInstallId,
                issueType,
                lyricsSource: lyricsMeta.source,
                message: message.trim() || undefined,
                songTitle: currentSong.name || 'Unknown',
                submissionKey: submissionKeyRef.current,
                syncType: lyricsMeta.syncType,
                trackId: currentSong.id,
                username: profileName,
            });

            setSubmittedId(res.submissionId);
            toast.success({
                message: `Lyrics report sent (#${res.submissionId}).`,
                title: 'Report submitted',
            });
        } catch (err: unknown) {
            const msg =
                err instanceof Error ? err.message : 'Failed to submit lyrics report. Try again.';
            setErrorMessage(msg);
            logger.warn('Lyrics report submission failed', { error: msg });
        } finally {
            submitLockRef.current = false;
            setIsSubmitting(false);
        }
    };

    if (!currentSong) {
        return (
            <div className={styles.stack}>
                <div className={styles.emptyNote}>Play a song first to report a lyrics issue.</div>
                <div className={styles.footer}>
                    <Button onClick={handleClose} variant="subtle">
                        Close
                    </Button>
                </div>
            </div>
        );
    }

    if (submittedId) {
        return (
            <div className={styles.successWrap}>
                <div className={styles.successIcon}>
                    <Icon icon="check" size={24} />
                </div>
                <div className={styles.successTitle}>Thanks for reporting!</div>
                <div className={styles.successSub}>Reference ID: #{submittedId}</div>
                <div className={styles.footer}>
                    <Button onClick={handleClose} variant="filled">
                        Done
                    </Button>
                </div>
            </div>
        );
    }

    const durationText = formatSongDuration(currentSong.duration);
    const sourceLabel =
        lyricsMeta.syncType === 'None'
            ? 'No lyrics'
            : `${lyricsMeta.source} · ${lyricsMeta.syncType}`;

    return (
        <form className={styles.stack} onPaste={handlePaste} onSubmit={(e) => void handleSubmit(e)}>
            <div className={styles.songCard}>
                {currentSong.imageUrl && (
                    <img alt="" className={styles.songCover} src={currentSong.imageUrl} />
                )}
                <div className={styles.songMeta}>
                    <div className={styles.songTitle}>{currentSong.name}</div>
                    <div className={styles.songArtist}>
                        {[currentSong.artistName, durationText].filter(Boolean).join(' · ')}
                    </div>
                </div>
                <span className={styles.sourcePill}>{sourceLabel}</span>
            </div>

            <div className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>What went wrong?</span>
                <div className={styles.chipGrid}>
                    {LYRICS_REPORT_ISSUE_TYPES.map((type) => (
                        <button
                            className={clsx(styles.chip, issueType === type && styles.chipActive)}
                            disabled={isSubmitting}
                            key={type}
                            onClick={() => setIssueType(type)}
                            type="button"
                        >
                            {type}
                        </button>
                    ))}
                </div>
            </div>

            <div className={styles.fieldGroup}>
                <div className={styles.fieldLabelRow}>
                    <label className={styles.fieldLabel} htmlFor="lyrics-report-message">
                        Details (optional)
                    </label>
                    <span className={styles.fieldHint}>
                        {message.length}/{LYRICS_REPORT_MAX_MESSAGE_LENGTH}
                    </span>
                </div>
                <Textarea
                    classNames={{ input: styles.textareaInput }}
                    disabled={isSubmitting}
                    id="lyrics-report-message"
                    maxLength={LYRICS_REPORT_MAX_MESSAGE_LENGTH}
                    minRows={3}
                    onChange={(e) => setMessage(e.currentTarget.value)}
                    placeholder="e.g., chorus starts 4 seconds early, wrong song version..."
                    value={message}
                />
            </div>

            <div className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>Screenshot (optional)</span>
                {!attachment ? (
                    <DragDropZone
                        accept={LYRICS_REPORT_IMAGE_ACCEPT}
                        className={styles.uploadRow}
                        mode="file"
                        onFileSelected={(file) => void handleSelectFile(file)}
                    >
                        <div className={styles.uploadInfo}>
                            <div className={styles.uploadIconChip}>
                                <Icon icon="image" size="md" />
                            </div>
                            <span className={styles.uploadTitle}>
                                Drop, paste (Ctrl+V), or choose an image
                            </span>
                        </div>
                        <FileButton
                            accept={LYRICS_REPORT_IMAGE_ACCEPT}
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
                                    Choose file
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
                            <span className={styles.fieldHint}>
                                {formatFeedbackFileSize(attachment.size)}
                            </span>
                        </div>
                        <ActionIcon
                            aria-label="Remove image"
                            disabled={isSubmitting}
                            icon="delete"
                            onClick={handleClearAttachment}
                            tooltip={{ label: 'Remove image' }}
                            type="button"
                            variant="subtle"
                        />
                    </div>
                )}
            </div>

            {!isOnline && (
                <div className={styles.errorBox} role="status">
                    <Icon icon="wifiOff" size={16} />
                    <span>You&apos;re offline - connect to send a report.</span>
                </div>
            )}

            {errorMessage && (
                <div className={styles.errorBox} role="alert">
                    <Icon icon="warn" size={16} />
                    <span>{errorMessage}</span>
                </div>
            )}

            <div className={styles.footer}>
                <Button disabled={isSubmitting} onClick={handleClose} variant="subtle">
                    Cancel
                </Button>
                <Button
                    disabled={!isOnline || isSubmitting}
                    loading={isSubmitting}
                    type="submit"
                    variant="filled"
                >
                    Send Report
                </Button>
            </div>
        </form>
    );
};
