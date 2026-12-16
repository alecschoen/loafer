// Chromium's settings handlers speak chrome.send and WebUI listeners, not
// Mojo. Loafer's Settings page reuses them on purpose (LOAF-92): a group
// moved over from Chromium's page keeps the handler it always had, and so
// behaves exactly as it did. This is the one place the page reaches them;
// WebUI's lint rules against it are lifted here only.
/* eslint-disable no-restricted-imports, no-restricted-properties */
import {addWebUiListener as crAddWebUiListener, sendWithPromise as crSendWithPromise} from '//resources/js/cr.js';

export function send(message: string, args: unknown[] = []) {
  chrome.send(message, args);
}

export function sendWithPromise<T>(message: string, ...args: unknown[]): Promise<T> {
  return crSendWithPromise<T>(message, ...args);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addWebUiListener(event: string, callback: (...args: any[]) => void) {
  return crAddWebUiListener(event, callback);
}
