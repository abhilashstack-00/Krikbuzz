// Keeps the match on this device, so there's a score to show without a connection.

const KEY = 'krikbuzz-match';
// A new release may need something that an older one didn't save, so each only reads its own. Vite
// puts a hash of the code in the script's name, which makes this different for every release.
const RELEASE = import.meta.url;

// Some browsers block storage, in private windows for example. Then there's nothing to show
// offline, but the rest of the site works.
export function saveMatch(match) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ release: RELEASE, savedAt: Date.now(), match }));
  } catch { /* see above */ }
}

// { match, savedAt }, or null when this device has nothing it can use.
export function readSavedMatch() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return saved?.release === RELEASE ? saved : null;
  } catch {
    return null;
  }
}
