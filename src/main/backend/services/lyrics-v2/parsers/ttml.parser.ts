import type { Line, Lyrics, LyricsEntry, LyricsResult, SyncLevel, Word, WordUnit } from '../types';

import { formatEnhancedTagMs, formatTimeMs } from './lrc.parser';
import { buildLyricsModel, wordToWordUnit } from './model-utils';

interface AuxTextMap {
    romanizations: Map<string, string>;
    translations: Map<string, string>;
}

interface XmlNode {
    attrs: Record<string, string>;
    children: Array<string | XmlNode>;
    tag: string;
}

export function decodeXmlEntities(text: string): string {
    return text
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&amp;/g, '&');
}

// Legacy compatibility exports for existing unit tests and callers
export function parseTtml(ttml: string): LyricsEntry[] {
    const model = parseTtmlToLyrics(ttml, 'ttml');
    if (!model) return [];
    return model.lines
        .filter((l) => !l.isGap)
        .map((l) => {
            const words: undefined | WordUnit[] = l.words?.map(wordToWordUnit);
            return {
                agent: l.agent,
                bgText: l.bgText,
                bgWords: l.bgWords?.map(wordToWordUnit),
                endTimeMs: l.endMs,
                isBackground: l.background,
                romanization: l.romanization,
                side: l.side,
                text: l.text,
                timeMs: l.startMs,
                translation: l.translation,
                words,
            };
        });
}

export function parseTTML(ttml: string): LyricsResult {
    const lines = parseTtml(ttml);
    const hasWords = lines.some((l) => (l.words?.length ?? 0) > 0);
    const hasSync = lines.some((l) => l.timeMs > 0);
    return {
        isEnhanced: hasWords,
        lines,
        raw: ttml,
        type: hasWords ? 'word' : hasSync ? 'line' : undefined,
    };
}

export function parseTtmlTimestampMs(ts: string | undefined): number {
    if (!ts) return -1;
    const raw = ts.trim();
    if (!raw) return -1;

    // Metric offsets: 123.45s | 1230ms | 1.5m
    const msMatch = raw.match(/^(\d+(?:\.\d+)?)ms$/i);
    if (msMatch) return Math.round(Number(msMatch[1]));

    const sMatch = raw.match(/^(\d+(?:\.\d+)?)s$/i);
    if (sMatch) return Math.round(Number(sMatch[1]) * 1000);

    const mMatch = raw.match(/^(\d+(?:\.\d+)?)m$/i);
    if (mMatch) return Math.round(Number(mMatch[1]) * 60_000);

    // Clock formats: HH:MM:SS.fff | MM:SS.fff | SS.fff | MM:SS:FF
    const parts = raw.split(':');
    if (parts.length === 3) {
        const h = Number(parts[0]);
        const m = Number(parts[1]);
        const s = Number(parts[2]);
        if ([h, m, s].every(Number.isFinite)) {
            return Math.round((h * 3600 + m * 60 + s) * 1000);
        }
    } else if (parts.length === 2) {
        const m = Number(parts[0]);
        const s = Number(parts[1]);
        if (Number.isFinite(m) && Number.isFinite(s)) {
            return Math.round((m * 60 + s) * 1000);
        }
    } else if (parts.length === 1) {
        const s = Number(parts[0]);
        if (Number.isFinite(s)) return Math.round(s * 1000);
    }

    return -1;
}

