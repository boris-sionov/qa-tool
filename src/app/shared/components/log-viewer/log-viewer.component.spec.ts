import {NO_ERRORS_SCHEMA} from '@angular/core';
import {ComponentFixture, fakeAsync, TestBed, tick} from '@angular/core/testing';
import {FormsModule} from '@angular/forms';
import {ActivatedRoute, convertToParamMap} from '@angular/router';
import {AdbService} from '../../../core/services/adb.service';
import {LogViewerComponent} from './log-viewer.component';

const TAG = 'HttpCurlLoggingInterceptor';
const line = (msg: string, tid = 23731) => `12-17 20:38:15.148 23589 ${tid} D ${TAG}: ${msg}`;

/** One logged call, in the shape the debug build writes it. */
function call(url: string, body: string): string[] {
    return [
        line('curl -X GET \\'), line(`  ${url} \\`), line("  -H 'Content-Type: application/json' \\"), line(''),
        line('RESPONSE 200  (162ms)'), line("  -H 'content-type: application/json'"), line('RESPONSE BODY'), line(body),
    ];
}

describe('LogViewerComponent network tab', () => {
    let fixture: ComponentFixture<LogViewerComponent>;
    let push: (l: string) => void;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            declarations: [LogViewerComponent],
            imports: [FormsModule],
            schemas: [NO_ERRORS_SCHEMA],
            providers: [
                {provide: ActivatedRoute, useValue: {snapshot: {data: {}, queryParamMap: convertToParamMap({serial: 's:5555', pkg: 'tv.freetv.androidtv', name: 'FreeTV'})}}},
                {provide: AdbService, useValue: {
                    logcatStart: async (_s: string, _p: string, onLine: (l: string | null) => void) => { push = l => onLine(l); },
                    logcatStop: async () => {},
                }},
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(LogViewerComponent);
    });

    /** Feeds the lines, lets the 250 ms flush run, and opens the call whose URL contains `part`. */
    async function open(lines: string[], part: string): Promise<HTMLElement> {
        fixture.detectChanges();
        await fixture.whenStable();
        lines.forEach(l => push(l));
        await new Promise(r => setTimeout(r, 400));
        fixture.detectChanges();
        const el = fixture.nativeElement as HTMLElement;
        const row = Array.from(el.querySelectorAll<HTMLElement>('button.row')).find(b => b.textContent?.includes(part));
        expect(row).withContext(`a row for ${part}`).toBeTruthy();
        row!.click();
        fixture.detectChanges();
        return el;
    }
    const labels = (el: HTMLElement) => Array.from(el.querySelectorAll('.dtabs button')).map(b => b.textContent?.trim());

    it('offers Open manifest on a playlist response, and not on another call', async () => {
        const playlist = call('https://web.freetv.tv/api/products/3340020/videos/playlist?videoType=LIVE&kmsSupported=true',
            '{"sources":{"DASH":[{"src":"//cdn.tv/livedash/oil/freetv/live/keshet_12_hevc/live.livx?indexMode","tokenInPath":false}]},"stripe":{"id":1}}');
        const config = call('https://web.freetv.tv/api/products/3340020/videos/player/configuration', '{"playlistUrl":"https://web.freetv.tv/api/products/3340020/videos/playlist?x=1"}');
        const el = await open([...playlist, ...config], '/videos/playlist');
        expect(labels(el)).toContain('Open manifest');
        (el.querySelectorAll<HTMLElement>('button.row')[1]).click();
        fixture.detectChanges();
        expect(labels(el)).not.toContain('Open manifest');
    });
});
