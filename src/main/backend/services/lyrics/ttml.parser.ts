import type { LyricsLine, LyricsWord } from '../../types/music.types';

const NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
};

interface IntermediateUnit {
    endMs: number;
    space: boolean;
    timeMs: number;
    word: string;
}

interface XmlNode {
    attrs?: Record<string, string>;
    children?: XmlNode[];
    name?: string;
    text?: string;
    type: 'element' | 'text';
}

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

export function formatTimeMs(timeMs: number): string {
    const totalSec = Math.floor(timeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const ms = Math.floor((timeMs % 1000) / 10);
    return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
}

export function parseTTML(xml: string): null | { hasWordCues: boolean; lines: LyricsLine[] } {
    if (!xml || !/<tt[\s>]/i.test(xml)) return null;
    const doc = parseXml(xml);
    const ps = findAll(doc, 'p');
    if (ps.length === 0) return null;

    const transliterations = parseTransliterations(doc);
    const result: LyricsLine[] = [];
    let totalWordCues = 0;

    for (const p of ps) {
        const beginMs = clockToMs(attr(p, 'begin'));
        const endMs = clockToMs(attr(p, 'end'));
        const units: IntermediateUnit[] = [];
        collectUnits(p, units);

        let lineText = '';
        if (units.length > 0) {
            lineText = units
                .map((u, idx) => u.word + (u.space && idx < units.length - 1 ? ' ' : ''))
                .join('')
                .trim();
            totalWordCues += units.length;
        } else {
            lineText = textContent(p).replace(/\s+/g, ' ').trim();
        }

        if (!lineText) continue;

        const timeMs = beginMs ?? units[0]?.timeMs ?? 0;
        const words: LyricsWord[] | undefined =
            units.length > 0
                ? units.map((u, idx) => ({
                      endMs:
                          u.endMs > u.timeMs
                              ? u.endMs
                              : (units[idx + 1]?.timeMs ?? (endMs || u.timeMs + 300)),
                      timeMs: u.timeMs,
                      word: u.word + (u.space && idx < units.length - 1 ? ' ' : ''),
                  }))
                : undefined;

        const key = attr(p, 'itunes:key') || attr(p, 'key');
        let romanized: string | undefined;
        let romanizedWords: LyricsWord[] | undefined;
        if (key && transliterations.has(key)) {
            const trans = transliterations.get(key)!;
            if (trans.text !== lineText) {
                romanized = trans.text;
                romanizedWords = trans.words;
            }
        }

        result.push({
            romanized,
            romanizedWords,
            text: lineText,
            timeMs,
            timestamp: formatTimeMs(timeMs),
            words,
        });
    }

    result.sort((a, b) => a.timeMs - b.timeMs);

    // Sanity check: detect defective AI alignments where multiple lines are squashed into milliseconds
    let squashedCount = 0;
    for (let idx = 1; idx < result.length; idx++) {
        const delta = result[idx].timeMs - result[idx - 1].timeMs;
        if (
            delta >= 0 &&
            delta < 250 &&
            result[idx].text.length > 3 &&
            result[idx - 1].text.length > 3
        ) {
            squashedCount++;
        }
    }
    if (squashedCount > 2) {
        return null;
    }

    return {
        hasWordCues: totalWordCues > 0,
        lines: result,
    };
}

function attr(node: XmlNode, name: string): string | undefined {
    if (!node.attrs) return undefined;
    if (node.attrs[name] !== undefined) return node.attrs[name];
    for (const [key, value] of Object.entries(node.attrs)) {
        if (localName(key) === name) return value;
    }
    return undefined;
}

function collectUnits(node: XmlNode, out: IntermediateUnit[]): void {
    for (const child of node.children || []) {
        if (child.type === 'text') {
            const text = child.text || '';
            if (/^\s+$/.test(text)) {
                const last = out[out.length - 1];
                if (last) last.space = true;
            }
            continue;
        }
        if (child.type !== 'element') continue;

        const role = attr(child, 'role');
        if (role === 'x-translation' || role === 'x-roman') continue;

        const begin = attr(child, 'begin');
        if (begin !== undefined && !hasTimedDescendant(child)) {
            const raw = textContent(child);
            const lead = /^\s/.test(raw);
            const trail = /\s$/.test(raw);
            const core = raw.trim();
            const last = out[out.length - 1];
            if (lead && last) last.space = true;
            if (!core) {
                if (trail && last) last.space = true;
                continue;
            }
            const bMs = clockToMs(begin) ?? 0;
            const endAttr = attr(child, 'end');
            const eMs = endAttr ? (clockToMs(endAttr) ?? bMs + 300) : bMs + 300;
            out.push({
                endMs: eMs,
                space: trail,
                timeMs: bMs,
                word: core,
            });
            continue;
        }
        collectUnits(child, out);
    }
}

function decodeEntities(text: string): string {
    if (!text || text.indexOf('&') === -1) return text;
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
        if (body[0] === '#') {
            const code =
                body[1] === 'x' || body[1] === 'X'
                    ? parseInt(body.slice(2), 16)
                    : parseInt(body.slice(1), 10);
            if (!Number.isFinite(code)) return match;
            try {
                return String.fromCodePoint(code);
            } catch {
                return match;
            }
        }
        return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)
            ? NAMED_ENTITIES[body]
            : match;
    });
}

