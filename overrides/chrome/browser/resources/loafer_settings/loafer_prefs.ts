// Loafer's own settings (LOAF-191), kept current: read once, then every
// change pushed by the browser -- from this page, a key, the space sheet.
import {callbackRouter, handler} from './browser_proxy.js';
import type {LoaferPrefs} from './loafer_settings.mojom-webui.js';

type Listener = (prefs: LoaferPrefs) => void;
const listeners: Listener[] = [];
let current: LoaferPrefs|null = null;

callbackRouter.onLoaferPrefsChanged.addListener((prefs: LoaferPrefs) => {
  current = prefs;
  listeners.forEach(l => l(prefs));
});

// |listener| runs now with the current values, and on every change.
export async function watchPrefs(listener: Listener) {
  listeners.push(listener);
  if (!current) {
    current = (await handler.getLoaferPrefs()).prefs;
  }
  listener(current);
}

// As they are now, once something has watched them.
export function prefsNow(): LoaferPrefs|null {
  return current;
}

// By the mojom field's name ("sidebarHidden" here, sidebar_hidden there).
export function setBool(name: keyof LoaferPrefs, value: boolean) {
  handler.setLoaferBool(name.replace(/[A-Z]/g, c => '_' + c.toLowerCase()), value);
}
