/**
 * ============================================================================
 * GRADE 12 CLASS SCHEDULER — ENHANCED GOOGLE SHEETS BACKEND SERVER v2 (Code.gs)
 * ============================================================================
 * Setup Instructions:
 * 1. Open your Google Spreadsheet -> Extensions -> Apps Script.
 * 2. Paste this entire file into Code.gs and Save.
 * 3. Select "initializeAllSheets" in the toolbar and click Run (authorize once).
 * 4. Click Deploy -> Manage deployments -> Edit (or New deployment) -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 * 5. Keep your deployed Web App URL (already embedded in firebase-config.js).
 *
 * Enhanced v2 Server Features:
 *  - Server-side _sync_revision counter in config_settings for ultra-fast
 *    differential sync (sync_pull_if_changed / get_revision).
 *  - Atomic batch_ops endpoint to flush offline queues in a single script lock.
 *  - Full backward compatibility with ping, get, set, update, remove,
 *    auth_signin, auth_signup, sync_push_all, and sync_pull_all.
 * ============================================================================
 */

const SHEET_TABS = {
  SCHEDULE: "scheduleData",
  BRANDING: "appBranding",
  TEACHERS: "config_teachers",
  SECTIONS: "config_sections",
  SETTINGS: "config_settings",
  USERS: "users",
  DEVELOPERS: "developerAccess"
};

const DEFAULT_BRANDING_ROWS = [
  ["header", "Grade 12 Class Scheduler"],
  ["subtitle", "Secure access for authorized users"],
  ["logoUrl", ""],
  ["footer", "Class Scheduler • Authorized access only"],
  ["colorPrimary", "#12345a"],
  ["colorAccent", "#f4b400"]
];

const DEFAULT_TEACHERS_LIST = [
  "A. F. GALLARDO", "A. NACORDA", "AGUIRRE", "BAYATO", "C. REYES",
  "CABADING", "CABILAN", "CARTUCIANO", "CORDOVA", "DAGATAN",
  "DELA CRUZ", "ENTERO", "GALLARDO", "GARCIA", "LAPIZ",
  "M. TORREFRANCA", "MENDOZA", "MIRANDA", "MONLEON", "MONTES",
  "MORI", "NAILON", "NOBE", "OLIVA", "PELIGRO",
  "PIAMONTE", "R. Q. REYES", "RECILLA", "SANCHEZ", "SANTOS",
  "SINADJAN", "TOPIA", "TUMULAK", "VILLANUEVA", "VIVAS"
];

const DEFAULT_SECTIONS_LIST = [
  ["ARTS & DESIGN", "ACADEMIC"],
  ["ABM 1", "ACADEMIC"],
  ["ABM 2", "ACADEMIC"],
  ["ABM 3", "ACADEMIC"],
  ["STEM 1", "ACADEMIC"],
  ["STEM 2", "ACADEMIC"],
  ["STEM 3", "ACADEMIC"],
  ["HUMSS 1", "ACADEMIC"],
  ["HUMSS 2", "ACADEMIC"],
  ["HUMSS 3", "ACADEMIC"],
  ["HUMSS 4", "ACADEMIC"],
  ["GAS 1", "ACADEMIC"],
  ["GAS 2", "ACADEMIC"],
  ["HE 1", "TVL"],
  ["HE 2", "TVL"],
  ["HE 3", "TVL"],
  ["HEI 1", "TVL"],
  ["HI 1", "TVL"],
  ["HI 2", "TVL"],
  ["HI 3", "TVL"],
  ["HI 4", "TVL"]
];

function getOrCreateSheet(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0 && headers && headers.length) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#ffffff");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function hashPasswordWithSalt(password, salt) {
  const raw = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + ":" + String(password),
    Utilities.Charset.UTF_8
  );
  const hex = raw.map(function (b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? "0" + v : v;
  }).join("");
  return salt + "$" + hex;
}

function verifyPasswordHash(password, storedHash) {
  if (!storedHash || String(storedHash).indexOf("$") === -1) return false;
  const parts = String(storedHash).split("$");
  const salt = parts[0];
  return hashPasswordWithSalt(password, salt) === String(storedHash);
}

function getCurrentRevision() {
  const raw = readSetting("_sync_revision");
  const num = Number(raw);
  return isNaN(num) || num <= 0 ? 1 : num;
}