export function parseTtmlToLyrics(
    ttml: string,
    provider: string,
    opts: { attribution?: string } = {},
): Lyrics | null {
    if (!ttml || typeof ttml !== 'string' || !/<(tt|body|p)\b/i.test(ttml)) {
        return null;
    }

    const root = parseXmlDocument(ttml);
    if (!root) return null;

    const timingAttr = (root.attrs['itunes:timing'] || root.attrs['timing'] || '').toLowerCase();
    const language = root.attrs['xml:lang'] || root.attrs.lang || undefined;
    const auxMaps = extractHeadAuxMaps(root);

    const paragraphs = findAllNodes(root, (n) => localTagName(n.tag) === 'p');
    if (!paragraphs.length) return null;

    const lines: Line[] = [];
    for (const p of paragraphs) {
        const beginMs = parseTtmlTimestampMs(p.attrs.begin);
        const endMs = parseTtmlTimestampMs(p.attrs.end);
        const key = p.attrs['itunes:key'] || p.attrs.key;
        const agent = p.attrs['ttm:agent'] || p.attrs.agent;

        const units = collectParagraphUnits(
            p.children,
            beginMs >= 0 ? beginMs : 0,
            endMs >= 0 ? endMs : beginMs >= 0 ? beginMs : 0,
            false,
        );

        let mainText = units.mainText;
        let mainWords = units.mainWords;
        const bgText = units.inlineBgText || undefined;
        let bgWords = units.bgWords.length ? units.bgWords : undefined;

        if (!mainText && !bgText) continue;

        const effectiveStartMs =
            beginMs >= 0 ? beginMs : (mainWords[0]?.startMs ?? bgWords?.[0]?.startMs ?? 0);
        const effectiveEndMs =
            endMs >= 0
                ? endMs
                : (mainWords[mainWords.length - 1]?.endMs ??
                  bgWords?.[bgWords.length - 1]?.endMs ??
                  0);

        if (
            mainWords.length &&
            hasSquashedWordTimings(effectiveStartMs, effectiveEndMs, mainWords)
        ) {
            mainWords = [];
            bgWords = undefined;
        }

        // Handle background-only paragraphs cleanly
        let isBackgroundLine = false;
        if (!mainText && bgText) {
            mainText = bgText;
            isBackgroundLine = true;
            if (!mainWords.length && bgWords?.length) {
                mainWords = bgWords;
            }
        }

        const translation =
            (key && auxMaps.translations.get(key)) || units.inlineTranslation || undefined;
        const romanization =
            (key && auxMaps.romanizations.get(key)) || units.inlineRomanization || undefined;

        lines.push({
            agent: agent || undefined,
            background: isBackgroundLine || undefined,
            bgText: isBackgroundLine ? undefined : bgText,
            bgWords: isBackgroundLine ? undefined : bgWords,
            endMs: effectiveEndMs,
            romanization,
            startMs: effectiveStartMs,
            text: mainText,
            translation,
            words: mainWords.length ? mainWords : undefined,
        });
    }

    if (!lines.length) return null;

    const anyTimed = lines.some((l) => l.startMs > 0 || (l.words?.length ?? 0) > 0);
    const anyWords = lines.some((l) => (l.words?.length ?? 0) > 0);
    if (!anyWords && !anyTimed) return null;
    const syncHint: SyncLevel = anyWords
        ? timingAttr === 'syllable'
            ? 'syllable'
            : 'word'
        : 'line';

    return buildLyricsModel({
        attribution: opts.attribution,
        language,
        lines,
        provider,
        stripLeadingCredits: false,
        syncLevelHint: syncHint,
    });
}

export function ttmlToLrc(ttml: string): string {
    const entries = parseTtml(ttml);
    if (!entries.length) return '';
    return entries
        .map((line) => {
            const prefix = `${formatTimeMs(line.timeMs)}${line.isBackground ? '{bg}' : ''}`;
            if (line.words?.length) {
                const body = line.words
                    .map((w) => `${formatEnhancedTagMs(Math.round(w.start * 1000))}${w.text}`)
                    .join('');
                return `${prefix}${body}`;
            }
            return `${prefix}${line.text}`;
        })
        .join('\n');
}

