// Chromium's prefs, reached as Chromium's settings page reaches them:
// settingsPrivate (LOAF-192). A pref an administrator set comes back
// enforced, and its control shows it locked.

type Pref = chrome.settingsPrivate.PrefObject;
type Listener = (pref: Pref) => void;
const listeners = new Map<string, Listener[]>();

chrome.settingsPrivate.onPrefsChanged.addListener((prefs: Pref[]) => {
  for (const p of prefs) {
    for (const l of listeners.get(p.key) || []) {
      l(p);
    }
  }
});

// |listener| runs with the pref now, and whenever it changes.
export async function watchPref(key: string, listener: Listener) {
  listeners.set(key, [...(listeners.get(key) || []), listener]);
  listener(await chrome.settingsPrivate.getPref(key));
}

export function setPref(key: string, value: unknown): Promise<boolean> {
  return chrome.settingsPrivate.setPref(key, value);
}

export function isLocked(pref: Pref): boolean {
  return String(pref.enforcement) === 'ENFORCED';
}