function bumpRevision() {
  const nextRev = getCurrentRevision() + 1;
  writeSetting("_sync_revision", String(nextRev));
  writeSetting("_sync_updated_at", new Date().toISOString());
  return nextRev;
}

/**
 * Run this function ONCE from the Apps Script Editor to create all 7 tabs
 * and seed the default developer account (dev@school.edu / DevAdmin2026!).
 */
function initializeAllSheets() {
  getOrCreateSheet(SHEET_TABS.SCHEDULE, ["id", "section", "day", "time", "subject", "teacher", "room"]);
  const sBranding = getOrCreateSheet(SHEET_TABS.BRANDING, ["key", "value"]);
  const sTeachers = getOrCreateSheet(SHEET_TABS.TEACHERS, ["teacherName"]);
  const sSections = getOrCreateSheet(SHEET_TABS.SECTIONS, ["name", "track"]);
  const sSettings = getOrCreateSheet(SHEET_TABS.SETTINGS, ["key", "value"]);
  const sUsers = getOrCreateSheet(SHEET_TABS.USERS, ["uid", "email", "passwordHash", "role", "fullName", "familyName", "matchedTeacher", "updatedAt"]);
  const sDevs = getOrCreateSheet(SHEET_TABS.DEVELOPERS, ["uid", "email", "enabled", "role"]);

  if (sBranding.getLastRow() <= 1) {
    sBranding.getRange(2, 1, DEFAULT_BRANDING_ROWS.length, 2).setValues(DEFAULT_BRANDING_ROWS);
  }
  if (sTeachers.getLastRow() <= 1) {
    sTeachers.getRange(2, 1, DEFAULT_TEACHERS_LIST.length, 1)
      .setValues(DEFAULT_TEACHERS_LIST.map(function (t) { return [t]; }));
  }
  if (sSections.getLastRow() <= 1) {
    sSections.getRange(2, 1, DEFAULT_SECTIONS_LIST.length, 2).setValues(DEFAULT_SECTIONS_LIST);
  }
  if (sSettings.getLastRow() <= 1) {
    sSettings.appendRow(["teacherAccessCode", "TEACHER2026"]);
    sSettings.appendRow(["_sync_revision", "1"]);
    sSettings.appendRow(["_sync_updated_at", new Date().toISOString()]);
  }
  if (sUsers.getLastRow() <= 1) {
    const devUid = "dev-uid-0001";
    const salt = Utilities.getUuid().replace(/-/g, "").slice(0, 16);
    const devHash = hashPasswordWithSalt("DevAdmin2026!", salt);
    sUsers.appendRow([devUid, "dev@school.edu", devHash, "developer", "System Developer", "DEVELOPER", "", Date.now()]);
  }
  if (sDevs.getLastRow() <= 1) {
    sDevs.appendRow(["dev-uid-0001", "dev@school.edu", true, "developer"]);
  }
  return "All 7 Server tabs initialized successfully!";
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "ping";
    if (action === "ping") {
      return jsonResponse({
        ok: true,
        server: "Grade 12 Class Scheduler Servers API v2",
        revision: getCurrentRevision(),
        timestamp: new Date().toISOString()
      });
    }
    if (action === "get_revision") {
      return jsonResponse({
        ok: true,
        revision: getCurrentRevision(),
        updatedAt: readSetting("_sync_updated_at") || new Date().toISOString()
      });
    }
    if (action === "sync_pull_all") {
      return jsonResponse({
        ok: true,
        revision: getCurrentRevision(),
        datasets: readAllDatasets(),
        timestamp: new Date().toISOString()
      });
    }
    return jsonResponse({ ok: false, error: "Unsupported GET action: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (lockErr) {
    return jsonResponse({
      ok: false,
      code: "gsheet/lock-timeout",
      error: "Server is busy processing another write. Please retry."
    });
  }

  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const body = JSON.parse(raw);
    const action = String(body.action || "");

    if (action === "ping") {
      return jsonResponse({
        ok: true,
        server: "Grade 12 Class Scheduler Servers API v2",
        revision: getCurrentRevision(),
        timestamp: new Date().toISOString()
      });
    }
    if (action === "get_revision") {
      return jsonResponse({
        ok: true,
        revision: getCurrentRevision(),
        updatedAt: readSetting("_sync_updated_at") || new Date().toISOString()
      });
    }
    if (action === "get") {
      return jsonResponse({
        ok: true,
        revision: getCurrentRevision(),
        data: handleGetPath(body.path)
      });
    }
    if (action === "set") {
      handleSetPath(body.path, body.data);
      const rev = bumpRevision();
      return jsonResponse({ ok: true, revision: rev, timestamp: new Date().toISOString() });
    }
    if (action === "update") {
      handleUpdatePath(body.path, body.data);
      const rev = bumpRevision();
      return jsonResponse({ ok: true, revision: rev, timestamp: new Date().toISOString() });
    }
    if (action === "remove") {
      handleRemovePath(body.path);
      const rev = bumpRevision();
      return jsonResponse({ ok: true, revision: rev, timestamp: new Date().toISOString() });
    }
    if (action === "batch_ops") {
      const ops = Array.isArray(body.ops) ? body.ops : [];
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (!op || !op.action) continue;
        if (op.action === "set") handleSetPath(op.path, op.data);
        else if (op.action === "update") handleUpdatePath(op.path, op.data);
        else if (op.action === "remove") handleRemovePath(op.path);
      }
      const rev = ops.length > 0 ? bumpRevision() : getCurrentRevision();
      return jsonResponse({
        ok: true,
        applied: ops.length,
        revision: rev,
        timestamp: new Date().toISOString()
      });
    }
    if (action === "auth_signin") {
      return jsonResponse(handleAuthSignIn(body.email, body.password));
    }
    if (action === "auth_signup") {
      const result = handleAuthSignUp(body.email, body.password);
      if (result && result.ok) {
        result.revision = bumpRevision();
      }
      return jsonResponse(result);
    }
    if (action === "sync_push_all") {
      const ds = body.datasets || {};
      if (Array.isArray(ds.scheduleData)) writeScheduleData(ds.scheduleData);
      if (ds.appBranding && typeof ds.appBranding === "object") writeBranding(ds.appBranding);
      if (Array.isArray(ds.teachers)) writeTeachers(ds.teachers);
      if (Array.isArray(ds.sections)) writeSections(ds.sections);
      if (ds.teacherAccessCode) writeSetting("teacherAccessCode", String(ds.teacherAccessCode));
      const rev = bumpRevision();
      return jsonResponse({ ok: true, revision: rev, timestamp: new Date().toISOString() });
    }
    if (action === "sync_pull_if_changed") {
      const currentRev = getCurrentRevision();
      const clientRev = Number(body.lastRevision || 0);
      if (clientRev > 0 && clientRev === currentRev) {
        return jsonResponse({
          ok: true,
          changed: false,
          revision: currentRev,
          timestamp: new Date().toISOString()
        });
      }
      return jsonResponse({
        ok: true,
        changed: true,
        revision: currentRev,
        datasets: readAllDatasets(),
        timestamp: new Date().toISOString()
      });
    }
    if (action === "sync_pull_all") {
      return jsonResponse({
        ok: true,
        changed: true,
        revision: getCurrentRevision(),
        datasets: readAllDatasets(),
        timestamp: new Date().toISOString()
      });
    }

    return jsonResponse({ ok: false, error: "Unknown action: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---- DATASET READERS & WRITERS ---- */

function readAllDatasets() {
  return {
    scheduleData: readScheduleData(),
    appBranding: readBranding(),
    teachers: readTeachers(),
    sections: readSections(),
    teacherAccessCode: readSetting("teacherAccessCode") || "TEACHER2026"
  };
}

function readScheduleData() {
  const sheet = getOrCreateSheet(SHEET_TABS.SCHEDULE, ["id", "section", "day", "time", "subject", "teacher", "room"]);
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return [];
  const list = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[1] && !r[4]) continue;
    list.push({
      id: String(r[0] || ("slot-" + i)),
      section: String(r[1] || ""),
      day: String(r[2] || ""),
      time: String(r[3] || ""),
      subject: String(r[4] || ""),
      teacher: String(r[5] || ""),
      room: String(r[6] || "")
    });
  }
  return list;
}

function writeScheduleData(slots) {
  const sheet = getOrCreateSheet(SHEET_TABS.SCHEDULE, ["id", "section", "day", "time", "subject", "teacher", "room"]);
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).clearContent();
  }
  if (!Array.isArray(slots) || slots.length === 0) return;
  const rows = slots.map(function (s, idx) {
    return [
      String(s.id || ("slot-" + Date.now() + "-" + idx)),
      String(s.section || ""),
      String(s.day || ""),
      String(s.time || ""),
      String(s.subject || ""),
      String(s.teacher || ""),
      String(s.room || "")
    ];
  });
  sheet.getRange(2, 1, rows.length, 7).setValues(rows);
}

