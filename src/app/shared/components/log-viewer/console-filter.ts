import {LogLine} from './logcat';

export interface Query {
    /** What a line must contain (lower case). */
    include: string;
    /** Words a line must not contain: each `-word` of the search box. */
    exclude: string[];
}

/** `foo bar -noise -[events]`: the plain words are searched for as typed; each word after a `-` hides the lines that hold it. */
export function parseQuery(search: string): Query {
    const exclude: string[] = [];
    const include = search
        .replace(/(^|\s)-(\S+)/g, (_m, _lead, word: string) => { exclude.push(word.toLowerCase()); return ' '; })
        .trim().replace(/\s+/g, ' ').toLowerCase();
    return {include, exclude};
}

export function matchesQuery(text: string, q: Query): boolean {
    const t = text.toLowerCase();
    return (!q.include || t.includes(q.include)) && !q.exclude.some(x => t.includes(x));
}

export type ShownLine = LogLine & { repeat?: number };

/** The text with every number as `#`, so `time 7236.48` and `time 7240.3` are the same message. */
const shape = (l: LogLine) => `${l.level}|${l.tag}|${l.msg.replace(/\d+(?:\.\d+)?/g, '#')}`;

/** Folds runs of the same message (numbers aside) into one line that carries how many there were. */
export function collapseRepeats(lines: LogLine[]): ShownLine[] {
    const out: ShownLine[] = [];
    let key = '';
    for (const l of lines) {
        const k = shape(l);
        const last = out[out.length - 1];
        if (last && k === key) {
            last.repeat = (last.repeat ?? 1) + 1;
        } else {
            out.push({...l});
            key = k;
        }
    }
    return out;
}
