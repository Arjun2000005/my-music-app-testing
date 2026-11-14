/**
 * TTML Parser - Parses TTML (Timed Text Markup Language) to synced lyrics
 *
 * Adapted from src/main/backend/services/lyrics/ttml.parser.ts
 * Compatible with Echo-Music's TTMLParser patterns.
 */

import type { LyricsEntry, WordTimestamp } from '../types';

interface IntermediateUnit {
    end: number; // seconds
    start: number; // seconds
    text: string;
}

interface XmlNode {
    attrs?: Record<string, string>;
    children?: XmlNode[];
    name?: string;
    text?: string;
    type: 'element' | 'text';
}

/**
 * Convert time string (e.g., "1:23.45" or "00:01:23.450") to milliseconds
 */
export function clockToMs(value: null | string | undefined): null | number {
    if (value === undefined || value === null) return null;
    const v = String(value).trim();
    if (!v) return null;
    if (/^[\d.]+ms$/.test(v)) return Math.round(parseFloat(v));
    if (/^[\d.]+s$/.test(v)) return Math.round(parseFloat(v) * 1000);
    const parts = v.split(':');
    let seconds = 0;
    for (const part of parts) {
        const n = parseFloat(part);
        if (!Number.isFinite(n)) return null;
        seconds = seconds * 60 + n;
    }
    return Math.round(seconds * 1000);
}

/**
 * Convert milliseconds to LRC timestamp format
 */
export function formatTimeMs(timeMs: number): string {
    const totalSec = Math.floor(timeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const ms = Math.floor((timeMs % 1000) / 10);
    return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
}

/**
 * Parse TTML XML to LyricsEntry array
 */
export function parseTtml(xml: string): null | { hasWordCues: boolean; lines: LyricsEntry[] } {
    if (!xml || !/<tt[\s>]/i.test(xml)) return null;
    const { root } = parseXml(xml);
    const pElements = findAll(root, 'p');
    if (pElements.length === 0) return { hasWordCues: false, lines: [] };

    const result: LyricsEntry[] = [];
    for (const pElement of pElements) {
        if (pElement.type !== 'element') continue;
        const begin = (pElement.attrs || {})['begin'];
        const beginMs = clockToMs(begin);
        if (!beginMs && begin !== undefined) continue;
        const children = pElement.children || [];
        const words: WordTimestamp[] = collectUnits(children, beginMs || 0);
        const lineText =
            words.length > 0
                ? words
                      .map((w) => w.text)
                      .join(' ')
                      .trim()
                : textContent(pElement).replace(/\s+/g, ' ').trim();
        if (!lineText) continue;
        result.push({
            text: lineText,
            timeMs: beginMs !== null ? beginMs : Math.round((words[0]?.start || 0) * 1000),
            words: words.length > 0 ? words : undefined,
        });
    }
    result.sort((a, b) => a.timeMs - b.timeMs);
    return { hasWordCues: result.some((l) => l.words && l.words.length > 0), lines: result };
}

/**
 * Convert parsed TTML lines to LRC format
 */
export function ttmlToLrc(
    lines: { text: string; timeMs: number; words?: WordTimestamp[] }[],
): string {
    return lines
        .map((line) => {
            const { text, timeMs, words } = line;
            const min = Math.floor(timeMs / 60000);
            const sec = Math.floor((timeMs % 60000) / 1000);
            const cs = Math.floor((timeMs % 1000) / 10);
            let lrc = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
            if (words && words.length > 0) {
                const wordsData = words
                    .map((w) => `${w.text}:${w.start}:${w.end / 1000}`)
                    .join('|');
                lrc += `\n<${wordsData}>`;
            }
            lrc += text;
            return lrc;
        })
        .join('\n');
}

/**
 * Collect word timing units from XML children
 */
function collectUnits(nodes: XmlNode[], parentTimeMs: number): WordTimestamp[] {
    const result: WordTimestamp[] = [];
    for (const child of nodes) {
        if (child.type === 'text') {
            // Handle whitespace between elements
            if (/^\s+$/.test(child.text || '')) {
                // Not needed since WordTimestamp doesn't have space property
            }
            continue;
        }
        if (child.type !== 'element') continue;
        const begin = (child.attrs || {})['begin'];
        const timeMs = begin !== undefined ? clockToMs(begin) : parentTimeMs;
        if (timeMs !== null && !hasTimedDescendant(child)) {
            const raw = textContent(child);
            const core = raw.trim();
            if (!core) continue;
            const endAttr = (child.attrs || {})['end'];
            const endMs = endAttr ? clockToMs(endAttr) : timeMs + 300;
            result.push({
                end: (endMs !== null ? endMs : timeMs + 300) / 1000,
                start: (timeMs !== null ? timeMs : parentTimeMs) / 1000,
                text: core,
            });
            continue;
        }
        collectUnits(child.children || [], parentTimeMs);
    }
    return result;
}

/**
 * Decode HTML entities in text
 */
function decodeEntities(text: string): string {
    if (!text || text.indexOf('&') === -1) return text;
    return text
        .replace(/&#x([0-9a-fA-F]+);/g, (match, body) => {
            const code = parseInt(body, 16);
            if (!Number.isFinite(code)) return match;
            try {
                return String.fromCodePoint(code);
            } catch {
                return match;
            }
        })
        .replace(/&#(\d+);/g, (match, body) => {
            const code = parseInt(body, 10);
            if (!Number.isFinite(code)) return match;
            try {
                return String.fromCodePoint(code);
            } catch {
                return match;
            }
        })
        .replace(/&apos;/g, "'")
        .replace(/"/g, '"')
        .replace(/</g, '<')
        .replace(/>/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&/g, '&');
}

