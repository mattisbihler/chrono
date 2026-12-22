// Browser storage that keeps working when it is blocked or full.

// The browser area is always read first, because other tabs change it too. Only values that could
// not be written there are answered from memory, for as long as the page is open.
function createStore(areaName) {
  const unsaved = new Map();

  function write(key, value, change) {
    try {
      change(globalThis[areaName]);
      unsaved.delete(key);
      return true;
    } catch {
      unsaved.set(key, value);
      return false;
    }
  }

  const store = {
    get(key) {
      if (unsaved.has(key)) return unsaved.get(key);
      try { return globalThis[areaName].getItem(key); } catch { return null; }
    },
    // set and remove return false when the change is only kept in memory.
    set: (key, value) => write(key, String(value), area => area.setItem(key, value)),
    remove: key => write(key, null, area => area.removeItem(key)),
    // Forgets what was only kept in memory, after the browser area was written directly.
    reload: key => unsaved.delete(key),
    // Null when nothing is stored or the stored text is not JSON.
    getJson(key) {
      try { return JSON.parse(store.get(key)); } catch { return null; }
    },
    setJson: (key, value) => store.set(key, JSON.stringify(value))
  };
  return store;
}

export const localStore = createStore('localStorage');
export const sessionStore = createStore('sessionStorage');
