/**
 * ============================================================================
 * ENHANCED GOOGLE SYNCHRONIZATION ENGINE v2 (firebase-config.js)
 * ============================================================================
 * Replaces Firebase Realtime Database & Auth calls with your deployed
 * Google Apps Script Web App connected to Servers.
 *
 * Embedded Web App URL:
 * https://script.google.com/macros/s/AKfycbyU3ztAlBLT3ltgewMLEVZk09PAMDf_MoT227wBuINnOL5WjG1PALeoSqbKGzlgQMbMfQ/exec
 *
 * Enhanced Synchronization Features:
 *  1. Persistent Offline Write Queue with automatic path coalescing & atomic
 *     batch flushing (batch_ops) so no edits are ever lost offline.
 *  2. Exponential Backoff Retry with 25-second AbortController timeouts and
 *     explicit CORS/redirect handling for Google Apps Script Web Apps.
 *  3. Revision-Aware Differential Polling (sync_pull_if_changed) that skips
 *     full dataset transfers when nothing changed and pauses on hidden tabs.
 *  4. Conflict-Safe Sync Ordering: pending local writes always flush BEFORE
 *     pulling remote changes so unsynced edits are never overwritten.
 *  5. Instant Cross-Tab Synchronization via BroadcastChannel + storage events.
 *  6. Live Sync Telemetry API (getSyncStatus, onSyncStatusChange, syncNow).
 * ============================================================================
 */

const gsas_LRU_themplate_md_STORAGE_KEY = "gsheet_webapp_url_v1";
const GSHEET_SESSION_USER_KEY = "gsheet_current_user_v1";
const GSHEET_PENDING_QUEUE_KEY = "gsheet_pending_writes_v1";
const GSHEET_LAST_REVISION_KEY = "gsheet_last_revision_v1";
const GSHEET_LAST_SYNC_TIME_KEY = "gsheet_last_sync_time_v1";
const DEFAULT_GSHEET_WEBAPP_URL = "https://script.google.com/macros/s/AKfycbyU3ztAlBLT3ltgewMLEVZk09PAMDf_MoT227wBuINnOL5WjG1PALeoSqbKGzlgQMbMfQ/exec";

// Automatically initialize the embedded Google Apps Script Web App URL
(function ensureEmbeddedUrl() {
  try {
    const existing = localStorage.getItem(gsas_LRU_themplate_md_STORAGE_KEY);
    if (!existing || !existing.startsWith("https://script.google.com/")) {
      localStorage.setItem(gsas_LRU_themplate_md_STORAGE_KEY, DEFAULT_GSHEET_WEBAPP_URL);
    }
  } catch (e) {
    console.warn("Unable to persist default Server URL in localStorage:", e);
  }
})();

const Data_Server_Md_CONFIG = {
  webAppUrl: (function () {
    try {
      const saved = localStorage.getItem(gsas_LRU_themplate_md_STORAGE_KEY);
      if (saved && saved.startsWith("https://script.google.com/")) {
        return saved.trim();
      }
    } catch (e) {}
    return DEFAULT_GSHEET_WEBAPP_URL;
  })(),
  pollIntervalMs: 12000,
  requestTimeoutMs: 25000,
  maxRetryAttempts: 4
};

// Keep firebaseConfig defined so existing guards in all HTML/JS files pass seamlessly
const firebaseConfig = {
  backend: "google-sheets-v2",
  webAppUrl: Data_Server_Md_CONFIG.webAppUrl
};

// Default 35 Faculty Teachers (synced with config_teachers tab in Servers)
const DEFAULT_FACULTY_TEACHERS = [
  "A. F. GALLARDO", "A. NACORDA", "AGUIRRE", "BAYATO", "C. REYES",
  "CABADING", "CABILAN", "CARTUCIANO", "CORDOVA", "DAGATAN",
  "DELA CRUZ", "ENTERO", "GALLARDO", "GARCIA", "LAPIZ",
  "M. TORREFRANCA", "MENDOZA", "MIRANDA", "MONLEON", "MONTES",
  "MORI", "NAILON", "NOBE", "OLIVA", "PELIGRO",
  "PIAMONTE", "R. Q. REYES", "RECILLA", "SANCHEZ", "SANTOS",
  "SINADJAN", "TOPIA", "TUMULAK", "VILLANUEVA", "VIVAS"
];

