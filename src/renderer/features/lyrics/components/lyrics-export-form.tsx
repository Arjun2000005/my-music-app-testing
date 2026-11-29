import { closeAllModals, openModal } from '@mantine/modals';
import formatDuration from 'format-duration';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import i18n from '/@/i18n/i18n';
import { normalizeLyrics } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { Button } from '/@/shared/components/button/button';
import { Code } from '/@/shared/components/code/code';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { useForm } from '/@/shared/hooks/use-form';
import { FullLyricsMetadata, SynchronizedLyricLine } from '/@/shared/types/domain-types';

type ExportFormat = 'elrc' | 'lrc' | 'ttml' | 'txt';

interface LyricsExportFormProps {
    lyrics: FullLyricsMetadata;
    offsetMs: number;
    synced: boolean;
}

export function exportMetadataFromModel(
    lyrics: FullLyricsMetadata,
    format: ExportFormat,
    offsetMs: number,
    synced: boolean,
): string {
    const effectiveOffset = offsetMs + (lyrics.offsetMs ?? 0);

    if (!Array.isArray(lyrics.lyrics)) {
        const raw = typeof lyrics.lyrics === 'string' ? lyrics.lyrics : '';
        if (format === 'ttml') {
            const lines = raw
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map((l) => `      <p>${escapeXml(l)}</p>`)
                .join('\n');
            return `<?xml version="1.0" encoding="utf-8"?>\n<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="None">\n  <body>\n    <div>\n${lines}\n    </div>\n  </body>\n</tt>`;
        }
        return raw;
    }

    const normalized = normalizeLyrics(lyrics.lyrics);
    if (format === 'txt' || !synced) {
        return normalized.map((l) => l.text).join('\n') + '\n';
    }

    const shifted = normalized.map((l) => shiftLineTime(l, effectiveOffset));

    if (format === 'ttml') {
        const hasWords = shifted.some((l) => l.cueLines?.some((c) => (c.words?.length ?? 0) > 0));
        const timingMode = hasWords ? 'Word' : 'Line';
        const pRows = shifted.map((line, i) => {
            const words = line.cueLines?.flatMap((c) => c.words) ?? [];
            const endMs =
                line.cueLines?.[line.cueLines.length - 1]?.endMs ??
                shifted[i + 1]?.startMs ??
                line.startMs + 3000;
            const inner =
                words.length > 0
                    ? words
                          .map(
                              (w) =>
                                  `<span begin="${formatTtmlClock(w.startMs)}" end="${formatTtmlClock(w.endMs)}">${escapeXml(w.text)}</span>`,
                          )
                          .join('')
                    : escapeXml(line.text);
            return `      <p begin="${formatTtmlClock(line.startMs)}" end="${formatTtmlClock(Math.max(endMs, line.startMs))}">${inner}</p>`;
        });

        const totalEnd = shifted.length ? shifted[shifted.length - 1].startMs + 4000 : 0;
        return [
            '<?xml version="1.0" encoding="utf-8"?>',
            `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="${timingMode}">`,
            '  <head><metadata>',
            `    <ttm:title>${escapeXml(lyrics.name || '')}</ttm:title>`,
            `    <ttm:desc>${escapeXml(lyrics.artist || '')}</ttm:desc>`,
            '  </metadata></head>',
            `  <body dur="${formatTtmlClock(totalEnd)}"><div>`,
            ...pRows,
            '  </div></body>',
            '</tt>',
        ].join('\n');
    }

    const header = [
        `[ar:${lyrics.artist}]`,
        `[ti:${lyrics.name}]`,
        `[by:${lyrics.source}]`,
        `[offset:${effectiveOffset}]`,
    ];

    const body = normalized.map((line) => {
        const stamp = `[${formatDuration(line.startMs, { leading: true, ms: true })}]`;
        if (format === 'elrc') {
            const words = line.cueLines?.flatMap((c) => c.words) ?? [];
            if (words.length > 0) {
                const wordStr = words
                    .map((w) => `${formatEnhancedWordTag(w.startMs)}${w.text}`)
                    .join('');
                return `${stamp}${wordStr}`;
            }
        }
        return `${stamp}${line.text}`;
    });

    return [...header, ...body].join('\n') + '\n';
}

export function lyricsMetadataToLrc(lyrics: FullLyricsMetadata, offsetMs: number, synced: boolean) {
    return exportMetadataFromModel(lyrics, synced ? 'lrc' : 'txt', offsetMs, synced);
}

