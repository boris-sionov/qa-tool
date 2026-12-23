import {NetworkCall} from './logcat';

/** The request list's columns, in Charles' Sequence order. */
export type ColumnKey = 'code' | 'method' | 'host' | 'path' | 'start' | 'duration' | 'size' | 'status';

export interface Column {
    key: ColumnKey;
    label: string;
    /** Where the column starts, in px. The reader drags the border to change it. */
    width: number;
    /** The narrowest the border can be dragged to. */
    min: number;
    /** Numbers sit on the right, under a right-aligned label. */
    num?: boolean;
}

export const COLUMNS: readonly Column[] = [
    {key: 'code', label: 'Code', width: 56, min: 40},
    {key: 'method', label: 'Method', width: 72, min: 48},
    {key: 'host', label: 'Host', width: 190, min: 60},
    {key: 'path', label: 'Path', width: 340, min: 60},
    {key: 'start', label: 'Start', width: 84, min: 56},
    {key: 'duration', label: 'Duration', width: 88, min: 60, num: true},
    {key: 'size', label: 'Size', width: 80, min: 50, num: true},
    {key: 'status', label: 'Status', width: 90, min: 56},
];

export interface Sort { key: ColumnKey; dir: 'asc' | 'desc' }

/**
 * What a click on a header does: a new column sorts ascending, a second click on it descending, a third
 * puts the list back in the order the requests came in (the order Charles starts in).
 */
export function nextSort(current: Sort | null, key: ColumnKey): Sort | null {
    if (!current || current.key !== key) return {key, dir: 'asc'};
    return current.dir === 'asc' ? {key, dir: 'desc'} : null;
}

/** A width after dragging a border `delta` px, never below the column's minimum. */
export function resizedWidth(start: number, delta: number, min: number): number {
    return Math.max(min, Math.round(start + delta));
}

/** The grid for a row: each column exactly its own width, then an empty track that takes whatever room is left, so a border moves only its own column. */
export function gridTemplate(widths: readonly number[]): string {
    return `${widths.map(w => `${w}px`).join(' ')} 1fr`;
}

const url = (c: NetworkCall): URL | null => {
    try { return new URL(c.url); } catch { return null; }
};

export const hostOf = (c: NetworkCall): string => url(c)?.host ?? '';

export function pathOf(c: NetworkCall): string {
    const u = url(c);
    return u ? u.pathname + u.search : c.url;
}

/** `HH:MM:SS` of the call, from logcat's `MM-DD HH:MM:SS.mmm`. */
export const startOf = (c: NetworkCall): string => c.time.split(' ')[1]?.split('.')[0] ?? c.time;

export const sizeOf = (c: NetworkCall): string => {
    const n = c.bytes ?? c.resBody.length;
    return !c.status ? '' : n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
};

export const statusOf = (c: NetworkCall): string => c.status === null ? 'Pending' : c.status === 0 ? 'Failed' : 'Complete';

/** What a cell shows, which is also what Copy Cell Value copies. */
export function cellText(c: NetworkCall, key: ColumnKey): string {
    switch (key) {
        case 'code': return c.status === null ? '' : String(c.status);
        case 'method': return c.method;
        case 'host': return hostOf(c);
        case 'path': return pathOf(c);
        case 'start': return startOf(c);
        case 'duration': return c.ms === null ? '' : `${c.ms} ms`;
        case 'size': return sizeOf(c);
        case 'status': return statusOf(c);
    }
}

/** What a column sorts by: numbers as numbers (an empty cell below every real value), text without regard to case. */
function sortValue(c: NetworkCall, key: ColumnKey): string | number {
    switch (key) {
        case 'code': return c.status ?? -1;
        case 'duration': return c.ms ?? -1;
        case 'size': return c.status ? c.bytes ?? c.resBody.length : -1;
        case 'start': return c.time;
        default: return cellText(c, key).toLowerCase();
    }
}

/** The calls ordered by a column; calls that tie keep the order they came in. Without a sort, the list is returned as it is. */
export function sortCalls(calls: NetworkCall[], sort: Sort | null): NetworkCall[] {
    if (!sort) return calls;
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...calls].sort((a, b) => {
        const x = sortValue(a, sort.key);
        const y = sortValue(b, sort.key);
        const by = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, {numeric: true});
        return by !== 0 ? by * sign : a.id - b.id;
    });
}

/** Where a menu opened at the pointer is drawn: moved back inside the window when it would run off an edge. */
export function menuPosition(x: number, y: number, width: number, height: number, vw: number, vh: number): {x: number; y: number} {
    return {x: Math.max(4, Math.min(x, vw - width - 4)), y: Math.max(4, Math.min(y, vh - height - 4))};
}
