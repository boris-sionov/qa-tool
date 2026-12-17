import {NetworkTracker, parseLine, maskLine} from './logcat';

const L = (tid: number, level: string, msg: string) =>
    parseLine(`11-17 13:47:08.000  4845  ${tid} ${level} HttpCurlLoggingInterceptor: ${msg}`)!;

describe('NetworkTracker', () => {
    it('joins interleaved request and response lines per thread', () => {
        const t = new NetworkTracker();
        const lines = [
            L(1, 'E', 'curl -X GET \\'), L(2, 'E', 'curl -X POST \\'),
            L(1, 'E', '  https://a.tv/api/info?x=1 \\'), L(2, 'E', '  https://b.tv/login \\'),
            L(1, 'E', "  -H 'User-Agent: Free TV/2.3' \\"),
            L(2, 'E', "  -d '{\"a\":1}'"),
            L(1, 'D', 'RESPONSE 200  (147ms)'),
            L(1, 'D', "  -H 'content-type: application/json'"),
            L(1, 'D', 'RESPONSE BODY'), L(1, 'D', '{'), L(1, 'D', '  "ok": true'), L(1, 'D', '}'),
            L(2, 'D', 'RESPONSE 401  (30ms)'),
        ];
        const calls = new Map<number, any>();
        lines.forEach(l => { const c = t.feed(l); if (c) calls.set(c.id, c); });
        const [a, b] = [...calls.values()];
        expect(a.url).toBe('https://a.tv/api/info?x=1');
        expect(a.reqHeaders).toEqual([['User-Agent', 'Free TV/2.3']]);
        expect([a.status, a.ms]).toEqual([200, 147]);
        expect(a.resBody).toBe('{\n  "ok": true\n}');
        expect([b.method, b.reqBody, b.status]).toEqual(['POST', '{"a":1}', 401]);
    });

    it('masks secret headers in raw lines', () => {
        expect(maskLine("  -H 'Authorization: Basic abc123' \\")).toBe("  -H 'Authorization: ••••' \\");
    });
});

describe('maskLine session ids', () => {
    const id = '5f47af48-0fed-4dac-9c6e-1f133cc8b517';

    it('hides a session id in a URL path', () => {
        const out = maskLine(`prolongUrl":"https://web.freetv.tv/api/tenants/freetv/contexts/299786/types/VIDEO/sessions/${id}/prolong"`);
        expect(out).not.toContain('5f47af48');
        expect(out).toContain('/sessions/');
        expect(out).toContain('/prolong');
    });

    it('hides sessionId= and keeps the rest', () => {
        const out = maskLine(`trackingConfig TrackingConfig(url=https://tdbc.redgalaxy.com/, sessionId=${id}, customerId=15)`);
        expect(out).not.toContain('5f47af48');
        expect(out).toContain('customerId=15');
    });

    it('masks an upper-case session id', () => {
        expect(maskLine(`sessionId=${id.toUpperCase()}, x`)).not.toContain('5F47AF48');
    });

    it('masks a JSON-quoted session id and spaced forms', () => {
        for (const line of [`{"sessionId":"${id}"}`, `session_id = ${id}`, `sessionId: "${id}"`]) {
            expect(maskLine(line)).not.toContain('5f47af48');
        }
    });

    it('leaves a line without ids alone', () => {
        expect(maskLine('Running "redgalaxyportal"')).toBe('Running "redgalaxyportal"');
    });

    it('still hides Authorization', () => {
        const out = maskLine("-H 'Authorization: Bearer abc'");
        expect(out).toContain('••••');
        expect(out).not.toContain('abc');
    });
});