// Default 21 School Sections (13 Academic + 8 TVL, synced with config_sections tab in Servers)
const DEFAULT_SCHOOL_SECTIONS = [
  { name: "ARTS & DESIGN", track: "Arts & Design" },
  { name: "ABM 1", track: "ACADEMIC" },
  { name: "ABM 2", track: "ACADEMIC" },
  { name: "ABM 3", track: "ACADEMIC" },
  { name: "STEM 1", track: "ACADEMIC" },
  { name: "STEM 2", track: "ACADEMIC" },
  { name: "STEM 3", track: "ACADEMIC" },
  { name: "HUMSS 1", track: "ACADEMIC" },
  { name: "HUMSS 2", track: "ACADEMIC" },
  { name: "HUMSS 3", track: "ACADEMIC" },
  { name: "HUMSS 4", track: "ACADEMIC" },
  { name: "GAS 1", track: "ACADEMIC" },
  { name: "GAS 2", track: "ACADEMIC" },
  { name: "HE 1", track: "TVL" },
  { name: "HE 2", track: "TVL" },
  { name: "HE 3", track: "TVL" },
  { name: "HEI 1", track: "TVL" },
  { name: "HI 1", track: "TVL" },
  { name: "HI 2", track: "TVL" },
  { name: "HI 3", track: "TVL" },
  { name: "HI 4", track: "TVL" }
];

