import {collapseRepeats, matchesQuery, parseQuery} from './console-filter';
import {LogLine} from './logcat';

const line = (msg: string, level = 'D', tag = 'console'): LogLine => ({raw: `12-17 20:00:00.000  ${level}  ${tag}: ${msg}`, time: '12-17 20:00:00.000', tid: '0', level, tag, msg});

describe('parseQuery / matchesQuery', () => {
    const has = (text: string, search: string) => matchesQuery(text, parseQuery(search));

    it('an empty search matches everything', () => {
        expect(has('anything', '')).toBe(true);
        expect(has('anything', '   ')).toBe(true);
    });

    it('plain words are searched as typed, spaces included, ignoring case', () => {
        expect(has('GET https://api/x 200', 'get https')).toBe(true);
        expect(has('GET https://api/x 200', 'post')).toBe(false);
    });

    it('a -word hides the lines that hold it', () => {
        expect(has('[events] time 1', '-[events]')).toBe(false);
        expect(has('player ready', '-[events]')).toBe(true);
        expect(has('player error', 'player -error')).toBe(false);
        expect(has('player ok', 'player -error')).toBe(true);
    });

    it('several -words all apply, anywhere in the search', () => {
        expect(has('npaw ping', '-npaw -mux')).toBe(false);
        expect(has('mux ping', '-npaw -mux')).toBe(false);
        expect(has('other ping', 'ping -npaw -mux')).toBe(true);
    });

    it('a hyphen inside a word or a lone hyphen is not a hide', () => {
        expect(has('/v1/some-thing', 'some-thing')).toBe(true);
        expect(has('a - b', '-')).toBe(true);
        expect(parseQuery('a-b').exclude).toEqual([]);
    });
});

describe('collapseRepeats', () => {
    it('folds a run of the same message, numbers aside, and counts it', () => {
        const out = collapseRepeats([line('[events] time 7236.48'), line('[events] time 7240.3'), line('[events] time 7241'), line('ready')]);
        expect(out.length).toBe(2);
        expect(out[0].msg).toBe('[events] time 7236.48');
        expect(out[0].repeat).toBe(3);
        expect(out[1].repeat).toBeUndefined();
    });

    it('does not fold across a different message, level or tag', () => {
        const out = collapseRepeats([line('a 1'), line('b'), line('a 2'), line('a 3', 'W'), line('a 4', 'W', 'x')]);
        expect(out.length).toBe(5);
    });

    it('does not change the lines it is given', () => {
        const input = [line('a 1'), line('a 2')];
        collapseRepeats(input);
        expect((input[0] as {repeat?: number}).repeat).toBeUndefined();
    });
});
