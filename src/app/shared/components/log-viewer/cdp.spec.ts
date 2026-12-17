import {argText, CdpEvent, CdpTranslator, pickTarget} from './cdp';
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