function readBranding() {
  const sheet = getOrCreateSheet(SHEET_TABS.BRANDING, ["key", "value"]);
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return null;
  const obj = {};
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0]) obj[String(rows[i][0])] = String(rows[i][1] || "");
  }
  return obj;
}

function writeBranding(obj) {
  const sheet = getOrCreateSheet(SHEET_TABS.BRANDING, ["key", "value"]);
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).clearContent();
  }
  const entries = Object.keys(obj || {}).map(function (k) { return [k, String(obj[k] || "")]; });
  if (entries.length > 0) {
    sheet.getRange(2, 1, entries.length, 2).setValues(entries);
  }
}

function readTeachers() {
  const sheet = getOrCreateSheet(SHEET_TABS.TEACHERS, ["teacherName"]);
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return [];
  const list = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0]) list.push(String(rows[i][0]).trim());
  }
  return list;
}

function writeTeachers(teachers) {
  const sheet = getOrCreateSheet(SHEET_TABS.TEACHERS, ["teacherName"]);
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).clearContent();
  }
  if (!Array.isArray(teachers) || teachers.length === 0) return;
  const rows = teachers.map(function (t) { return [String(t || "").trim()]; }).filter(function (r) { return r[0]; });
  if (rows.length > 0) sheet.getRange(2, 1, rows.length, 1).setValues(rows);
}