function collectParagraphUnits(
    children: Array<string | XmlNode>,
    parentStartMs: number,
    parentEndMs: number,
    parentIsBg: boolean,
): {
    bgWords: Word[];
    inlineBgText: string;
    inlineRomanization: string;
    inlineTranslation: string;
    mainText: string;
    mainWords: Word[];
} {
    const mainWords: Word[] = [];
    const bgWords: Word[] = [];
    let mainText = '';
    let inlineBgText = '';
    let inlineTranslation = '';
    let inlineRomanization = '';

    for (const child of children) {
        if (typeof child === 'string') {
            const hasSpace = /\s/.test(child);
            const trimmed = child.replace(/\s+/g, ' ');
            if (!trimmed.trim()) {
                if (hasSpace) {
                    if (parentIsBg) {
                        if (bgWords.length && !/\s$/.test(bgWords[bgWords.length - 1].text)) {
                            bgWords[bgWords.length - 1].text += ' ';
                        }
                        if (inlineBgText && !/\s$/.test(inlineBgText)) inlineBgText += ' ';
                    } else {
                        if (mainWords.length && !/\s$/.test(mainWords[mainWords.length - 1].text)) {
                            mainWords[mainWords.length - 1].text += ' ';
                        }
                        if (mainText && !/\s$/.test(mainText)) mainText += ' ';
                    }
                }
                continue;
            }
            if (parentIsBg) {
                inlineBgText += trimmed;
            } else {
                mainText += trimmed;
            }
            continue;
        }

        const role = (child.attrs['ttm:role'] || child.attrs['role'] || '').toLowerCase();
        if (role === 'x-translation') {
            const t = getPlainNodeText(child).replace(/\s+/g, ' ').trim();
            if (t) inlineTranslation += (inlineTranslation ? ' ' : '') + t;
            continue;
        }
        if (role === 'x-roman' || role === 'x-transliteration') {
            const r = getPlainNodeText(child).replace(/\s+/g, ' ').trim();
            if (r) inlineRomanization += (inlineRomanization ? ' ' : '') + r;
            continue;
        }

        const isBgNode = parentIsBg || role === 'x-bg';
        const spanBegin = parseTtmlTimestampMs(child.attrs.begin);
        const spanEnd = parseTtmlTimestampMs(child.attrs.end);
        const beginMs = spanBegin >= 0 ? spanBegin : parentStartMs;
        const endMs = spanEnd >= 0 ? spanEnd : parentEndMs;

        // Leaf timed word/syllable span vs nested container span
        const hasChildElements = child.children.some((c) => typeof c !== 'string');
        if (hasChildElements) {
            const nested = collectParagraphUnits(child.children, beginMs, endMs, isBgNode);
            mainWords.push(...nested.mainWords);
            bgWords.push(...nested.bgWords);
            if (nested.mainText) mainText += nested.mainText;
            if (nested.inlineBgText)
                inlineBgText +=
                    (inlineBgText && !/\s$/.test(inlineBgText) ? ' ' : '') + nested.inlineBgText;
            if (nested.inlineTranslation)
                inlineTranslation += (inlineTranslation ? ' ' : '') + nested.inlineTranslation;
            if (nested.inlineRomanization)
                inlineRomanization += (inlineRomanization ? ' ' : '') + nested.inlineRomanization;
            continue;
        }

        const txt = getPlainNodeText(child);
        if (!txt) continue;

        if (isBgNode) {
            inlineBgText += txt;
            if (spanBegin >= 0 && beginMs >= 0) {
                bgWords.push({
                    endMs: Math.max(beginMs, endMs >= 0 ? endMs : beginMs + 250),
                    isBg: true,
                    startMs: beginMs,
                    text: txt,
                });
            }
        } else {
            mainText += txt;
            if (spanBegin >= 0 && beginMs >= 0) {
                mainWords.push({
                    endMs: Math.max(beginMs, endMs >= 0 ? endMs : beginMs + 250),
                    startMs: beginMs,
                    text: txt,
                });
            }
        }
    }

    return {
        bgWords,
        inlineBgText: inlineBgText.replace(/\s+/g, ' ').trim(),
        inlineRomanization: inlineRomanization.trim(),
        inlineTranslation: inlineTranslation.trim(),
        mainText: mainText.replace(/\s+/g, ' ').trim(),
        mainWords,
    };
}