function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function formatEnhancedWordTag(ms: number): string {
    const safeMs = Math.max(0, Math.round(ms));
    const totalSeconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centis = Math.floor((safeMs % 1000) / 10);
    return `<${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}>`;
}

function formatTtmlClock(ms: number): string {
    const safeMs = Math.max(0, Math.round(ms));
    const totalSeconds = Math.floor(safeMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const millis = safeMs % 1000;
    if (hours > 0) {
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function shiftLineTime(line: SynchronizedLyricLine, shiftMs: number): SynchronizedLyricLine {
    const startMs = Math.max(0, line.startMs + shiftMs);
    if (!line.cueLines?.length) {
        return { ...line, startMs };
    }
    return {
        ...line,
        cueLines: line.cueLines.map((cue) => ({
            ...cue,
            endMs: Math.max(0, cue.endMs + shiftMs),
            startMs: Math.max(0, cue.startMs + shiftMs),
            words: cue.words.map((w) => ({
                ...w,
                endMs: Math.max(0, w.endMs + shiftMs),
                startMs: Math.max(0, w.startMs + shiftMs),
            })),
        })),
        startMs,
    };
}

export const LyricsExportForm = ({ lyrics, offsetMs, synced }: LyricsExportFormProps) => {
    const { t } = useTranslation();

    const hasWordCues = useMemo(
        () =>
            Array.isArray(lyrics.lyrics) &&
            lyrics.lyrics.some((l) => l.cueLines?.some((c) => (c.words?.length ?? 0) > 0)),
        [lyrics.lyrics],
    );

    const form = useForm<{ format: ExportFormat; offsetMs: number }>({
        initialValues: {
            format: synced ? (hasWordCues ? 'elrc' : 'lrc') : 'txt',
            offsetMs,
        },
    });

    const displayedLyrics = useMemo(() => {
        return exportMetadataFromModel(
            lyrics,
            form.values.format,
            Number(form.values.offsetMs) || 0,
            synced && form.values.format !== 'txt',
        );
    }, [form.values.format, form.values.offsetMs, lyrics, synced]);

    const exportLyrics = useCallback(() => {
        const extension = `.${form.values.format}`;
        const lyricFile = new File([displayedLyrics], (lyrics.name || 'lyrics') + extension, {
            type: 'text/plain;charset=utf-8',
        });

        const lyricsFileLink = document.createElement('a');
        const lyricsFileUrl = URL.createObjectURL(lyricFile);
        lyricsFileLink.href = lyricsFileUrl;
        lyricsFileLink.download = lyricFile.name;
        lyricsFileLink.click();

        URL.revokeObjectURL(lyricsFileUrl);
        closeAllModals();
    }, [displayedLyrics, form.values.format, lyrics.name]);

    const formatOptions = useMemo(
        () =>
            synced
                ? [
                      { label: 'LRC (Line Sync)', value: 'lrc' },
                      { label: 'eLRC (Word Sync)', value: 'elrc' },
                      { label: 'TTML (Apple Music XML)', value: 'ttml' },
                      { label: 'TXT (Plain Text)', value: 'txt' },
                  ]
                : [
                      { label: 'TXT (Plain Text)', value: 'txt' },
                      { label: 'TTML (XML)', value: 'ttml' },
                  ],
        [synced],
    );

    return (
        <Stack h="100%" w="100%">
            <form>
                <Group grow>
                    <Select
                        data={formatOptions}
                        label={t('common.format', { defaultValue: 'Format' })}
                        {...form.getInputProps('format')}
                    />
                    {synced && (
                        <NumberInput
                            label={t('form.lyricsExport.input', {
                                context: 'offset',
                            })}
                            {...form.getInputProps('offsetMs')}
                        />
                    )}
                </Group>
            </form>
            <Code block>{displayedLyrics}</Code>
            <Divider />
            <Group justify="flex-end">
                <Button onClick={() => closeAllModals()} variant="default">
                    {t('common.close')}
                </Button>
                <Button onClick={exportLyrics} variant="filled">
                    {t('form.lyricsExport.export')}
                </Button>
            </Group>
        </Stack>
    );
};

export const openLyricsExportModal = ({ lyrics, offsetMs, synced }: LyricsExportFormProps) => {
    openModal({
        children: <LyricsExportForm lyrics={lyrics} offsetMs={offsetMs} synced={synced} />,
        size: 'xl',
        styles: {
            body: {
                height: '600px',
            },
        },
        title: i18n.t('form.lyricsExport.title', { postProcess: 'titleCase' }) as string,
    });
};