function readSections() {
  const sheet = getOrCreateSheet(SHEET_TABS.SECTIONS, ["name", "track"]);
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return [];
  const list = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0]) {
      list.push({ name: String(rows[i][0]).trim(), track: String(rows[i][1] || "ACADEMIC").trim() });
    }
  }
  return list;
}

function writeSections(sections) {
  const sheet = getOrCreateSheet(SHEET_TABS.SECTIONS, ["name", "track"]);
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).clearContent();
  }
  if (!Array.isArray(sections) || sections.length === 0) return;
  const rows = sections.map(function (s) {
    return [String(s.name || "").trim(), String(s.track || "ACADEMIC").trim()];
  }).filter(function (r) { return r[0]; });
  if (rows.length > 0) sheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

function readSetting(key) {
  const sheet = getOrCreateSheet(SHEET_TABS.SETTINGS, ["key", "value"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) return String(rows[i][1] || "");
  }
  return null;
}

function writeSetting(key, value) {
  const sheet = getOrCreateSheet(SHEET_TABS.SETTINGS, ["key", "value"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) {
      sheet.getRange(i + 1, 2).setValue(String(value || ""));
      return;
    }
  }
  sheet.appendRow([String(key), String(value || "")]);
}

/* ---- USERS & DEVELOPER ACCESS ---- */

function readUserProfile(uid) {
  const sheet = getOrCreateSheet(SHEET_TABS.USERS, ["uid", "email", "passwordHash", "role", "fullName", "familyName", "matchedTeacher", "updatedAt"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(uid)) {
      return {
        uid: String(rows[i][0]),
        email: String(rows[i][1] || ""),
        role: String(rows[i][3] || "admin"),
        fullName: String(rows[i][4] || ""),
        familyName: String(rows[i][5] || ""),
        matchedTeacher: String(rows[i][6] || ""),
        updatedAt: rows[i][7] || Date.now()
      };
    }
  }
  return null;
}

function updateUserProfile(uid, data) {
  const sheet = getOrCreateSheet(SHEET_TABS.USERS, ["uid", "email", "passwordHash", "role", "fullName", "familyName", "matchedTeacher", "updatedAt"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(uid)) {
      if (data.email !== undefined) sheet.getRange(i + 1, 2).setValue(String(data.email));
      if (data.role !== undefined) sheet.getRange(i + 1, 4).setValue(String(data.role));
      if (data.fullName !== undefined) sheet.getRange(i + 1, 5).setValue(String(data.fullName));
      if (data.familyName !== undefined) sheet.getRange(i + 1, 6).setValue(String(data.familyName));
      if (data.matchedTeacher !== undefined) sheet.getRange(i + 1, 7).setValue(String(data.matchedTeacher));
      sheet.getRange(i + 1, 8).setValue(Date.now());
      return;
    }
  }
}