function extractHeadAuxMaps(root: XmlNode): AuxTextMap {
    const translations = new Map<string, string>();
    const romanizations = new Map<string, string>();

    const translationNodes = findAllNodes(root, (n) => localTagName(n.tag) === 'translation');
    for (const trGroup of translationNodes) {
        for (const textNode of findAllNodes(trGroup, (n) => localTagName(n.tag) === 'text')) {
            const key = textNode.attrs['for'] || textNode.attrs['itunes:key'];
            const txt = getPlainNodeText(textNode).replace(/\s+/g, ' ').trim();
            if (key && txt && !translations.has(key)) {
                translations.set(key, txt);
            }
        }
    }

    const translitNodes = findAllNodes(root, (n) => localTagName(n.tag) === 'transliteration');
    for (const trGroup of translitNodes) {
        for (const textNode of findAllNodes(trGroup, (n) => localTagName(n.tag) === 'text')) {
            const key = textNode.attrs['for'] || textNode.attrs['itunes:key'];
            const txt = getPlainNodeText(textNode).replace(/\s+/g, ' ').trim();
            if (key && txt && !romanizations.has(key)) {
                romanizations.set(key, txt);
            }
        }
    }

    return { romanizations, translations };
}

function findAllNodes(
    node: XmlNode,
    predicate: (n: XmlNode) => boolean,
    acc: XmlNode[] = [],
): XmlNode[] {
    if (predicate(node)) acc.push(node);
    for (const child of node.children) {
        if (typeof child !== 'string') findAllNodes(child, predicate, acc);
    }
    return acc;
}

function getPlainNodeText(node: XmlNode): string {
    let out = '';
    for (const child of node.children) {
        if (typeof child === 'string') {
            out += child;
        } else {
            out += getPlainNodeText(child);
        }
    }
    return out;
}

function hasSquashedWordTimings(lineStartMs: number, lineEndMs: number, words: Word[]): boolean {
    const dur = lineEndMs - lineStartMs;
    if (dur < 2000 || words.length < 4) return false;
    const tiny = words.filter(
        (w) => w.endMs - w.startMs <= 15 && w.startMs - lineStartMs <= 150,
    ).length;
    return tiny / words.length >= 0.75;
}

function localTagName(tag: string): string {
    const idx = tag.indexOf(':');
    return (idx >= 0 ? tag.slice(idx + 1) : tag).toLowerCase();
}

function parseAttributes(attrString: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: null | RegExpExecArray;
    while ((m = re.exec(attrString)) !== null) {
        const key = m[1];
        const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
        attrs[key] = val;
    }
    return attrs;
}

function parseXmlDocument(xml: string): null | XmlNode {
    const cleaned = xml
        .replace(/<\?xml[\s\S]*?\?>/gi, '')
        .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '');

    const root: XmlNode = { attrs: {}, children: [], tag: '__root__' };
    const stack: XmlNode[] = [root];

    const tokenRe =
        /<(\/?)([a-zA-Z_][\w:.-]*)((?:\s+[^>"']*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m: null | RegExpExecArray;

    while ((m = tokenRe.exec(cleaned)) !== null) {
        if (m[5] !== undefined) {
            const text = decodeXmlEntities(m[5]);
            stack[stack.length - 1].children.push(text);
            continue;
        }

        const isClosing = m[1] === '/';
        const tag = m[2];
        const attrRaw = m[3] || '';
        const isSelfClosing = m[4] === '/';

        if (isClosing) {
            for (let i = stack.length - 1; i > 0; i--) {
                if (stack[i].tag === tag) {
                    stack.length = i;
                    break;
                }
            }
            continue;
        }

        const node: XmlNode = {
            attrs: parseAttributes(attrRaw),
            children: [],
            tag,
        };
        stack[stack.length - 1].children.push(node);
        if (!isSelfClosing) {
            stack.push(node);
        }
    }

    const ttNode = root.children.find(
        (c): c is XmlNode => typeof c !== 'string' && c.tag.toLowerCase().endsWith('tt'),
    );
    return ttNode ?? root;
}
