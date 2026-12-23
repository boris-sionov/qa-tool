import {argText, callKind, expandArgs, CdpEvent, CdpTranslator, consoleText, pickTarget, stackLines} from './cdp';
import {NetworkCall} from './logcat';

const calls = (events: CdpEvent[]) => events.filter((e): e is {call: NetworkCall} => 'call' in e).map(e => e.call);

function start(t: CdpTranslator, id = '1', url = 'https://api.freetv.tv/v1/ch', extra: object = {}) {
    return t.handle('Network.requestWillBeSent', {
        requestId: id, timestamp: 10, wallTime: 1_700_000_000,
        request: {url, method: 'POST', headers: {Accept: 'application/json'}, postData: '{"a":1}'}, ...extra,
    });
}

describe('CdpTranslator network', () => {
    it('builds a call from request, response and finish', () => {
        const t = new CdpTranslator();
        const [call] = calls(start(t).events);
        expect(call.method).toBe('POST');
        expect(call.reqHeaders).toEqual([['Accept', 'application/json']]);
        expect(call.reqBody).toBe('{"a":1}');
        expect(call.status).toBeNull();

        t.handle('Network.responseReceived', {requestId: '1', timestamp: 10.1, response: {status: 200, mimeType: 'application/json', headers: {'content-type': 'application/json'}}});
        expect(call.status).toBe(200);
        expect(call.resHeaders).toEqual([['content-type', 'application/json']]);

        const fin = t.handle('Network.loadingFinished', {requestId: '1', timestamp: 10.25});
        expect(fin.body).toBe('1');
        expect(call.ms).toBe(250);

        t.bodyArrived('1', '{"ok":true}', false);
        expect(call.resBody).toBe('{"ok":true}');
    });

    it('decodes a base64 body and notes a binary one', () => {
        const t = new CdpTranslator();
        const [call] = calls(start(t).events);
        t.handle('Network.loadingFinished', {requestId: '1', timestamp: 11});
        t.bodyArrived('1', btoa(String.fromCharCode(...new TextEncoder().encode('héllo'))), true);
        expect(call.resBody).toBe('héllo');

        const [bin] = calls(start(t, '2').events);
        t.handle('Network.loadingFinished', {requestId: '2', timestamp: 11});
        t.bodyArrived('2', btoa(String.fromCharCode(0xff, 0xfe, 0xfd)), true);
        expect(bin.resBody).toBe('(binary body, 3 bytes)');
    });

    it('does not ask for the body of media', () => {
        const t = new CdpTranslator();
        const [call] = calls(start(t, '1', 'https://cdn/seg1.ts').events);
        t.handle('Network.responseReceived', {requestId: '1', timestamp: 10.1, response: {status: 200, mimeType: 'video/mp2t', headers: {}}});
        const fin = t.handle('Network.loadingFinished', {requestId: '1', timestamp: 10.4});
        expect(fin.body).toBeUndefined();
        expect(call.ms).toBe(400);
    });

    it('takes the wire headers, with cookies, from the extra-info events', () => {
        const t = new CdpTranslator();
        const [call] = calls(start(t).events);
        t.handle('Network.requestWillBeSentExtraInfo', {requestId: '1', headers: {':method': 'POST', Cookie: 'a=1', Accept: '*/*'}});
        expect(call.reqHeaders).toEqual([['Cookie', 'a=1'], ['Accept', '*/*']]);
        t.handle('Network.responseReceived', {requestId: '1', timestamp: 10.1, response: {status: 200, mimeType: 'text/plain', headers: {a: 'b'}}});
        t.handle('Network.responseReceivedExtraInfo', {requestId: '1', statusCode: 302, headers: {'Set-Cookie': 'x'}});
        expect(call.resHeaders).toEqual([['a', 'b']]);
        t.handle('Network.responseReceivedExtraInfo', {requestId: '1', statusCode: 200, headers: {a: 'b', 'Set-Cookie': 'x=1'}});
        expect(call.resHeaders).toEqual([['a', 'b'], ['Set-Cookie', 'x=1']]);
    });

    it('keeps a redirect as its own call', () => {
        const t = new CdpTranslator();
        const [first] = calls(start(t).events);
        const hop = calls(start(t, '1', 'https://api.freetv.tv/v2/ch', {redirectResponse: {status: 302, headers: {location: '/v2/ch'}}}).events);
        expect(hop.length).toBe(2);
        expect(first.status).toBe(302);
        expect(hop[1].url).toBe('https://api.freetv.tv/v2/ch');
        expect(hop[1].id).not.toBe(first.id);
    });

    it('marks a failed request with status 0 and the reason', () => {
        const t = new CdpTranslator();
        const [call] = calls(start(t).events);
        const r = t.handle('Network.loadingFailed', {requestId: '1', timestamp: 10.5, errorText: 'net::ERR_CONNECTION_REFUSED'});
        expect(calls(r.events)[0]).toBe(call);
        expect(call.status).toBe(0);
        expect(call.resBody).toBe('net::ERR_CONNECTION_REFUSED');
    });

    it('ignores data: urls and requests it never saw start', () => {
        const t = new CdpTranslator();
        expect(start(t, '1', 'data:image/png;base64,AAA').events).toEqual([]);
        expect(t.handle('Network.responseReceived', {requestId: 'x', timestamp: 1, response: {status: 200}}).events).toEqual([]);
    });
});

