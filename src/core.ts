export type Visibility = 'public' | 'protected' | 'private';

export interface PromotedProperty {
    name: string;
    visibility: Visibility;
    type: string | null;
    docType: string | null;
    start: number;
    end: number;
}

export interface ConstructorInfo {
    paramsStart: number;
    paramsEnd: number;
    end: number;
    indent: string;
    classStart: number;
    classEnd: number;
    properties: PromotedProperty[];
}

export interface Insertion {
    offset: number;
    text: string;
}

const OPENERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSERS = new Set([')', ']', '}']);

function lineEnd(text: string, from: number): number {
    const index = text.indexOf('\n', from);
    return index < 0 ? text.length : index;
}

function skipNonCode(text: string, i: number): number {
    const c = text[i];
    const next = text[i + 1];

    if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < text.length && text[j] !== c) {
            j += text[j] === '\\' ? 2 : 1;
        }
        return j + 1;
    }
    if (c === '/' && next === '/') {
        return lineEnd(text, i);
    }
    if (c === '#' && next !== '[') {
        return lineEnd(text, i);
    }
    if (c === '/' && next === '*') {
        const close = text.indexOf('*/', i + 2);
        return close < 0 ? text.length : close + 2;
    }

    return -1;
}

function findMatching(text: string, open: number, limit = text.length): number {
    let depth = 0;
    let i = open;

    while (i < limit) {
        const skipped = skipNonCode(text, i);
        if (skipped >= 0) {
            i = skipped;
            continue;
        }

        const c = text[i];
        if (c in OPENERS) {
            depth++;
        } else if (CLOSERS.has(c)) {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
        i++;
    }

    return -1;
}

function stripNonCode(text: string): string {
    let result = '';
    let i = 0;

    while (i < text.length) {
        const c = text[i];
        if (c === '#' && text[i + 1] === '[') {
            const close = findMatching(text, i + 1);
            i = close < 0 ? text.length : close + 1;
            result += ' ';
            continue;
        }
        if (c === "'" || c === '"') {
            const end = skipNonCode(text, i);
            result += text.slice(i, end);
            i = end;
            continue;
        }

        const skipped = skipNonCode(text, i);
        if (skipped >= 0) {
            result += ' ';
            i = skipped;
            continue;
        }

        result += c;
        i++;
    }

    return result;
}

function splitTopLevel(text: string, start: number, end: number): Array<[number, number]> {
    const parts: Array<[number, number]> = [];
    let depth = 0;
    let partStart = start;
    let i = start;

    while (i < end) {
        const skipped = skipNonCode(text, i);
        if (skipped >= 0) {
            i = skipped;
            continue;
        }

        const c = text[i];
        if (c in OPENERS) {
            depth++;
        } else if (CLOSERS.has(c)) {
            depth--;
        } else if (c === ',' && depth === 0) {
            parts.push([partStart, i]);
            partStart = i + 1;
        }
        i++;
    }

    parts.push([partStart, end]);

    return parts.filter(([from, to]) => stripNonCode(text.slice(from, to)).trim() !== '');
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function docTypeFor(docBlock: string | null, name: string): string | null {
    if (docBlock === null) {
        return null;
    }

    const match = new RegExp(`@param\\s+([^\\n]+?)\\s+&?(?:\\.\\.\\.)?\\$${escapeRegExp(name)}\\b`).exec(docBlock);

    return match ? match[1].trim() : null;
}

function parseParameter(text: string, start: number, end: number, docBlock: string | null): PromotedProperty | null {
    let rest = stripNonCode(text.slice(start, end)).trim();
    let visibility: Visibility | null = null;
    let sawSetVisibility = false;
    const modifier = /^(?:(public|protected|private)(\(set\))?|readonly|final)\s+/i;

    for (let match = modifier.exec(rest); match !== null; match = modifier.exec(rest)) {
        if (match[1] !== undefined && match[2] === undefined) {
            visibility = match[1].toLowerCase() as Visibility;
        } else if (match[2] !== undefined) {
            sawSetVisibility = true;
        }
        rest = rest.slice(match[0].length);
    }

    if (visibility === null && sawSetVisibility) {
        visibility = 'public';
    }
    if (visibility === null) {
        return null;
    }

    const declaration = /^(.*?)\s*&?\s*(?:\.\.\.)?\s*\$([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)/s.exec(rest);
    if (declaration === null) {
        return null;
    }

    const type = declaration[1].replace(/\s+/g, ' ').trim();
    const name = declaration[2];

    return {
        name,
        visibility,
        type: type === '' ? null : type,
        docType: docTypeFor(docBlock, name),
        start,
        end,
    };
}

function lineStart(text: string, offset: number): number {
    return text.lastIndexOf('\n', offset - 1) + 1;
}

function docBlockBefore(text: string, offset: number): string | null {
    const before = text.slice(0, lineStart(text, offset)).trimEnd();
    if (!before.endsWith('*/')) {
        return null;
    }

    const open = before.lastIndexOf('/**');

    return open < 0 ? null : before.slice(open);
}

function enclosingClass(text: string, offset: number): [number, number] {
    const declaration = /\b(?:class|trait|enum)\s+[A-Za-z_][\w]*[^{;]*\{/gi;
    let best: [number, number] = [0, text.length];

    for (let match = declaration.exec(text); match !== null; match = declaration.exec(text)) {
        const open = match.index + match[0].length - 1;
        if (open > offset) {
            break;
        }

        const close = findMatching(text, open);
        if (close > offset) {
            best = [open, close];
        }
    }

    return best;
}

function bodyEnd(text: string, afterParams: number, limit: number): number {
    for (let i = afterParams; i < limit; i++) {
        const c = text[i];
        if (c === ';') {
            return i + 1;
        }
        if (c === '{') {
            const close = findMatching(text, i, limit + 1);
            return close < 0 ? -1 : close + 1;
        }
    }

    return -1;
}

export function analyze(text: string): ConstructorInfo[] {
    const constructors: ConstructorInfo[] = [];
    const declaration = /\bfunction\s+__construct\s*\(/gi;

    for (let match = declaration.exec(text); match !== null; match = declaration.exec(text)) {
        const open = match.index + match[0].length - 1;
        const close = findMatching(text, open);
        if (close < 0) {
            continue;
        }

        const [classStart, classEnd] = enclosingClass(text, match.index);
        const end = bodyEnd(text, close + 1, classEnd);
        if (end < 0) {
            continue;
        }

        const start = lineStart(text, match.index);
        const indent = /^[ \t]*/.exec(text.slice(start))?.[0] ?? '';
        const docBlock = docBlockBefore(text, match.index);

        const properties = splitTopLevel(text, open + 1, close)
            .map(([from, to]) => parseParameter(text, from, to, docBlock))
            .filter((property): property is PromotedProperty => property !== null);

        constructors.push({
            paramsStart: open + 1,
            paramsEnd: close,
            end,
            indent,
            classStart,
            classEnd,
            properties,
        });
    }

    return constructors;
}

function methodEnd(text: string, constructor: ConstructorInfo, name: string): number | null {
    const body = text.slice(constructor.classStart, constructor.classEnd);
    const declaration = new RegExp(`\\bfunction\\s+&?\\s*${escapeRegExp(name)}\\s*\\(`, 'i').exec(body);
    if (declaration === null) {
        return null;
    }

    const open = constructor.classStart + declaration.index + declaration[0].length - 1;
    const close = findMatching(text, open, constructor.classEnd);
    if (close < 0) {
        return null;
    }

    const end = bodyEnd(text, close + 1, constructor.classEnd);

    return end < 0 ? null : end;
}

export function needsGetter(property: PromotedProperty): boolean {
    return property.visibility !== 'public';
}

export function missingGetters(text: string, constructor: ConstructorInfo): PromotedProperty[] {
    return constructor.properties.filter(
        (property) => needsGetter(property) && methodEnd(text, constructor, property.name) === null,
    );
}

function indentUnit(indent: string): string {
    if (indent.includes('\t')) {
        return '\t';
    }

    return indent === '' ? '    ' : indent;
}

function normalizeType(type: string | null): string {
    return (type ?? '').replace(/\s+/g, '').toLowerCase();
}

export function renderGetter(property: PromotedProperty, indent: string, eol: string): string {
    const lines: string[] = [];

    if (property.docType !== null && normalizeType(property.docType) !== normalizeType(property.type)) {
        lines.push(`${indent}/** @return ${property.docType} */`);
    }

    lines.push(`${indent}public function ${property.name}()${property.type === null ? '' : `: ${property.type}`}`);
    lines.push(`${indent}{`);
    lines.push(`${indent}${indentUnit(indent)}return $this->${property.name};`);
    lines.push(`${indent}}`);

    return lines.join(eol);
}

export function planGetters(text: string, constructor: ConstructorInfo, names?: readonly string[]): Insertion[] {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const missing = new Set(missingGetters(text, constructor).map((property) => property.name));
    const targets = new Set(names === undefined ? missing : names.filter((name) => missing.has(name)));

    const byOffset = new Map<number, string[]>();
    let anchor = constructor.end;

    for (const property of constructor.properties) {
        if (targets.has(property.name)) {
            const getters = byOffset.get(anchor) ?? [];
            getters.push(renderGetter(property, constructor.indent, eol));
            byOffset.set(anchor, getters);
            continue;
        }

        const existing = methodEnd(text, constructor, property.name);
        if (existing !== null) {
            anchor = Math.max(anchor, existing);
        }
    }

    return [...byOffset.entries()]
        .map(([offset, getters]) => ({
            offset,
            text: getters.map((getter) => `${eol}${eol}${getter}`).join(''),
        }))
        .sort((a, b) => a.offset - b.offset);
}

export function applyInsertions(text: string, insertions: readonly Insertion[]): string {
    return [...insertions]
        .sort((a, b) => b.offset - a.offset)
        .reduce((result, insertion) => result.slice(0, insertion.offset) + insertion.text + result.slice(insertion.offset), text);
}

export function constructorAt(constructors: readonly ConstructorInfo[], offset: number): ConstructorInfo | null {
    return constructors.find((constructor) => offset >= constructor.paramsStart && offset <= constructor.paramsEnd) ?? null;
}

export function constructorInClass(constructors: readonly ConstructorInfo[], offset: number): ConstructorInfo | null {
    return constructors.find((constructor) => offset >= constructor.classStart && offset <= constructor.classEnd)
        ?? constructors[0]
        ?? null;
}

export function propertyAt(constructor: ConstructorInfo, offset: number): PromotedProperty | null {
    return constructor.properties.find((property) => offset >= property.start && offset <= property.end) ?? null;
}
