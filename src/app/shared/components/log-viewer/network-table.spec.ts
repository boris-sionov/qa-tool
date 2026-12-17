import {NetworkCall} from './logcat';
import {cellText, COLUMNS, gridTemplate, menuPosition, nextSort, resizedWidth, sortCalls} from './network-table';

const call = (id: number, over: Partial<NetworkCall> = {}): NetworkCall => ({
    id, time: `12-18 23:57:${String(id).padStart(2, '0')}.000`, method: 'POST', url: `https://infinity.tv/p${id}?a=1`, reqHeaders: [], reqBody: '',
    status: 200, ms: 100, resHeaders: [], resBody: '', ...over,
});
const ids = (calls: NetworkCall[]) => calls.map(c => c.id);

describe('network table', () => {
    describe('nextSort', () => {
        it('goes ascending, descending, then back to the order the requests came in', () => {
            const a = nextSort(null, 'host');
            expect(a).toEqual({key: 'host', dir: 'asc'});
            const d = nextSort(a, 'host');
            expect(d).toEqual({key: 'host', dir: 'desc'});
            expect(nextSort(d, 'host')).toBeNull();
        });
        it('starts a different column ascending', () => {
            expect(nextSort({key: 'host', dir: 'desc'}, 'size')).toEqual({key: 'size', dir: 'asc'});
        });
    });

    describe('sortCalls', () => {
        it('leaves the list alone without a sort', () => {
            const calls = [call(2), call(1)];
            expect(sortCalls(calls, null)).toBe(calls);
        });
        it('sorts numbers as numbers, with calls that have no value first when ascending', () => {
            const calls = [call(1, {ms: 227}), call(2, {ms: 94}), call(3, {ms: null, status: null}), call(4, {ms: 1000})];
            expect(ids(sortCalls(calls, {key: 'duration', dir: 'asc'}))).toEqual([3, 2, 1, 4]);
            expect(ids(sortCalls(calls, {key: 'duration', dir: 'desc'}))).toEqual([4, 1, 2, 3]);
        });
        it('sorts text without regard to case and keeps ties in arrival order', () => {
            const calls = [call(1, {method: 'POST'}), call(2, {method: 'get'}), call(3, {method: 'POST'})];
            expect(ids(sortCalls(calls, {key: 'method', dir: 'asc'}))).toEqual([2, 1, 3]);
            expect(ids(sortCalls(calls, {key: 'method', dir: 'desc'}))).toEqual([1, 3, 2]);
        });
        it('sorts paths with numbers the way a person counts', () => {
            const calls = [call(1, {url: 'https://a.tv/p10'}), call(2, {url: 'https://a.tv/p9'})];
            expect(ids(sortCalls(calls, {key: 'path', dir: 'asc'}))).toEqual([2, 1]);
        });
        it('does not change the list it was given', () => {
            const calls = [call(2, {ms: 5}), call(1, {ms: 9})];
            sortCalls(calls, {key: 'duration', dir: 'desc'});
            expect(ids(calls)).toEqual([2, 1]);
        });
    });

    it('cellText is what the cell shows', () => {
        const c = call(1, {url: 'https://infinity.tv/init?x=1', resBody: 'x'.repeat(2048)});
        expect(COLUMNS.map(col => cellText(c, col.key))).toEqual(['200', 'POST', 'infinity.tv', '/init?x=1', '23:57:01', '100 ms', '2.0 KB', 'Complete']);
        expect(cellText(call(2, {status: null, ms: null}), 'status')).toBe('Pending');
        expect(cellText(call(2, {status: 0}), 'status')).toBe('Failed');
    });

    it('resizedWidth follows the drag but stops at the minimum', () => {
        expect(resizedWidth(100, 30, 50)).toBe(130);
        expect(resizedWidth(100, -80, 50)).toBe(50);
    });

    it('gridTemplate gives each column its width and the spare room to an empty track at the end', () => {
        expect(gridTemplate([10, 20, 30])).toBe('10px 20px 30px 1fr');
    });

    it('menuPosition keeps the menu inside the window', () => {
        expect(menuPosition(100, 100, 200, 300, 1000, 800)).toEqual({x: 100, y: 100});
        expect(menuPosition(950, 700, 200, 300, 1000, 800)).toEqual({x: 796, y: 496});
        expect(menuPosition(-5, -5, 200, 300, 1000, 800)).toEqual({x: 4, y: 4});
    });
});
