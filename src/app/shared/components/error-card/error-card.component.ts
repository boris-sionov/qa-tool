import {Component, EventEmitter, Input, Output} from '@angular/core';
import {ConnectionVerdict} from '../../../core/services/connection-check.service';

@Component({
  selector: 'app-error-card',
  templateUrl: './error-card.component.html',
  styleUrls: ['./error-card.component.scss']
})
export class ErrorCardComponent {
  @Input()
  title?: string;

  @Input()
  error!: Error;

  /** When a page gives it, a **Check connection** button asks the platform whether the TV is really connected, and says why not. */
  @Input()
  check?: () => Promise<ConnectionVerdict>;

  @Output()
  retry: EventEmitter<void> = new EventEmitter<void>();

  /** The button shows a spinner for a moment, so the click is seen even when the retry is instant. */
  retrying = false;

  checking = false;
  verdict?: ConnectionVerdict;

  async onCheck(): Promise<void> {
    this.checking = true;
    this.verdict = undefined;
    try {
      this.verdict = await this.check!();
    } catch (e) {
      this.verdict = {ok: false, title: 'Not connected', detail: e instanceof Error ? e.message : String(e), status: 'failed'};
    } finally {
      this.checking = false;
    }
  }

  onRetry(): void {
    this.retrying = true;
    this.retry.emit();
    setTimeout(() => this.retrying = false, 600);
  }
}