(function () {
  function getActiveWebAppUrl() {
    try {
      const saved = localStorage.getItem(gsas_LRU_themplate_md_STORAGE_KEY);
      if (saved && saved.startsWith("https://script.google.com/")) {
        return saved.trim();
      }
    } catch (e) {}
    if (
      Data_Server_Md_CONFIG.webAppUrl &&
      Data_Server_Md_CONFIG.webAppUrl.startsWith("https://script.google.com/")
    ) {
      return Data_Server_Md_CONFIG.webAppUrl.trim();
    }
    return DEFAULT_GSHEET_WEBAPP_URL;
  }

  /* ---- Sync Telemetry & Status State ---- */
  const syncStatusListeners = [];
  const syncState = {
    state: navigator.onLine ? "idle" : "offline", // idle | syncing | synced | queued | offline | error
    online: navigator.onLine,
    pendingWrites: 0,
    lastSyncedAt: localStorage.getItem(GSHEET_LAST_SYNC_TIME_KEY) || null,
    lastRevision: Number(localStorage.getItem(GSHEET_LAST_REVISION_KEY) || 0),
    lastError: null
  };

  function emitSyncStatus(patch) {
    Object.assign(syncState, patch || {});
    const snapshot = Object.assign({}, syncState);
    syncStatusListeners.forEach(function (cb) {
      try { cb(snapshot); } catch (e) { console.error("Sync status listener error:", e); }
    });
  }

  /* ---- Cross-Tab Broadcast Channel ---- */
  let syncChannel = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      syncChannel = new BroadcastChannel("gsheet_sync_channel_v1");
    }
  } catch (e) {
    syncChannel = null;
  }

  function broadcastPathUpdate(path, data, revision) {
    if (!syncChannel) return;
    try {
      syncChannel.postMessage({
        type: "PATH_UPDATED",
        path: path,
        data: data,
        revision: revision || syncState.lastRevision,
        timestamp: Date.now()
      });
    } catch (e) {}
  }

  /* ---- Fetch Wrapper with Timeout & Exponential Backoff ---- */
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(function () { controller.abort(); }, timeoutMs || Data_Server_Md_CONFIG.requestTimeoutMs)
      : null;

    try {
      const opts = Object.assign({
        redirect: "follow",
        cache: "no-store"
      }, options || {});
      if (controller) opts.signal = controller.signal;
      return await fetch(url, opts);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function gsheetRequest(payload, options) {
    const url = getActiveWebAppUrl();
    if (!url) {
      throw Object.assign(
        new Error("Server Web App URL is not configured yet. Open dev.html -> Server Server & Sync Guide."),
        { code: "gsheet/not-configured" }
      );
    }

    const maxRetries = (options && typeof options.retries === "number")
      ? options.retries
      : Data_Server_Md_CONFIG.maxRetryAttempts;

    let lastErr = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(payload)
          },
          Data_Server_Md_CONFIG.requestTimeoutMs
        );

        if (!res.ok) {
          throw Object.assign(new Error("HTTP " + res.status + " from Servers server."), {
            code: "auth/network-request-failed",
            retryable: res.status >= 500 || res.status === 429
          });
        }

        const json = await res.json();
        if (!json || json.ok === false) {
          const errCode = (json && json.code) || "gsheet/server-error";
          const isAuthErr = errCode.indexOf("auth/") === 0;
          throw Object.assign(new Error((json && json.error) || "Servers server error."), {
            code: errCode,
            retryable: !isAuthErr && errCode === "gsheet/lock-timeout"
          });
        }

        if (typeof json.revision === "number" && json.revision > 0) {
          syncState.lastRevision = json.revision;
          try { localStorage.setItem(GSHEET_LAST_REVISION_KEY, String(json.revision)); } catch (e) {}
        }

        return json;
      } catch (err) {
        lastErr = err;
        const isAbort = err && err.name === "AbortError";
        const isNetwork = err instanceof TypeError || isAbort || (err && err.retryable === true);
        if (!isNetwork || attempt >= maxRetries) {
          throw err;
        }
        const backoffMs = Math.min(1000 * Math.pow(2, attempt) + Math.floor(Math.random() * 350), 15000);
        await sleep(backoffMs);
      }
    }

    throw lastErr || new Error("Servers request failed.");
  }

  /* ---- Local Fallback Cache ---- */
  const lastDeliveredSignature = new Map();

  function safeJsonSignature(val) {
    try { return JSON.stringify(val); } catch (e) { return String(val); }
  }

  function readLocalPath(path) {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    if (clean === "appBranding") {
      try { return JSON.parse(localStorage.getItem("classSchedulerLoginBrandingV1") || "null"); } catch (e) { return null; }
    }
    if (clean === "scheduleData") {
      try { return JSON.parse(localStorage.getItem("g12_school_schedule_2026") || "null"); } catch (e) { return null; }
    }
    if (clean === "config/teachers") {
      try { return JSON.parse(localStorage.getItem("gsheet_local_teachers") || "null") || [...DEFAULT_FACULTY_TEACHERS]; } catch (e) { return [...DEFAULT_FACULTY_TEACHERS]; }
    }
    if (clean === "config/sections") {
      try { return JSON.parse(localStorage.getItem("gsheet_local_sections") || "null") || [...DEFAULT_SCHOOL_SECTIONS]; } catch (e) { return [...DEFAULT_SCHOOL_SECTIONS]; }
    }
    if (clean === "config/teacherAccessCode") {
      return localStorage.getItem("dev_teacher_access_code") || "TEACHER2026";
    }
    if (clean === "developerAccess/dev-uid-0001") {
      return { uid: "dev-uid-0001", email: "dev@school.edu", enabled: true, role: "developer" };
    }
    if (clean.indexOf("users/") === 0) {
      try { return JSON.parse(localStorage.getItem("gsheet_local_" + clean) || "null"); } catch (e) { return null; }
    }
    return null;
  }

  function writeLocalPath(path, data) {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    try {
      if (clean === "appBranding") {
        localStorage.setItem("classSchedulerLoginBrandingV1", JSON.stringify(data));
        localStorage.setItem("dev_branding_settings", JSON.stringify(data));
      } else if (clean === "scheduleData") {
        localStorage.setItem("g12_school_schedule_2026", JSON.stringify(data));
      } else if (clean === "config/teachers") {
        localStorage.setItem("gsheet_local_teachers", JSON.stringify(data));
      } else if (clean === "config/sections") {
        localStorage.setItem("gsheet_local_sections", JSON.stringify(data));
      } else if (clean === "config/teacherAccessCode") {
        localStorage.setItem("dev_teacher_access_code", String(data || ""));
      } else if (clean.indexOf("users/") === 0) {
        localStorage.setItem("gsheet_local_" + clean, JSON.stringify(data));
      }
    } catch (e) {
      console.warn("Local cache write warning:", e);
    }
  }

  /* ---- Persistent Offline Write Queue & Coalescing ---- */
  function loadPendingQueue() {
    try {
      const parsed = JSON.parse(localStorage.getItem(GSHEET_PENDING_QUEUE_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function savePendingQueue(queue) {
    try {
      localStorage.setItem(GSHEET_PENDING_QUEUE_KEY, JSON.stringify(queue));
    } catch (e) {
      console.warn("Pending queue save warning:", e);
    }
    emitSyncStatus({
      pendingWrites: queue.length,
      state: queue.length > 0 ? (navigator.onLine ? "queued" : "offline") : syncState.state
    });
  }

  function enqueuePendingWrite(action, path, data) {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    const queue = loadPendingQueue();
    // Coalesce consecutive overwrites to the same path to avoid redundant writes
    const filtered = queue.filter(function (item) {
      if (item.path !== clean) return true;
      if (action === "set" || action === "remove") return false;
      if (action === "update" && item.action === "update") return false;
      return true;
    });
    filtered.push({
      id: "op-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
      action: action,
      path: clean,
      data: data,
      queuedAt: Date.now()
    });
    savePendingQueue(filtered);
  }

  function hasPendingWriteForPath(path) {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    return loadPendingQueue().some(function (item) { return item.path === clean; });
  }

  let flushInFlight = null;

  async function flushPendingWrites() {
    if (flushInFlight) return flushInFlight;
    const queue = loadPendingQueue();
    if (queue.length === 0) return { ok: true, flushed: 0 };
    if (!navigator.onLine || !getActiveWebAppUrl()) {
      emitSyncStatus({ online: navigator.onLine, state: "offline", pendingWrites: queue.length });
      return { ok: false, flushed: 0, reason: "offline" };
    }

    flushInFlight = (async function () {
      emitSyncStatus({ state: "syncing", lastError: null });
      try {
        // Try atomic batch_ops first (supported by enhanced Code.gs)
        try {
          await gsheetRequest({
            action: "batch_ops",
            ops: queue.map(function (item) {
              return { action: item.action, path: item.path, data: item.data };
            })
          }, { retries: 2 });
        } catch (batchErr) {
          // Graceful fallback if older Code.gs without batch_ops is deployed
          if (batchErr && String(batchErr.message || "").indexOf("Unknown action") !== -1) {
            for (let i = 0; i < queue.length; i++) {
              const op = queue[i];
              await gsheetRequest({ action: op.action, path: op.path, data: op.data }, { retries: 2 });
            }
          } else {
            throw batchErr;
          }
        }

        // Remove only the exact op IDs we just flushed (preserving any newly arrived ops)
        const flushedIds = new Set(queue.map(function (q) { return q.id; }));
        const remaining = loadPendingQueue().filter(function (q) { return !flushedIds.has(q.id); });
        savePendingQueue(remaining);

        const nowIso = new Date().toISOString();
        try { localStorage.setItem(GSHEET_LAST_SYNC_TIME_KEY, nowIso); } catch (e) {}
        emitSyncStatus({
          state: remaining.length > 0 ? "queued" : "synced",
          lastSyncedAt: nowIso,
          lastError: null,
          pendingWrites: remaining.length
        });
        return { ok: true, flushed: queue.length };
      } catch (err) {
        emitSyncStatus({
          state: navigator.onLine ? "error" : "offline",
          lastError: err && err.message ? err.message : String(err),
          pendingWrites: loadPendingQueue().length
        });
        return { ok: false, flushed: 0, error: err };
      } finally {
        flushInFlight = null;
      }
    })();

    return flushInFlight;
  }

  /* ---- Realtime Listener Registry (Diff-Checked to Prevent Flicker) ---- */
  const pathListeners = new Map();

  function notifyPathListeners(path, data, force) {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    const sig = safeJsonSignature(data);
    if (!force && lastDeliveredSignature.get(clean) === sig) {
      return;
    }
    lastDeliveredSignature.set(clean, sig);
    const list = pathListeners.get(clean);
    if (!list || list.length === 0) return;
    const snap = { val: function () { return data; } };
    list.forEach(function (entry) {
      try { entry.cb(snap); } catch (e) { console.error("Listener error:", e); }
    });
  }

  async function fetchPath(path) {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    if (!getActiveWebAppUrl() || !navigator.onLine) {
      return readLocalPath(clean);
    }
    if (hasPendingWriteForPath(clean)) {
      await flushPendingWrites();
      if (hasPendingWriteForPath(clean)) {
        return readLocalPath(clean);
      }
    }
    const res = await gsheetRequest({ action: "get", path: clean });
    writeLocalPath(clean, res.data);
    return res.data;
  }

  /* ---- Apply Pulled Datasets Safely (Never Overwrite Unsynced Local Paths) ---- */
  function applyPulledDatasets(datasets, broadcast) {
    if (!datasets || typeof datasets !== "object") return;

    if (Array.isArray(datasets.scheduleData) && !hasPendingWriteForPath("scheduleData")) {
      writeLocalPath("scheduleData", datasets.scheduleData);
      notifyPathListeners("scheduleData", datasets.scheduleData);
      if (broadcast) broadcastPathUpdate("scheduleData", datasets.scheduleData);
    }
    if (datasets.appBranding && typeof datasets.appBranding === "object" && !hasPendingWriteForPath("appBranding")) {
      writeLocalPath("appBranding", datasets.appBranding);
      notifyPathListeners("appBranding", datasets.appBranding);
      if (broadcast) broadcastPathUpdate("appBranding", datasets.appBranding);
    }
    if (Array.isArray(datasets.teachers) && !hasPendingWriteForPath("config/teachers")) {
      writeLocalPath("config/teachers", datasets.teachers);
      notifyPathListeners("config/teachers", datasets.teachers);
      if (broadcast) broadcastPathUpdate("config/teachers", datasets.teachers);
    }
    if (Array.isArray(datasets.sections) && !hasPendingWriteForPath("config/sections")) {
      writeLocalPath("config/sections", datasets.sections);
      notifyPathListeners("config/sections", datasets.sections);
      if (broadcast) broadcastPathUpdate("config/sections", datasets.sections);
    }
    if (datasets.teacherAccessCode && !hasPendingWriteForPath("config/teacherAccessCode")) {
      writeLocalPath("config/teacherAccessCode", datasets.teacherAccessCode);
      notifyPathListeners("config/teacherAccessCode", datasets.teacherAccessCode);
      if (broadcast) broadcastPathUpdate("config/teacherAccessCode", datasets.teacherAccessCode);
    }
  }

  let pullInFlight = null;

  async function pullAllDatasetsInternal(options) {
    const forceFull = Boolean(options && options.forceFull);
    if (pullInFlight) return pullInFlight;

    if (!navigator.onLine || !getActiveWebAppUrl()) {
      emitSyncStatus({ online: navigator.onLine, state: "offline" });
      return { ok: false, offline: true };
    }

    pullInFlight = (async function () {
      emitSyncStatus({ state: "syncing", online: true, lastError: null });
      try {
        // Step 1: Always flush any pending offline writes before pulling remote state
        if (loadPendingQueue().length > 0) {
          await flushPendingWrites();
        }

        // Step 2: Use smart differential sync (sync_pull_if_changed) unless forceFull is requested
        let res;
        if (!forceFull && syncState.lastRevision > 0) {
          try {
            res = await gsheetRequest({
              action: "sync_pull_if_changed",
              lastRevision: syncState.lastRevision
            }, { retries: 2 });
          } catch (diffErr) {
            if (diffErr && String(diffErr.message || "").indexOf("Unknown action") !== -1) {
              res = await gsheetRequest({ action: "sync_pull_all" }, { retries: 2 });
            } else {
              throw diffErr;
            }
          }
        } else {
          res = await gsheetRequest({ action: "sync_pull_all" }, { retries: 2 });
        }

        if (res && res.datasets) {
          applyPulledDatasets(res.datasets, true);
        }

        const nowIso = new Date().toISOString();
        try { localStorage.setItem(GSHEET_LAST_SYNC_TIME_KEY, nowIso); } catch (e) {}
        emitSyncStatus({
          state: loadPendingQueue().length > 0 ? "queued" : "synced",
          lastSyncedAt: nowIso,
          lastError: null,
          pendingWrites: loadPendingQueue().length
        });
        return res;
      } catch (err) {
        emitSyncStatus({
          state: navigator.onLine ? "error" : "offline",
          lastError: err && err.message ? err.message : String(err)
        });
        throw err;
      } finally {
        pullInFlight = null;
      }
    })();

    return pullInFlight;
  }

  /* ---- Cross-Tab Event Listeners ---- */
  if (syncChannel) {
    syncChannel.onmessage = function (ev) {
      const msg = ev && ev.data;
      if (!msg || msg.type !== "PATH_UPDATED") return;
      if (typeof msg.revision === "number" && msg.revision > syncState.lastRevision) {
        syncState.lastRevision = msg.revision;
      }
      if (!hasPendingWriteForPath(msg.path)) {
        writeLocalPath(msg.path, msg.data);
        notifyPathListeners(msg.path, msg.data);
      }
    };
  }

  window.addEventListener("storage", function (ev) {
    if (!ev || !ev.key) return;
    if (ev.key === "g12_school_schedule_2026") {
      notifyPathListeners("scheduleData", readLocalPath("scheduleData"));
    } else if (ev.key === "classSchedulerLoginBrandingV1") {
      notifyPathListeners("appBranding", readLocalPath("appBranding"));
    } else if (ev.key === "gsheet_local_teachers") {
      notifyPathListeners("config/teachers", readLocalPath("config/teachers"));
    } else if (ev.key === "gsheet_local_sections") {
      notifyPathListeners("config/sections", readLocalPath("config/sections"));
    } else if (ev.key === "dev_teacher_access_code") {
      notifyPathListeners("config/teacherAccessCode", readLocalPath("config/teacherAccessCode"));
    }
  });

  /* ---- Online / Offline & Tab Visibility Smart Lifecycle ---- */
  window.addEventListener("online", function () {
    emitSyncStatus({ online: true, state: "syncing" });
    pullAllDatasetsInternal({ forceFull: false }).catch(function () {});
  });

  window.addEventListener("offline", function () {
    emitSyncStatus({ online: false, state: "offline" });
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && navigator.onLine && getActiveWebAppUrl()) {
      pullAllDatasetsInternal({ forceFull: false }).catch(function () {});
    }
  });

  /* ---- Single Batched Revision-Aware Polling Loop (Pauses on Hidden Tabs) ---- */
  setInterval(function () {
    if (document.hidden || !navigator.onLine || !getActiveWebAppUrl()) return;
    if (loadPendingQueue().length > 0) {
      flushPendingWrites().catch(function () {});
      return;
    }
    if (pathListeners.size > 0) {
      pullAllDatasetsInternal({ forceFull: false }).catch(function () {});
    }
  }, Data_Server_Md_CONFIG.pollIntervalMs);

  /* ---- Database Adapter ---- */
  const databaseInstance = {
    ref: function (path) {
      const clean = String(path || "").replace(/^\/+|\/+$/g, "");
      return {
        once: async function () {
          const data = await fetchPath(clean);
          return { val: function () { return data; } };
        },
        on: function (eventType, cb, errCb) {
          if (eventType !== "value") return;
          if (!pathListeners.has(clean)) pathListeners.set(clean, []);
          pathListeners.get(clean).push({ cb: cb, errCb: errCb });

          // Deliver cached value immediately for instant UI responsiveness
          const cached = readLocalPath(clean);
          if (cached !== null && cached !== undefined) {
            try { cb({ val: function () { return cached; } }); } catch (e) {}
          }

          fetchPath(clean)
            .then(function (data) {
              lastDeliveredSignature.set(clean, safeJsonSignature(data));
              cb({ val: function () { return data; } });
            })
            .catch(function (err) {
              if (typeof errCb === "function") errCb(err);
              else cb({ val: function () { return readLocalPath(clean); } });
            });
        },
        off: function (eventType, cb) {
          if (!pathListeners.has(clean)) return;
          if (!cb) {
            pathListeners.delete(clean);
          } else {
            const filtered = pathListeners.get(clean).filter(function (entry) { return entry.cb !== cb; });
            pathListeners.set(clean, filtered);
          }
        },
        set: async function (data) {
          writeLocalPath(clean, data);
          notifyPathListeners(clean, data, true);
          broadcastPathUpdate(clean, data);

          if (!getActiveWebAppUrl()) return;

          if (!navigator.onLine) {
            enqueuePendingWrite("set", clean, data);
            return;
          }

          emitSyncStatus({ state: "syncing", lastError: null });
          try {
            await gsheetRequest({ action: "set", path: clean, data: data });
            const nowIso = new Date().toISOString();
            try { localStorage.setItem(GSHEET_LAST_SYNC_TIME_KEY, nowIso); } catch (e) {}
            emitSyncStatus({ state: "synced", lastSyncedAt: nowIso, lastError: null });
          } catch (err) {
            enqueuePendingWrite("set", clean, data);
            emitSyncStatus({
              state: navigator.onLine ? "queued" : "offline",
              lastError: err && err.message ? err.message : String(err)
            });
          }
        },
        update: async function (data) {
          const merged = Object.assign({}, readLocalPath(clean) || {}, data || {});
          writeLocalPath(clean, merged);
          notifyPathListeners(clean, merged, true);
          broadcastPathUpdate(clean, merged);

          if (!getActiveWebAppUrl()) return;

          if (!navigator.onLine) {
            enqueuePendingWrite("update", clean, data);
            return;
          }

          emitSyncStatus({ state: "syncing", lastError: null });
          try {
            await gsheetRequest({ action: "update", path: clean, data: data });
            const nowIso = new Date().toISOString();
            try { localStorage.setItem(GSHEET_LAST_SYNC_TIME_KEY, nowIso); } catch (e) {}
            emitSyncStatus({ state: "synced", lastSyncedAt: nowIso, lastError: null });
          } catch (err) {
            enqueuePendingWrite("update", clean, data);
            emitSyncStatus({
              state: navigator.onLine ? "queued" : "offline",
              lastError: err && err.message ? err.message : String(err)
            });
          }
        },
        remove: async function () {
          writeLocalPath(clean, null);
          notifyPathListeners(clean, null, true);
          broadcastPathUpdate(clean, null);

          if (!getActiveWebAppUrl()) return;

          if (!navigator.onLine) {
            enqueuePendingWrite("remove", clean, null);
            return;
          }

          emitSyncStatus({ state: "syncing", lastError: null });
          try {
            await gsheetRequest({ action: "remove", path: clean });
            const nowIso = new Date().toISOString();
            try { localStorage.setItem(GSHEET_LAST_SYNC_TIME_KEY, nowIso); } catch (e) {}
            emitSyncStatus({ state: "synced", lastSyncedAt: nowIso, lastError: null });
          } catch (err) {
            enqueuePendingWrite("remove", clean, null);
            emitSyncStatus({
              state: navigator.onLine ? "queued" : "offline",
              lastError: err && err.message ? err.message : String(err)
            });
          }
        }
      };
    }
  };

  /* ---- Auth Adapter ---- */
  const authListeners = [];
  let currentUser = null;
  try {
    currentUser = JSON.parse(sessionStorage.getItem(GSHEET_SESSION_USER_KEY) || "null");
  } catch (e) {
    currentUser = null;
  }

  function setCurrentUser(user) {
    currentUser = user;
    if (user) sessionStorage.setItem(GSHEET_SESSION_USER_KEY, JSON.stringify(user));
    else sessionStorage.removeItem(GSHEET_SESSION_USER_KEY);
    authListeners.forEach(function (cb) {
      try { cb(currentUser); } catch (e) { console.error("Auth listener error:", e); }
    });
  }

  const authInstance = {
    get currentUser() {
      return currentUser;
    },
    onAuthStateChanged: function (cb) {
      authListeners.push(cb);
      setTimeout(function () { cb(currentUser); }, 0);
      return function () {
        const idx = authListeners.indexOf(cb);
        if (idx > -1) authListeners.splice(idx, 1);
      };
    },
    signInWithEmailAndPassword: async function (email, password) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      if (!getActiveWebAppUrl()) {
        if (cleanEmail === "dev@school.edu" && password === "DevAdmin2026!") {
          const user = { uid: "dev-uid-0001", email: cleanEmail };
          setCurrentUser(user);
          return { user: user };
        }
        throw Object.assign(
          new Error("Server URL not set. Sign in with dev@school.edu / DevAdmin2026! in dev.html to configure it."),
          { code: "auth/invalid-credential" }
        );
      }
      const res = await gsheetRequest({
        action: "auth_signin",
        email: cleanEmail,
        password: password
      }, { retries: 2 });
      setCurrentUser(res.user);
      // Force full dataset sync immediately after sign-in
      pullAllDatasetsInternal({ forceFull: true }).catch(function (err) {
        console.warn("Post-login Server dataset sync warning:", err);
      });
      return { user: res.user };
    },
    createUserWithEmailAndPassword: async function (email, password) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      if (!getActiveWebAppUrl()) {
        throw Object.assign(
          new Error("Connect your Server Web App URL in dev.html before registering new accounts."),
          { code: "gsheet/not-configured" }
        );
      }
      const res = await gsheetRequest({
        action: "auth_signup",
        email: cleanEmail,
        password: password
      }, { retries: 2 });
      setCurrentUser(res.user);
      pullAllDatasetsInternal({ forceFull: true }).catch(function (err) {
        console.warn("Post-signup Server dataset sync warning:", err);
      });
      return { user: res.user };
    },
    signOut: async function () {
      setCurrentUser(null);
    }
  };

  /* ---- Direct Servers Full-Dataset Sync API (100% Backward Compatible + v2 Telemetry) ---- */
  window.Data_Server_Md_API = {
    getUrl: getActiveWebAppUrl,
    setUrl: function (url) {
      const clean = String(url || "").trim();
      localStorage.setItem(gsas_LRU_themplate_md_STORAGE_KEY, clean);
      Data_Server_Md_CONFIG.webAppUrl = clean;
      firebaseConfig.webAppUrl = clean;
    },
    testConnection: async function () {
      const url = getActiveWebAppUrl();
      if (!url) throw new Error("Please enter and save a valid Google Apps Script Web App URL first.");
      const res = await fetchWithTimeout(url + "?action=ping&_ts=" + Date.now(), { method: "GET" }, 15000);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    },
    pushAllDatasets: async function (datasets) {
      emitSyncStatus({ state: "syncing", lastError: null });
      try {
        const res = await gsheetRequest({ action: "sync_push_all", datasets: datasets });
        if (datasets) {
          if (Array.isArray(datasets.scheduleData)) writeLocalPath("scheduleData", datasets.scheduleData);
          if (datasets.appBranding) writeLocalPath("appBranding", datasets.appBranding);
          if (Array.isArray(datasets.teachers)) writeLocalPath("config/teachers", datasets.teachers);
          if (Array.isArray(datasets.sections)) writeLocalPath("config/sections", datasets.sections);
          if (datasets.teacherAccessCode) writeLocalPath("config/teacherAccessCode", datasets.teacherAccessCode);
        }
        const nowIso = new Date().toISOString();
        try { localStorage.setItem(GSHEET_LAST_SYNC_TIME_KEY, nowIso); } catch (e) {}
        emitSyncStatus({ state: "synced", lastSyncedAt: nowIso, lastError: null });
        return res;
      } catch (err) {
        emitSyncStatus({
          state: navigator.onLine ? "error" : "offline",
          lastError: err && err.message ? err.message : String(err)
        });
        throw err;
      }
    },
    pullAllDatasets: function () {
      return pullAllDatasetsInternal({ forceFull: true });
    },
    syncNow: function () {
      return pullAllDatasetsInternal({ forceFull: true });
    },
    flushPendingWrites: flushPendingWrites,
    getSyncStatus: function () {
      return Object.assign({}, syncState, { pendingWrites: loadPendingQueue().length });
    },
    onSyncStatusChange: function (cb) {
      if (typeof cb !== "function") return function () {};
      syncStatusListeners.push(cb);
      try { cb(Object.assign({}, syncState, { pendingWrites: loadPendingQueue().length })); } catch (e) {}
      return function () {
        const idx = syncStatusListeners.indexOf(cb);
        if (idx > -1) syncStatusListeners.splice(idx, 1);
      };
    }
  };

  /* ---- Expose Firebase-Compatible Interface Backed by Servers ---- */
  const gsheetFirebaseShim = {
    apps: [],
    initializeApp: function () {
      if (this.apps.length === 0) this.apps.push({ name: "[DEFAULT]", backend: "google-sheets-v2" });
      return this.apps[0];
    },
    database: function () {
      return databaseInstance;
    },
    auth: function () {
      return authInstance;
    }
  };
  gsheetFirebaseShim.database.ServerValue = {
    get TIMESTAMP() {
      return Date.now();
    }
  };

  window.firebase = gsheetFirebaseShim;

  /* ---- Initial Pending Queue Count & Background Sync on Page Load ---- */
  syncState.pendingWrites = loadPendingQueue().length;
  if (getActiveWebAppUrl() && navigator.onLine) {
    pullAllDatasetsInternal({ forceFull: false }).catch(function (err) {
      console.warn("Initial Servers dataset sync warning:", err);
    });
  }
})();