describe('CdpTranslator console', () => {
    it('maps console types to log levels', () => {
        const t = new CdpTranslator();
        const line = (type: string) => (t.handle('Runtime.consoleAPICalled', {type, timestamp: 1_700_000_000_000, args: [{type: 'string', value: 'hi'}]}).events[0] as any).line;
        expect(line('log').level).toBe('I');
        expect(line('warning').level).toBe('W');
        expect(line('error').level).toBe('E');
        expect(line('debug').level).toBe('D');
        expect(line('log').raw).toContain('console: hi');
    });

    it('reports an uncaught exception with where it was', () => {
        const t = new CdpTranslator();
        const {line} = t.handle('Runtime.exceptionThrown', {
            timestamp: 1_700_000_000_000, exceptionDetails: {text: 'Uncaught', url: 'app.js', lineNumber: 41, exception: {description: 'TypeError: x is undefined'}},
        }).events[0] as any;
        expect(line.level).toBe('E');
        expect(line.msg).toBe('TypeError: x is undefined (app.js:42)');
    });

    it('writes objects from their preview', () => {
        expect(argText({type: 'object', description: 'Object', preview: {properties: [{name: 'a', type: 'number', value: '1'}, {name: 'b', type: 'string', value: 'x'}]}})).toBe('Object {a: 1, b: "x"}');
        expect(argText({type: 'object', subtype: 'array', description: 'Array(2)', preview: {subtype: 'array', properties: [{name: '0', type: 'number', value: '1'}, {name: '1', type: 'number', value: '2'}]}})).toBe('[1, 2]');
        expect(argText({type: 'number', value: 5})).toBe('5');
    });
});

const str = (value: string) => ({type: 'string', value});
const num = (value: number) => ({type: 'number', value});
const msgs = (events: CdpEvent[]) => events.map(e => ('line' in e ? e.line.msg : ''));

