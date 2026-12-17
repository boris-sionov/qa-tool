import {JsonNode, hexDump, toCurl, viewsFor, defaultView, rawText, highlightJson, manifestUrl, isPlayerCall, callsToText, nextRow} from './viewers';
import {NetworkCall} from './logcat';

const call = (over: Partial<NetworkCall> = {}): NetworkCall => ({
    id: 1, time: 't', method: 'GET', url: 'https://a.tv/x?a=1&b=2', reqHeaders: [['Cookie', 'k=v; s=1']], reqBody: '',
    status: 200, ms: 5, resHeaders: [['content-type', 'application/json']], resBody: '{"a":[1,2]}', ...over,
});

describe('viewers', () => {
    it('isPlayerCall picks the calls that start or report playback', () => {
        const at = (path: string) => call({url: `https://web.freetv.tv${path}`});
        expect(isPlayerCall(at('/api/products/3340020/videos/playlist?videoType=LIVE'))).toBeTrue();
        expect(isPlayerCall(at('/api/products/3340020/videos/player/configuration'))).toBeTrue();
        expect(isPlayerCall(at('/api/tenants/freetv/contexts/299786/types/VIDEO/sessions/abc'))).toBeTrue();
        expect(isPlayerCall(call({url: 'https://cdn.tv/livedash/a/live.livx?indexMode'}))).toBeTrue();
        expect(isPlayerCall(call({url: 'https://cdn.tv/a/master.m3u8'}))).toBeTrue();
        expect(isPlayerCall(at('/api/products/lives/3340020'))).toBeFalse();
        expect(isPlayerCall(at('/api/items/8434519'))).toBeFalse();
    });
    describe('nextRow', () => {
        it('moves one row with Up and Down and stops at the ends', () => {
            expect(nextRow('ArrowDown', 1, 5)).toBe(2);
            expect(nextRow('ArrowDown', 4, 5)).toBe(4);
            expect(nextRow('ArrowUp', 2, 5)).toBe(1);
            expect(nextRow('ArrowUp', 0, 5)).toBe(0);
        });
        it('starts at the first row when nothing is selected, and Home / End jump to the ends', () => {
            expect(nextRow('ArrowDown', -1, 5)).toBe(0);
            expect(nextRow('ArrowUp', -1, 5)).toBe(0);
            expect(nextRow('Home', 3, 5)).toBe(0);
            expect(nextRow('End', 1, 5)).toBe(4);
        });
        it('leaves other keys and an empty list alone', () => {
            expect(nextRow('Enter', 1, 5)).toBeNull();
            expect(nextRow('ArrowDown', -1, 0)).toBeNull();
        });
    });
    describe('callsToText', () => {
        it('writes each call with its request and response, and hides the cookie unless asked', () => {
            const masked = callsToText([call()], false);
            expect(masked).toContain('=== t  GET https://a.tv/x?a=1&b=2  ->  200  5 ms');
            expect(masked).toContain('GET /x?a=1&b=2 HTTP/1.1');
            expect(masked).toContain('{"a":[1,2]}');
            expect(masked).not.toContain('k=v; s=1');
            expect(callsToText([call()], true)).toContain('Cookie: k=v; s=1');
        });
        it('says when a call got no response', () => {
            expect(callsToText([call({status: null, ms: null})], false)).toContain('->  no response\n');
        });
    });
    describe('manifestUrl', () => {
        const playlist = (body: string) => call({url: 'https://web.freetv.tv/api/products/1/videos/playlist?x=1', resBody: body});
        it('takes the stream address from a playlist response and gives a protocol-relative one https', () => {
            expect(manifestUrl(playlist('{"sources":{"DASH":[{"src":"//cdn.tv/livedash/a/live.livx?indexMode","tokenInPath":false}]},"stripe":{}}')))
                .toBe('https://cdn.tv/livedash/a/live.livx?indexMode');
            expect(manifestUrl(playlist('{"sources":{"HLS":[{"src":"https://cdn.tv/a.m3u8"}]}}'))).toBe('https://cdn.tv/a.m3u8');
        });
        it('still finds it when the body is cut after the sources', () => {
            expect(manifestUrl(playlist('{"sources":{"DASH":[{"src":"//cdn.tv/a.livx"}]},"stripe":{"id":1,\n"url":"//cdn.tv/sl')))
                .toBe('https://cdn.tv/a.livx');
        });
        it('is null for any other response', () => {
            expect(manifestUrl(call())).toBeNull();
            expect(manifestUrl(playlist(''))).toBeNull();
            expect(manifestUrl(playlist('{"sources":{}}'))).toBeNull();
        });
    });
    it('always offers the same response tabs, and body tabs on a request only when it has a body', () => {
        expect(viewsFor(call(), 'res')).toEqual(['headers', 'text', 'hex', 'javascript', 'json', 'jsontext', 'raw']);
        expect(viewsFor(call(), 'req')).toEqual(['headers', 'query', 'raw']);
        expect(viewsFor(call({reqBody: '{"a":1}', reqHeaders: [['content-type', 'application/json']]}), 'req'))
            .toEqual(['headers', 'query', 'json', 'jsontext', 'text', 'raw']);
        expect(defaultView(call(), 'res')).toBe('jsontext');
        expect(defaultView(call({resBody: 'plain', resHeaders: []}), 'res')).toBe('text');
    });
    it('colours JSON keys apart from string values', () => {
        const t = highlightJson('{\n  "a": "x",\n  "n": 1.5,\n  "b": true\n}');
        expect(t.filter(x => x.c).map(x => `${x.c}:${x.t}`)).toEqual(['key:"a"', 'string:"x"', 'key:"n"', 'number:1.5', 'key:"b"', 'bool:true']);
        expect(t.map(x => x.t).join('')).toBe('{\n  "a": "x",\n  "n": 1.5,\n  "b": true\n}');
    });
    it('Expand all stops at its budget', () => {
        const root = new JsonNode('', {a: {b: {c: {d: 1}}}}, '$');
        root.setAll(true, {left: 2});
        expect(root.children[0].open).toBeTrue();
        expect(root.children[0].children[0].open).toBeTrue();
        expect(root.children[0].children[0].children[0].open).toBeFalse();
    });
    it('builds a tree with paths and opens only the root', () => {
        const root = new JsonNode('', {a: [1, {b: 2}]}, '$');
        expect(root.open).toBeTrue();
        const a = root.children[0];
        expect([a.path, a.open, a.preview]).toEqual(['$.a', false, '[ ] 2 items']);
        expect(a.children[1].children[0].path).toBe('$.a[1].b');
    });
    it('dumps hex and raw', () => {
        expect(hexDump('Hi')).toBe('00000000  48 69' + ' '.repeat(47 - 5) + '  Hi');
        expect(rawText(call(), 'res').startsWith('HTTP/1.1 200\ncontent-type: application/json\n\n{')).toBeTrue();
    });
    it('quotes cURL', () => {
        expect(toCurl(call({reqBody: "it's"}))).toContain(`--data-raw 'it'\\''s'`);
    });
});
