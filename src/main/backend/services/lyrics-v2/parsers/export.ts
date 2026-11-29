import type { ExportLyricsFormat, Line, Lyrics } from '../types';

import { formatEnhancedTagMs, formatTimeMs } from './lrc.parser';

export function exportLyricsFromModel(
    lyrics: Lyrics,
    format: ExportLyricsFormat,
    meta?: { album?: string; artist?: string; title?: string },
): string {
    const sungLines = lyrics.lines.filter((l) => !l.isGap && l.text.trim().length > 0);

    if (format === 'txt') {
        if (!sungLines.length) return lyrics.plainText || '';
        return sungLines
            .map((line) => {
                const base = formatLineTextWithBg(line);
                if (line.translation) return `${base}\n${line.translation}`;
                return base;
            })
            .join('\n');
    }

    if (format === 'ttml') {
        const timingMode =
            lyrics.syncLevel === 'word'
                ? 'Word'
                : lyrics.syncLevel === 'syllable'
                  ? 'Syllable'
                  : lyrics.syncLevel === 'line'
                    ? 'Line'
                    : 'None';
        const langAttr = lyrics.language ? ` xml:lang="${escapeXml(lyrics.language)}"` : '';
        const headerMeta: string[] = [];
        if (meta?.title) headerMeta.push(`      <ttm:title>${escapeXml(meta.title)}</ttm:title>`);
        if (meta?.artist) headerMeta.push(`      <ttm:desc>${escapeXml(meta.artist)}</ttm:desc>`);

        const pLines = sungLines.map((line, index) => {
            const key = `L${index + 1}`;
            const agentAttr = line.agent ? ` ttm:agent="${escapeXml(line.agent)}"` : '';
            const beginAttr = ` begin="${formatTtmlTime(line.startMs)}"`;
            const endAttr = ` end="${formatTtmlTime(Math.max(line.endMs, line.startMs))}"`;

            let inner = '';
            if (line.words?.length) {
                inner = line.words
                    .map(
                        (w) =>
                            `<span begin="${formatTtmlTime(w.startMs)}" end="${formatTtmlTime(w.endMs)}">${escapeXml(w.text)}</span>`,
                    )
                    .join('');
            } else {
                inner = escapeXml(line.text);
            }

            if (line.bgWords?.length) {
                const bgSpans = line.bgWords
                    .map(
                        (w) =>
                            `<span begin="${formatTtmlTime(w.startMs)}" end="${formatTtmlTime(w.endMs)}">${escapeXml(w.text)}</span>`,
                    )
                    .join('');
                inner += ` <span ttm:role="x-bg">${bgSpans}</span>`;
            } else if (line.bgText) {
                inner += ` <span ttm:role="x-bg">${escapeXml(line.bgText)}</span>`;
            }

            return `      <p${beginAttr}${endAttr} itunes:key="${key}"${agentAttr}>${inner}</p>`;
        });

        const translations = sungLines
            .map((line, i) =>
                line.translation
                    ? `        <text for="L${i + 1}">${escapeXml(line.translation)}</text>`
                    : '',
            )
            .filter(Boolean);

        const romanizations = sungLines
            .map((line, i) =>
                line.romanization
                    ? `        <text for="L${i + 1}">${escapeXml(line.romanization)}</text>`
                    : '',
            )
            .filter(Boolean);

        const headParts: string[] = [...headerMeta];
        if (translations.length || romanizations.length) {
            headParts.push(
                '      <iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">',
            );
            if (translations.length) {
                headParts.push('        <translations><translation>');
                headParts.push(...translations.map((t) => `  ${t}`));
                headParts.push('        </translation></translations>');
            }
            if (romanizations.length) {
                headParts.push('        <transliterations><transliteration>');
                headParts.push(...romanizations.map((r) => `  ${r}`));
                headParts.push('        </transliteration></transliterations>');
            }
            headParts.push('      </iTunesMetadata>');
        }

        const totalEnd = sungLines.length
            ? Math.max(...sungLines.map((l) => Math.max(l.endMs, l.startMs)))
            : 0;

        return [
            '<?xml version="1.0" encoding="utf-8"?>',
            `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="${timingMode}"${langAttr}>`,
            '  <head>',
            '    <metadata>',
            ...headParts,
            '    </metadata>',
            '  </head>',
            `  <body dur="${formatTtmlTime(totalEnd)}">`,
            '    <div>',
            ...pLines,
            '    </div>',
            '  </body>',
            '</tt>',
        ].join('\n');
    }

    // LRC / eLRC export
    const header: string[] = [];
    if (meta?.title) header.push(`[ti:${meta.title}]`);
    if (meta?.artist) header.push(`[ar:${meta.artist}]`);
    if (meta?.album) header.push(`[al:${meta.album}]`);
    if (lyrics.provider) header.push(`[by:${lyrics.provider}]`);

    const isPlain = lyrics.syncLevel === 'plain';
    const wantEnhanced = format === 'elrc' && !isPlain;

    const bodyLines: string[] = [];
    for (const line of lyrics.lines) {
        if (line.isGap) {
            if (!isPlain && line.startMs > 0) bodyLines.push(formatTimeMs(line.startMs));
            continue;
        }
        const txt = formatLineTextWithBg(line);
        if (!txt) continue;

        if (isPlain) {
            bodyLines.push(txt);
            if (line.translation) bodyLines.push(line.translation);
            continue;
        }

        const stamp = formatTimeMs(line.startMs);
        if (wantEnhanced && line.words?.length) {
            const enhanced = line.words
                .map((w) => `${formatEnhancedTagMs(w.startMs)}${w.text}`)
                .join('');
            bodyLines.push(`${stamp}${enhanced}`);
        } else {
            bodyLines.push(`${stamp}${txt}`);
        }
        if (line.translation) {
            bodyLines.push(line.translation);
        }
    }

    return [...header, ...bodyLines].join('\n');
}

function escapeXml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function formatLineTextWithBg(line: Line): string {
    const main = line.text.trim();
    const bg = line.bgText?.trim();
    if (!bg) return main;
    return main ? `${main} (${bg})` : `(${bg})`;
}

function formatTtmlTime(ms: number): string {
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
