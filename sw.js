// Allergy Shot Tracker — Service Worker
const CACHE = 'shot-tracker-v1';

// ── INSTALL ───────────────────────────────────────────────
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(['./']))
  );
  self.skipWaiting();
});

// ── ACTIVATE ──────────────────────────────────────────────
self.addEventListener('activate', async e => {
  // Remove old caches
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
  await clients.claim();
  // Check notifications on every SW activation (catches cases where periodic sync isn't available)
  checkAndNotify();
});

// ── FETCH (cache-first, fall back to network) ─────────────
self.addEventListener('fetch', e => {
  // Only cache same-origin requests
  if (!e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(resp => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return resp;
      });
    })
  );
});

// ── MESSAGE FROM PAGE ─────────────────────────────────────
self.addEventListener('message', async e => {
  if (e.data?.type === 'SCHEDULE') {
    await setSchedule({
      windowOpen:         e.data.windowOpen,
      windowWarning:      e.data.windowWarning,
      windowClose:        e.data.windowClose,
      windowOpenFired:    false,
      windowWarningFired: false
    });
  }
});

// ── PERIODIC BACKGROUND SYNC ──────────────────────────────
self.addEventListener('periodicsync', e => {
  if (e.tag === 'check-shots') {
    e.waitUntil(checkAndNotify());
  }
});

// ── NOTIFICATION CLICK ────────────────────────────────────
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if (c.url.includes(self.registration.scope) && 'focus' in c) return c.focus();
      }
      return clients.openWindow('./');
    })
  );
});

// ── NOTIFICATION LOGIC ────────────────────────────────────
async function checkAndNotify() {
  const schedule = await getSchedule();
  if (!schedule) return;

  const now = Date.now();
  let changed = false;

  if (schedule.windowOpen && now >= schedule.windowOpen && !schedule.windowOpenFired) {
    await self.registration.showNotification('Shot window is open 💉', {
      body: 'Your allergy shot window opened today. Time to book your appointment.',
      tag: 'window-open',
      requireInteraction: true,
      data: { url: './' }
    });
    schedule.windowOpenFired = true;
    changed = true;
  }

  if (schedule.windowWarning && now >= schedule.windowWarning && !schedule.windowWarningFired) {
    const daysLeft = Math.max(1, Math.ceil((schedule.windowClose - now) / 86400000));
    await self.registration.showNotification(`Shot due in ${daysLeft} day${daysLeft !== 1 ? 's' : ''} ⚠️`, {
      body: `Your allergy shot window closes in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}. Don't miss it!`,
      tag: 'window-warning',
      requireInteraction: true,
      data: { url: './' }
    });
    schedule.windowWarningFired = true;
    changed = true;
  }

  if (changed) await setSchedule(schedule);
}

// ── INDEXEDDB HELPERS ─────────────────────────────────────
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ShotTrackerDB', 1);
    req.onupgradeneeded = e => {
      e.target.result.createObjectStore('data', { keyPath: 'key' });
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = () => reject(req.error);
  });
}

async function getSchedule() {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx  = db.transaction('data', 'readonly');
      const req = tx.objectStore('data').get('schedule');
      req.onsuccess = () => resolve(req.result?.value ?? null);
      req.onerror   = () => reject(req.error);
    });
  } catch { return null; }
}

async function setSchedule(data) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('data', 'readwrite');
      tx.objectStore('data').put({ key: 'schedule', value: data });
      tx.oncomplete = resolve;
      tx.onerror    = () => reject(tx.error);
    });
  } catch {}
}