describe('console text and stacks', () => {
    it('fills %s %d %i %f and drops %c, then appends the rest', () => {
        expect(consoleText([str('user %s is %d (%i) %f %c.'), str('bo'), num(7.5), num(7.9), num(0.25), str('color:red')])).toBe('user bo is 7.5 (7) 0.25 .');
        expect(consoleText([str('a %s'), str('x'), str('extra'), num(2)])).toBe('a x extra 2');
        expect(consoleText([str('100%% sure %s'), str('yes')])).toBe('100% sure yes');
    });

    it('leaves a specifier with no argument, and a plain first argument, as typed', () => {
        expect(consoleText([str('only %s')])).toBe('only %s');
        expect(consoleText([str('plain'), num(1)])).toBe('plain 1');
        expect(consoleText([])).toBe('');
    });

    it('writes a stack as `at fn (url:line:col)`, 1-based, capped', () => {
        const frames = Array.from({length: 20}, (_, i) => ({functionName: i ? 'f' + i : '', url: 'app.js', lineNumber: i, columnNumber: 4}));
        const out = stackLines({callFrames: frames});
        expect(out.length).toBe(12);
        expect(out[0]).toBe('    at (anonymous) (app.js:1:5)');
        expect(out[1]).toBe('    at f1 (app.js:2:5)');
    });

    it('console.error carries its stack as following rows; log does not', () => {
        const t = new CdpTranslator();
        const st = {callFrames: [{functionName: 'load', url: 'a.js', lineNumber: 9, columnNumber: 0}]};
        const err = t.handle('Runtime.consoleAPICalled', {type: 'error', timestamp: 1, args: [str('boom')], stackTrace: st}).events;
        expect(msgs(err)).toEqual(['boom', '    at load (a.js:10:1)']);
        const log = t.handle('Runtime.consoleAPICalled', {type: 'log', timestamp: 1, args: [str('hi')], stackTrace: st}).events;
        expect(msgs(log)).toEqual(['hi']);
    });

    it('assert and trace say what they are', () => {
        const t = new CdpTranslator();
        expect(msgs(t.handle('Runtime.consoleAPICalled', {type: 'assert', timestamp: 1, args: [str('x > 0')]}).events)).toEqual(['Assertion failed: x > 0']);
        expect(msgs(t.handle('Runtime.consoleAPICalled', {type: 'trace', timestamp: 1, args: []}).events)).toEqual(['console.trace']);
    });

    it('indents what is logged inside console.group and ignores clear', () => {
        const t = new CdpTranslator();
        const one = (type: string, ...args: object[]) => msgs(t.handle('Runtime.consoleAPICalled', {type, timestamp: 1, args}).events);
        expect(one('startGroup', str('Player'))).toEqual(['▾ Player']);
        expect(one('log', str('inside'))).toEqual(['  inside']);
        expect(one('startGroupCollapsed', str('deep'))).toEqual(['  ▾ deep']);
        expect(one('log', str('deeper'))).toEqual(['    deeper']);
        expect(one('endGroup')).toEqual([]);
        expect(one('endGroup')).toEqual([]);
        expect(one('endGroup')).toEqual([]);
        expect(one('log', str('out'))).toEqual(['out']);
        expect(one('clear')).toEqual([]);
    });

    it('an exception with a stack becomes one row a line, where-thrown on the first', () => {
        const t = new CdpTranslator();
        const ev = t.handle('Runtime.exceptionThrown', {timestamp: 1, exceptionDetails: {url: 'app.js', lineNumber: 4, exception: {description: 'TypeError: x\n    at a (app.js:5:1)\n    at b (app.js:9:2)'}}}).events;
        expect(msgs(ev)).toEqual(['TypeError: x (app.js:5)', '    at a (app.js:5:1)', '    at b (app.js:9:2)']);
    });

    it('a thrown string has no description: it is shown quoted, with the stack from the details', () => {
        const t = new CdpTranslator();
        const ev = t.handle('Runtime.exceptionThrown', {timestamp: 1, exceptionDetails: {exception: {value: 'oops'}, stackTrace: {callFrames: [{functionName: 'go', url: 'a.js', lineNumber: 0, columnNumber: 0}]}}}).events;
        expect(msgs(ev)).toEqual(['Uncaught "oops"', '    at go (a.js:1:1)']);
    });
});