/**
 * Find all elements with given local name
 */
function findAll(node: XmlNode, name: string): XmlNode[] {
    const out: XmlNode[] = [];
    function walk(n: XmlNode) {
        if (n.type === 'element' && localName(n.name) === name) out.push(n);
        for (const c of n.children || []) walk(c);
    }
    walk(node);
    return out;
}

function hasTimedDescendant(node: XmlNode): boolean {
    for (const child of node.children || []) {
        if (child.type !== 'element') continue;
        if ((child.attrs || {})['begin'] !== undefined) return true;
        if (hasTimedDescendant(child)) return true;
    }
    return false;
}

function localName(name?: string): string {
    if (!name) return '';
    const idx = name.indexOf(':');
    return idx === -1 ? name : name.slice(idx + 1);
}

/**
 * Parse XML string to XmlNode tree
 */
function parseXml(src: string): { root: XmlNode; stack: XmlNode[] } {
    const root: XmlNode = { attrs: {}, children: [], name: '#document', type: 'element' };
    const stack: XmlNode[] = [root];
    let i = 0;
    const len = src.length;

    const pushText = (text: string) => {
        if (!text) return;
        const parent = stack[stack.length - 1];
        parent.children?.push({ text: decodeEntities(text), type: 'text' });
    };

    while (i < len) {
        const lt = src.indexOf('<', i);
        if (lt === -1) {
            pushText(src.slice(i));
            break;
        }
        if (lt > i) pushText(src.slice(i, lt));

        if (src.startsWith('<!--', lt)) {
            const end = src.indexOf('-->', lt + 4);
            i = end === -1 ? len : end + 3;
            continue;
        }
        if (src.startsWith('<![CDATA[', lt)) {
            const end = src.indexOf(']]>', lt + 9);
            const text = src.slice(lt + 9, end === -1 ? len : end);
            stack[stack.length - 1].children?.push({ text, type: 'text' });
            i = end === -1 ? len : end + 3;
            continue;
        }
        if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
            const end = src.indexOf('>', lt + 2);
            i = end === -1 ? len : end + 1;
            continue;
        }

        let j = lt + 1;
        let quote: null | string = null;
        while (j < len) {
            const ch = src[j];
            if (quote) {
                if (ch === quote) quote = null;
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === '>') {
                break;
            }
            j++;
        }
        const raw = src.slice(lt + 1, j);
        i = j + 1;

        if (raw[0] === '/') {
            const name = raw.slice(1).trim();
            for (let k = stack.length - 1; k > 0; k--) {
                if (stack[k].name === name) {
                    stack.length = k;
                    break;
                }
            }
            continue;
        }

        const selfClosing = raw.endsWith('/');
        const body = selfClosing ? raw.slice(0, -1) : raw;
        const nameMatch = body.match(/^\s*([^\s/>]+)/);
        if (!nameMatch) continue;

        const attrs: Record<string, string> = {};
        const re = /([^\s="/]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let m: null | RegExpExecArray;
        while ((m = re.exec(body)) !== null) {
            attrs[m[1]] = m[3] !== undefined ? m[3] : m[4];
        }

        const node: XmlNode = { attrs, children: [], name: nameMatch[1], type: 'element' };
        stack[stack.length - 1].children!.push(node);
        if (!selfClosing) stack.push(node);
    }
    return { root, stack };
}

function textContent(node: XmlNode): string {
    if (!node) return '';
    if (node.type === 'text') return node.text || '';
    return (node.children || []).map(textContent).join('');
}