function readDeveloperAccess(uid) {
  const sheet = getOrCreateSheet(SHEET_TABS.DEVELOPERS, ["uid", "email", "enabled", "role"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(uid)) {
      const enabledVal = rows[i][2];
      const isEnabled = enabledVal === true || String(enabledVal).toUpperCase() === "TRUE";
      return {
        uid: String(rows[i][0]),
        email: String(rows[i][1] || ""),
        enabled: isEnabled,
        role: String(rows[i][3] || "developer")
      };
    }
  }
  return null;
}

function handleAuthSignIn(email, password) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const sheet = getOrCreateSheet(SHEET_TABS.USERS, ["uid", "email", "passwordHash", "role", "fullName", "familyName", "matchedTeacher", "updatedAt"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || "").trim().toLowerCase() === cleanEmail) {
      if (verifyPasswordHash(password, rows[i][2])) {
        return { ok: true, user: { uid: String(rows[i][0]), email: cleanEmail } };
      }
      return { ok: false, code: "auth/wrong-password", error: "Incorrect email or password." };
    }
  }
  return { ok: false, code: "auth/user-not-found", error: "Incorrect email or password." };
}

function handleAuthSignUp(email, password) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !password || String(password).length < 6) {
    return { ok: false, code: "auth/weak-password", error: "Password must be at least 6 characters." };
  }
  const sheet = getOrCreateSheet(SHEET_TABS.USERS, ["uid", "email", "passwordHash", "role", "fullName", "familyName", "matchedTeacher", "updatedAt"]);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || "").trim().toLowerCase() === cleanEmail) {
      return { ok: false, code: "auth/email-already-in-use", error: "An account with this email already exists." };
    }
  }
  const uid = "usr-" + Utilities.getUuid().slice(0, 12);
  const salt = Utilities.getUuid().replace(/-/g, "").slice(0, 16);
  const hash = hashPasswordWithSalt(password, salt);
  sheet.appendRow([uid, cleanEmail, hash, "admin", "", "", "", Date.now()]);
  return { ok: true, user: { uid: uid, email: cleanEmail } };
}

/* ---- PATH ROUTER ---- */

function handleGetPath(path) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  if (clean === "scheduleData") return readScheduleData();
  if (clean === "appBranding") return readBranding();
  if (clean === "config/teachers") return readTeachers();
  if (clean === "config/sections") return readSections();
  if (clean === "config/teacherAccessCode") return readSetting("teacherAccessCode") || "TEACHER2026";
  if (clean.indexOf("developerAccess/") === 0) {
    return readDeveloperAccess(clean.split("/")[1]);
  }
  if (clean.indexOf("users/") === 0) {
    const parts = clean.split("/");
    return readUserProfile(parts[1]);
  }
  return null;
}

function handleSetPath(path, data) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  if (clean === "scheduleData") return writeScheduleData(Array.isArray(data) ? data : []);
  if (clean === "appBranding") return writeBranding(data || {});
  if (clean === "config/teachers") return writeTeachers(Array.isArray(data) ? data : []);
  if (clean === "config/sections") return writeSections(Array.isArray(data) ? data : []);
  if (clean === "config/teacherAccessCode") return writeSetting("teacherAccessCode", String(data || ""));
  if (clean.indexOf("users/") === 0) {
    return updateUserProfile(clean.split("/")[1], data || {});
  }
}

function handleUpdatePath(path, data) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  if (clean === "appBranding") {
    const current = readBranding() || {};
    const merged = Object.assign({}, current, data || {});
    return writeBranding(merged);
  }
  if (clean.indexOf("users/") === 0) {
    return updateUserProfile(clean.split("/")[1], data || {});
  }
  return handleSetPath(clean, data);
}

function handleRemovePath(path) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  if (clean === "scheduleData") return writeScheduleData([]);
  if (clean === "appBranding") return writeBranding({});
  if (clean === "config/teachers") return writeTeachers([]);
  if (clean === "config/sections") return writeSections([]);
  if (clean === "config/teacherAccessCode") return writeSetting("teacherAccessCode", "");
}