function findAll(node: XmlNode, name: string): XmlNode[] {
    const out: XmlNode[] = [];
    for (const el of walk(node)) {
        if (el !== node && localName(el.name) === name) out.push(el);
    }
    return out;
}

function hasTimedDescendant(node: XmlNode): boolean {
    for (const child of node.children || []) {
        if (child.type !== 'element') continue;
        if (attr(child, 'begin') !== undefined) return true;
        if (hasTimedDescendant(child)) return true;
    }
    return false;
}

function localName(name?: string): string {
    if (!name) return '';
    const idx = name.indexOf(':');
    return idx === -1 ? name : name.slice(idx + 1);
}

function parseAttrs(source: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([^\s=/]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m: null | RegExpExecArray;
    while ((m = re.exec(source)) !== null) {
        attrs[m[1]] = decodeEntities(m[3] !== undefined ? m[3] : m[4]);
    }
    return attrs;
}

function parseTransliterations(doc: XmlNode): Map<string, { text: string; words?: LyricsWord[] }> {
    const map = new Map<string, { text: string; words?: LyricsWord[] }>();
    const transNodes = findAll(doc, 'transliteration');
    for (const tNode of transNodes) {
        const textNodes = findAll(tNode, 'text');
        for (const t of textNodes) {
            const forAttr = attr(t, 'for');
            if (!forAttr) continue;
            const units: IntermediateUnit[] = [];
            collectUnits(t, units);
            let text = '';
            let words: LyricsWord[] | undefined;
            if (units.length > 0) {
                text = units
                    .map((u, idx) => u.word + (u.space && idx < units.length - 1 ? ' ' : ''))
                    .join('')
                    .trim();
                words = units.map((u, idx) => ({
                    endMs:
                        u.endMs > u.timeMs ? u.endMs : (units[idx + 1]?.timeMs ?? u.timeMs + 300),
                    timeMs: u.timeMs,
                    word: u.word + (u.space && idx < units.length - 1 ? ' ' : ''),
                }));
            } else {
                text = textContent(t).replace(/\s+/g, ' ').trim();
            }
            if (text) {
                map.set(forAttr, { text, words });
            }
        }
    }
    return map;
}

function parseXml(src: string): XmlNode {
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
        const node: XmlNode = {
            attrs: parseAttrs(body.slice(nameMatch[0].length)),
            children: [],
            name: nameMatch[1],
            type: 'element',
        };
        stack[stack.length - 1].children?.push(node);
        if (!selfClosing) stack.push(node);
    }
    return root;
}

function textContent(node: XmlNode): string {
    if (!node) return '';
    if (node.type === 'text') return node.text || '';
    return (node.children || []).map(textContent).join('');
}

function* walk(node: XmlNode): Generator<XmlNode> {
    yield node;
    for (const child of node.children || []) {
        if (child.type === 'element') yield* walk(child);
    }
}