describe('pickTarget', () => {
    const t = (url: string, ws?: string, id?: string) => ({type: 'page', url, title: url, webSocketDebuggerUrl: ws, id});

    it('rewrites localhost to the TV address', () => {
        expect(pickTarget([t('https://x', 'ws://localhost:9998/devtools/page/A')], '192.168.1.5', 9998)).toBe('ws://192.168.1.5:9998/devtools/page/A');
    });

    it('builds the address from the id when the list gives none', () => {
        expect(pickTarget([t('https://x', undefined, 'ID1')], '10.0.0.2', 9998)).toBe('ws://10.0.0.2:9998/devtools/page/ID1');
    });

    it('prefers the page matching the app, and skips devtools and blank pages', () => {
        const list = [t('devtools://x', 'ws://localhost:1/a'), t('about:blank', 'ws://localhost:1/b'), t('file:///apps/other/index.html', 'ws://localhost:1/c'), t('file:///apps/tv.freetv.portal/index.html', 'ws://localhost:1/d')];
        expect(pickTarget(list, 'h', 1, 'tv.freetv.portal')).toBe('ws://h:1/d');
        expect(pickTarget(list, 'h', 1)).toBe('ws://h:1/c');
    });

    it('matches the app id in the description, as webOS lists it', () => {
        const list = [{type: 'page', url: 'https://x/a', title: 'A', description: 'tv.freetv.portal.uat', webSocketDebuggerUrl: 'ws://localhost:1/a'},
                      {type: 'page', url: 'https://x/b', title: 'B', description: 'tv.freetv.portal.preprod', webSocketDebuggerUrl: 'ws://localhost:1/b'}];
        expect(pickTarget(list, 'h', 1, 'tv.freetv.portal.preprod', true)).toBe('ws://h:1/b');
    });

    it('strict does not take another page when the app is not there yet', () => {
        const list = [t('file:///apps/launcher/index.html', 'ws://localhost:1/c')];
        expect(pickTarget(list, 'h', 1, 'tv.freetv.portal', true)).toBeNull();
        expect(pickTarget(list, 'h', 1, 'tv.freetv.portal', false)).toBe('ws://h:1/c');
    });

    it('returns null when no page can be attached to', () => {
        expect(pickTarget([], 'h', 1)).toBeNull();
        expect(pickTarget([{type: 'service_worker', webSocketDebuggerUrl: 'ws://localhost:1/s'}], 'h', 1)).toBeNull();
    });
});

describe('callKind', () => {
    it('groups requests for the type filter', () => {
        expect(callKind('https://web.freetv.tv/api/products/lives', 'XHR')).toBe('api');
        expect(callKind('https://web.freetv.tv/api/products/lives/programmes', 'Other')).toBe('api');
        expect(callKind('https://cdn.example/live/kan11/live.livx?a=1', 'XHR')).toBe('media');
        expect(callKind('https://vod.freetv.tv/x/Manifest.ism', 'XHR')).toBe('media');
        expect(callKind('https://o1.ingest.us.sentry.io/api/1/envelope/', 'Fetch')).toBe('analytics');
        expect(callKind('https://images.example/a.jpg', 'Image')).toBe('images');
        expect(callKind('https://app.example/index.js', 'Script')).toBe('other');
    });
});

describe('expandArgs', () => {
    it('puts an object\'s whole JSON in place of its preview', async () => {
        const args = [{type: 'string', value: 'profiles'}, {type: 'object', subtype: 'array', objectId: '1'}];
        await expandArgs(args, async () => ({result: {result: {value: '[{"height":540}]'}}}));
        expect(consoleText(args)).toBe('profiles [{"height":540}]');
    });

    it('keeps the preview when the TV does not answer', async () => {
        const args = [{type: 'object', objectId: '1', description: 'Object'}];
        await expandArgs(args, async () => null);
        expect(consoleText(args)).toBe('Object');
    });
});

describe('request size', () => {
    it('is the bytes received, even when the body is not read', () => {
        const tr = new CdpTranslator();
        tr.handle('Network.requestWillBeSent', {requestId: '1', timestamp: 1, request: {url: 'https://x/a.jpg'}});
        tr.handle('Network.responseReceived', {requestId: '1', timestamp: 2, response: {status: 200, mimeType: 'image/jpeg'}});
        const r = tr.handle('Network.loadingFinished', {requestId: '1', timestamp: 3, encodedDataLength: 2048});
        expect(calls(r.events)[0].bytes).toBe(2048);
    });
});
