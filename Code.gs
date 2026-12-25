/** Centralized Conversational Audio Annotation Platform — Backend
 *  Google Apps Script: Sheets as DB, Drive for files.
 *  See SETUP.md for instructions.
 */

const ADMIN_CODE   = 'myAdmin2026';
const ROOT_NAME    = 'Audio Annotation Platform';
const DEFAULT_RULES = {rate:48000,bits:24,channels:1,minDur:180,maxDur:360,maxSeg:40,targetMin:30};

/* ====== helpers ====== */
const prop_  = () => PropertiesService.getScriptProperties();
const cache_ = () => CacheService.getScriptCache();
const out_   = o  => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const rules_ = () => { const s = prop_().getProperty('rules'); return s ? JSON.parse(s) : DEFAULT_RULES; };
const safe_  = s  => { if (!/^[\w \-().]{1,80}$/.test(s)) throw new Error('Invalid characters in name'); return s; };
const cell_  = v  => { v = String(v == null ? '' : v); return /^[=+\-@]/.test(v) ? "'" + v : v; };
const lock_  = fn => { const lk = LockService.getScriptLock(); lk.waitLock(30000); try { return fn(); } finally { lk.releaseLock(); } };

/* ====== Spreadsheet ====== */
function ss_() {
  const id = prop_().getProperty('ssId');
  if (id) try { return SpreadsheetApp.openById(id); } catch(e) {}
  const ss = SpreadsheetApp.create('Audio Annotation Platform — Data');
  prop_().setProperty('ssId', ss.getId());
  initSheets_(ss);
  return ss;
}

function initSheets_(ss) {
  // Users sheet
  const u = ss.getSheets()[0];
  u.setName('Users');
  u.appendRow(['userId','name','role','languages','createdAt','lastLogin','status']);
  u.setFrozenRows(1);
  // Add default admin
  u.appendRow(['admin','Admin','admin','ALL',new Date(),new Date(),'active']);

  // Conversations sheet
  const c = ss.insertSheet('Conversations');
  c.appendRow(['convId','language','dialect','topic','format','status','annotatorId','reviewerId',
    'uploadDate','spk1FileId','spk2FileId','segZipFileId','annotationFileId','transcriptFileId',
    'duration','segCount','qcResult','qcComments','reviewDate','lastSaved']);
  c.setFrozenRows(1);

  // Speakers sheet
  const s = ss.insertSheet('Speakers');
  s.appendRow(['convId','channel','userId','age','gender','nativeLang','state','country']);
  s.setFrozenRows(1);
}

function sheet_(name) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) { initSheets_(ss); sh = ss.getSheetByName(name); }
  return sh;
}

function findRow_(sh, col, val) {
  if (sh.getLastRow() < 2) return null;
  const data = sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < data.length; i++) if (String(data[i][0]) === String(val)) return i + 2;
  return null;
}

function allRows_(sh) {
  if (sh.getLastRow() < 2) return [];
  const hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
  return data.map(r => { const o = {}; hdr.forEach((h, i) => o[h] = r[i]); return o; });
}

/* ====== Drive ====== */
function rootFolder_() {
  const it = DriveApp.getFoldersByName(ROOT_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_NAME);
}

function convFolder_(language, convId) {
  return lock_(() => {
    const root = rootFolder_();
    const langIt = root.getFoldersByName(language);
    const lang = langIt.hasNext() ? langIt.next() : root.createFolder(language);
    const cIt = lang.getFoldersByName(convId);
    return cIt.hasNext() ? cIt.next() : lang.createFolder(convId);
  });
}

/* ====== Endpoints ====== */
function doGet(e) {
  return out_({ ok: true, rules: rules_() });
}

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);
    const action = b.action;

    // Instant ping for warm-up (no DB hit)
    if (action === 'ping')         return out_({ ok: true });

    // No auth needed
    if (action === 'login')        return out_(login_(b));
    if (action === 'getRules')     return out_({ ok: true, rules: rules_() });
    if (action === 'chunk')        return out_(chunk_(b));

    // Admin actions
    if (action === 'setRules')     return out_(setRules_(b));
    if (action === 'addUser')      return out_(addUser_(b));
    if (action === 'deleteUser')   return out_(deleteUser_(b));
    if (action === 'assignReviewer') return out_(assignReviewer_(b));
    if (action === 'exportData')   return out_(exportData_(b));
    if (action === 'getDriveFolders') return out_(getDriveFolders_(b));

    // Auth: check userId exists
    const user = getUser_(b.userId);
    if (!user) return out_({ ok: false, error: 'User ID not found. Contact admin.' });

    if (action === 'dashboard')    return out_(dashboard_(b, user));
    if (action === 'myConversations') return out_(myConversations_(b, user));
    if (action === 'getConversation') return out_(getConversation_(b, user));
    if (action === 'startUpload')  return out_(startUpload_(b, user));
    if (action === 'saveConversation') return out_(saveConversation_(b, user));
    if (action === 'submitForReview') return out_(submitReview_(b, user));
    if (action === 'reviewAction') return out_(reviewAction_(b, user));
    if (action === 'getAnnotation') return out_(getAnnotation_(b, user));
    if (action === 'deleteConversation') return out_(deleteConversation_(b, user));

    return out_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return out_({ ok: false, retry: true, error: String(err.message || err) });
  }
}

/* ====== User management ====== */
function getUser_(userId) {
  if (!userId) return null;
  const sh = sheet_('Users');
  const row = findRow_(sh, 1, userId);
  if (!row) return null;
  const vals = sh.getRange(row, 1, 1, 7).getValues()[0];
  return { userId: vals[0], name: vals[1], role: vals[2], languages: vals[3], createdAt: vals[4], lastLogin: vals[5], status: vals[6], _row: row };
}

function login_(b) {
  const uid = String(b.userId || '').trim();
  if (!uid || uid.length < 2 || uid.length > 60) return { ok: false, error: 'Email must be 2-60 characters' };
  if (!/^[\w.\-@]+$/.test(uid)) return { ok: false, error: 'Email: only letters, numbers, . - and @ allowed' };

  const lang = String(b.language || '').trim();
  const sh = sheet_('Users');
  let user = getUser_(uid);

  if (!user) {
    // Auto-register as annotator with selected language
    sh.appendRow([uid, uid, 'annotator', lang, new Date(), new Date(), 'active']);
    user = { userId: uid, name: uid, role: 'annotator', languages: lang, status: 'active' };
  } else {
    if (user.status === 'blocked') return { ok: false, error: 'Account blocked. Contact admin.' };
    sh.getRange(user._row, 6).setValue(new Date()); // update lastLogin
    // Update language if provided and user is annotator
    if (lang && user.role === 'annotator') {
      sh.getRange(user._row, 4).setValue(lang);
      user.languages = lang;
    }
  }

  return { ok: true, user: { userId: user.userId, name: user.name, role: user.role, languages: user.languages }, rules: rules_() };
}

function addUser_(b) {
  if (b.admin !== ADMIN_CODE) return { ok: false, error: 'Wrong admin code' };
  const uid = String(b.userId || '').trim();
  if (!uid) return { ok: false, error: 'userId is required' };
  const sh = sheet_('Users');
  if (getUser_(uid)) return { ok: false, error: 'User already exists' };
  sh.appendRow([uid, b.name || uid, b.role || 'annotator', b.languages || '', new Date(), '', 'active']);
  return { ok: true };
}

function deleteUser_(b) {
  if (b.admin !== ADMIN_CODE) return { ok: false, error: 'Wrong admin code' };
  const user = getUser_(b.userId);
  if (!user) return { ok: false, error: 'User not found' };
  sheet_('Users').getRange(user._row, 7).setValue('blocked');
  return { ok: true };
}

/* ====== Dashboard ====== */
function dashboard_(b, user) {
  const convs = allRows_(sheet_('Conversations'));
  const users = allRows_(sheet_('Users'));
  const langs = {};

  convs.forEach(c => {
    if (!langs[c.language]) langs[c.language] = { total: 0, uploaded: 0, inProgress: 0, submitted: 0, underReview: 0, approved: 0, rework: 0 };
    const l = langs[c.language]; l.total++;
    const s = String(c.status || '').toLowerCase();
    if (s === 'uploaded') l.uploaded++;
    else if (s === 'in progress') l.inProgress++;
    else if (s === 'submitted') l.submitted++;
    else if (s === 'under review') l.underReview++;
    else if (s === 'approved') l.approved++;
    else if (s === 'rework') l.rework++;
  });

  const result = { ok: true, stats: langs, totalConversations: convs.length, totalUsers: users.filter(u => u.status === 'active').length };

  if (user.role === 'admin') {
    result.users = users.map(u => ({ userId: u.userId, name: u.name, role: u.role, languages: u.languages, status: u.status }));
  }

  // Recent conversations — admin sees all, others see their language
  const userLang = b.language || user.languages || '';
  const filtered = userLang ? convs.filter(c => c.language === userLang) : convs;
  result.recentConversations = filtered.slice(-20).reverse().map(c => ({
    convId: c.convId, language: c.language, status: c.status, annotatorId: c.annotatorId, uploadDate: c.uploadDate
  }));

  return result;
}

/* ====== Conversations ====== */
function myConversations_(b, user) {
  const all = allRows_(sheet_('Conversations'));
  let list;

  if (user.role === 'admin') {
    list = all; // admin sees everything
  } else if (user.role === 'reviewer') {
    list = all.filter(c => c.reviewerId === user.userId || c.status === 'Submitted');
  } else {
    list = all.filter(c => c.annotatorId === user.userId);
  }

  // Apply filters
  if (b.language) list = list.filter(c => c.language === b.language);
  if (b.status) list = list.filter(c => c.status === b.status);

  return {
    ok: true,
    conversations: list.map(c => ({
      convId: c.convId, language: c.language, dialect: c.dialect, topic: c.topic,
      status: c.status, annotatorId: c.annotatorId, reviewerId: c.reviewerId,
      uploadDate: c.uploadDate, duration: c.duration, segCount: c.segCount,
      qcResult: c.qcResult, qcComments: c.qcComments
    }))
  };
}

function getConversation_(b, user) {
  const sh = sheet_('Conversations');
  const all = allRows_(sh);
  const c = all.find(x => x.convId === b.convId);
  if (!c) return { ok: false, error: 'Conversation not found' };

  // Get speakers
  const spAll = allRows_(sheet_('Speakers'));
  const speakers = spAll.filter(s => s.convId === b.convId);

  // Get audio download URLs
  const audioUrls = {};
  if (c.spk1FileId) audioUrls.spk1 = 'https://drive.google.com/uc?export=download&id=' + c.spk1FileId;
  if (c.spk2FileId) audioUrls.spk2 = 'https://drive.google.com/uc?export=download&id=' + c.spk2FileId;

  return {
    ok: true,
    conversation: {
      convId: c.convId, language: c.language, dialect: c.dialect, topic: c.topic,
      format: c.format, status: c.status, annotatorId: c.annotatorId, reviewerId: c.reviewerId,
      uploadDate: c.uploadDate, duration: c.duration, segCount: c.segCount,
      qcResult: c.qcResult, qcComments: c.qcComments
    },
    speakers: speakers,
    audioUrls: audioUrls,
    hasAnnotation: !!c.annotationFileId
  };
}

function getAnnotation_(b, user) {
  const all = allRows_(sheet_('Conversations'));
  const c = all.find(x => x.convId === b.convId);
  if (!c) return { ok: false, error: 'Conversation not found' };
  if (!c.annotationFileId) return { ok: true, annotation: null };

  try {
    const file = DriveApp.getFileById(c.annotationFileId);
    const json = JSON.parse(file.getBlob().getDataAsString());
    return { ok: true, annotation: json };
  } catch(e) {
    return { ok: false, error: 'Annotation file read fail: ' + e.message };
  }
}

/* ====== Upload ====== */
function startUpload_(b, user) {
  const folder = convFolder_(safe_(b.language), safe_(b.conv));
  const size = Number(b.size);
  if (!(size > 0 && size < 200 * 1024 * 1024)) return { ok: false, error: 'Invalid file size (max 200 MB)' };

  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Length': String(size) },
    payload: JSON.stringify({ name: safe_(b.name), mimeType: 'audio/wav', parents: [folder.getId()] })
  });

  if (res.getResponseCode() !== 200) return { ok: false, retry: true, error: 'Drive session failed' + res.getResponseCode() };
  const h = res.getHeaders();
  const id = Utilities.getUuid();
  cache_().put(id, JSON.stringify({ url: h.Location || h.location, size: size, name: b.name, folder: folder.getId() }), 21600);
  return { ok: true, id: id };
}

function chunk_(b) {
  const s = JSON.parse(cache_().get(b.id) || 'null');
  if (!s) return { ok: false, error: 'Upload session expire. Dobara upload karo.' };
  const bytes = Utilities.base64Decode(b.data);
  const from = Number(b.offset), to = from + bytes.length - 1;

  // WAV header check on first chunk of .wav files
  if (from === 0 && /\.wav$/i.test(s.name)) {
    const r = rules_();
    if (bytes.length >= 44) {
      const u = i => bytes[i] & 255;
      const n16 = i => u(i) | u(i + 1) << 8;
      const n32 = i => (n16(i) | n16(i + 2) << 16) >>> 0;
      // Find fmt chunk
      let fmtOff = -1;
      for (let i = 12; i < Math.min(bytes.length - 24, 4096); i++) {
        if (u(i) === 102 && u(i+1) === 109 && u(i+2) === 116 && u(i+3) === 32) { fmtOff = i; break; }
      }
      if (fmtOff >= 0) {
        const ch = n16(fmtOff + 10), rate = n32(fmtOff + 12), bits = n16(fmtOff + 22);
        if (ch !== r.channels) return { ok: false, error: 'Channels: ' + ch + ', need ' + r.channels };
        if (rate !== r.rate) return { ok: false, error: 'Sample rate: ' + rate + ' Hz, need ' + r.rate };
        if (bits !== r.bits) return { ok: false, error: 'Bit depth: ' + bits + ', need ' + r.bits };
      }
    }
  }

  const res = UrlFetchApp.fetch(s.url, {
    method: 'put', muteHttpExceptions: true, followRedirects: false,
    contentType: 'application/octet-stream',
    headers: { 'Content-Range': 'bytes ' + from + '-' + to + '/' + s.size },
    payload: bytes
  });

  const code = res.getResponseCode();
  if (code === 308) return { ok: true };
  if (code === 200 || code === 201) {
    const fileId = JSON.parse(res.getContentText()).id;
    // Make file accessible to anyone with link
    try { DriveApp.getFileById(fileId).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(e) {}
    return { ok: true, fileId: fileId, url: 'https://drive.google.com/file/d/' + fileId + '/view' };
  }
  return { ok: false, retry: true, error: 'Drive error ' + code };
}

/* ====== Save conversation ====== */
function saveConversation_(b, user) {
  return lock_(() => {
    const sh = sheet_('Conversations');
    const r = b.record;
    const c = r.conversation;
    const convId = c.id;

    // Save annotation JSON to Drive
    let annotationFileId = '';
    if (b.annotationJson) {
      const folder = convFolder_(safe_(c.language), safe_(convId));
      const fname = convId + '_annotation.json';
      // Check if file exists
      const existing = folder.getFilesByName(fname);
      if (existing.hasNext()) {
        const f = existing.next();
        f.setContent(b.annotationJson);
        annotationFileId = f.getId();
      } else {
        const f = folder.createFile(fname, b.annotationJson, 'application/json');
        f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        annotationFileId = f.getId();
      }
    }

    // Save transcript CSV
    let transcriptFileId = '';
    if (b.transcriptCsv) {
      const folder = convFolder_(safe_(c.language), safe_(convId));
      const fname = convId + '_transcript.csv';
      const existing = folder.getFilesByName(fname);
      if (existing.hasNext()) {
        const f = existing.next();
        f.setContent(b.transcriptCsv);
        transcriptFileId = f.getId();
      } else {
        const f = folder.createFile(fname, b.transcriptCsv, 'text/csv');
        f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        transcriptFileId = f.getId();
      }
    }

    // Check if conversation exists in sheet
    const row = findRow_(sh, 1, convId);
    if (row) {
      // Update existing
      const updates = [];
      if (b.status) updates.push([9 + 11, b.status]); // won't work, use range
      sh.getRange(row, 6).setValue(b.status || 'In Progress');
      if (annotationFileId) sh.getRange(row, 14).setValue(annotationFileId);
      if (transcriptFileId) sh.getRange(row, 15).setValue(transcriptFileId);
      sh.getRange(row, 16).setValue(r.durationSec || '');
      sh.getRange(row, 17).setValue(r.segments ? r.segments.length : '');
      sh.getRange(row, 20).setValue(new Date());
    } else {
      // Insert new
      sh.appendRow([
        cell_(convId), cell_(c.language), cell_(c.dialect || ''), cell_(c.topic || ''),
        cell_(c.format || ''), cell_(b.status || 'Uploaded'), cell_(user.userId), '',
        new Date(),
        cell_(b.spk1FileId || ''), cell_(b.spk2FileId || ''),
        cell_(b.segZipFileId || ''), annotationFileId, transcriptFileId,
        r.durationSec || '', r.segments ? r.segments.length : '',
        '', '', '', new Date()
      ]);
    }

    // Save speakers
    if (r.speakers && r.speakers.length) {
      const spSh = sheet_('Speakers');
      // Remove old entries for this conv
      const spAll = allRows_(spSh);
      for (let i = spAll.length - 1; i >= 0; i--) {
        if (spAll[i].convId === convId) spSh.deleteRow(i + 2);
      }
      r.speakers.forEach((s, k) => {
        spSh.appendRow([cell_(convId), k + 1, cell_(s.userId || ''), cell_(s.age || ''),
          cell_(s.gender || ''), cell_(s.native || ''), cell_(s.state || ''), cell_(s.country || '')]);
      });
    }

    return { ok: true, annotationFileId: annotationFileId };
  });
}

/* ====== Review workflow ====== */
function submitReview_(b, user) {
  return lock_(() => {
    const sh = sheet_('Conversations');
    const row = findRow_(sh, 1, b.convId);
    if (!row) return { ok: false, error: 'Conversation not found' };
    sh.getRange(row, 6).setValue('Submitted');
    return { ok: true };
  });
}

function reviewAction_(b, user) {
  if (user.role !== 'admin' && user.role !== 'reviewer') return { ok: false, error: 'No review access' };
  return lock_(() => {
    const sh = sheet_('Conversations');
    const row = findRow_(sh, 1, b.convId);
    if (!row) return { ok: false, error: 'Conversation not found' };

    if (b.reviewAction === 'approve') {
      sh.getRange(row, 6).setValue('Approved');
      sh.getRange(row, 17).setValue('Pass');
    } else if (b.reviewAction === 'rework') {
      sh.getRange(row, 6).setValue('Rework');
      sh.getRange(row, 17).setValue('Fail');
    }
    sh.getRange(row, 8).setValue(user.userId);
    sh.getRange(row, 18).setValue(cell_(b.comments || ''));
    sh.getRange(row, 19).setValue(new Date());
    return { ok: true };
  });
}

function assignReviewer_(b) {
  if (b.admin !== ADMIN_CODE) return { ok: false, error: 'Wrong admin code' };
  return lock_(() => {
    const sh = sheet_('Conversations');
    const row = findRow_(sh, 1, b.convId);
    if (!row) return { ok: false, error: 'Conversation not found' };
    sh.getRange(row, 8).setValue(cell_(b.reviewerId));
    return { ok: true };
  });
}

/* ====== Delete Conversation ====== */
function deleteConversation_(b, user) {
  // Only admin or the annotator who uploaded can delete
  return lock_(() => {
    const sh = sheet_('Conversations');
    const row = findRow_(sh, 1, b.convId);
    if (!row) return { ok: false, error: 'Conversation not found' };
    const vals = sh.getRange(row, 1, 1, 7).getValues()[0];
    const annotatorId = vals[6]; // column G = annotatorId
    if (user.role !== 'admin' && user.userId !== annotatorId) return { ok: false, error: 'Only admin or uploader can delete' };

    // Delete Drive files
    const fileIds = sh.getRange(row, 10, 1, 5).getValues()[0]; // spk1, spk2, segZip, annotation, transcript
    fileIds.forEach(id => { if (id) try { DriveApp.getFileById(String(id)).setTrashed(true); } catch(e) {} });

    // Delete conversation row
    sh.deleteRow(row);

    // Delete speaker rows
    const spSh = sheet_('Speakers');
    const spAll = allRows_(spSh);
    for (let i = spAll.length - 1; i >= 0; i--) {
      if (spAll[i].convId === b.convId) spSh.deleteRow(i + 2);
    }

    return { ok: true };
  });
}

/* ====== Export Data ====== */
function exportData_(b) {
  if (b.admin !== ADMIN_CODE) return { ok: false, error: 'Wrong admin code' };
  const convs = allRows_(sheet_('Conversations'));
  const spks = allRows_(sheet_('Speakers'));
  const lang = b.language || '';

  // Filter: approved only (or all if requested), and by language
  let filtered = convs;
  if (lang) filtered = filtered.filter(c => c.language === lang);
  if (b.statusFilter) filtered = filtered.filter(c => c.status === b.statusFilter);
  else filtered = filtered.filter(c => c.status === 'Approved');

  const rows = [];
  filtered.forEach(c => {
    const cSpks = spks.filter(s => s.convId === c.convId);
    // Read annotation JSON if available
    let segments = [];
    if (c.annotationFileId) {
      try {
        const file = DriveApp.getFileById(c.annotationFileId);
        const ann = JSON.parse(file.getBlob().getDataAsString());
        segments = ann.segments || [];
      } catch(e) {}
    }

    if (segments.length) {
      segments.forEach(seg => {
        (seg.speakers || []).forEach(sp => {
          const spkMeta = cSpks.find(s => +s.channel === sp.speaker) || {};
          rows.push({
            convId: c.convId, language: c.language, dialect: c.dialect || '',
            topic: c.topic || '', status: c.status, annotatorId: c.annotatorId || '',
            reviewerId: c.reviewerId || '', uploadDate: c.uploadDate ? new Date(c.uploadDate).toISOString() : '',
            duration: c.duration || '', segCount: c.segCount || '',
            segment: seg.segment, segStart: seg.start, segEnd: seg.end,
            speaker: sp.speaker, emotion: sp.emotion || '',
            transcript: sp.text || '', normalised: sp.normalised || '',
            spkUserId: spkMeta.userId || '', spkAge: spkMeta.age || '',
            spkGender: spkMeta.gender || '', spkNativeLang: spkMeta.nativeLang || '',
            spkState: spkMeta.state || '', spkCountry: spkMeta.country || '',
            audioSpk1: c.spk1FileId ? 'https://drive.google.com/file/d/' + c.spk1FileId + '/view' : '',
            audioSpk2: c.spk2FileId ? 'https://drive.google.com/file/d/' + c.spk2FileId + '/view' : '',
            annotationFile: c.annotationFileId ? 'https://drive.google.com/file/d/' + c.annotationFileId + '/view' : '',
            transcriptFile: c.transcriptFileId ? 'https://drive.google.com/file/d/' + c.transcriptFileId + '/view' : ''
          });
        });
      });
    } else {
      // No segments — still export conversation-level row
      rows.push({
        convId: c.convId, language: c.language, dialect: c.dialect || '',
        topic: c.topic || '', status: c.status, annotatorId: c.annotatorId || '',
        reviewerId: c.reviewerId || '', uploadDate: c.uploadDate ? new Date(c.uploadDate).toISOString() : '',
        duration: c.duration || '', segCount: c.segCount || '',
        segment: '', segStart: '', segEnd: '', speaker: '', emotion: '',
        transcript: '', normalised: '',
        spkUserId: '', spkAge: '', spkGender: '', spkNativeLang: '',
        spkState: '', spkCountry: '',
        audioSpk1: c.spk1FileId ? 'https://drive.google.com/file/d/' + c.spk1FileId + '/view' : '',
        audioSpk2: c.spk2FileId ? 'https://drive.google.com/file/d/' + c.spk2FileId + '/view' : '',
        annotationFile: c.annotationFileId ? 'https://drive.google.com/file/d/' + c.annotationFileId + '/view' : '',
        transcriptFile: c.transcriptFileId ? 'https://drive.google.com/file/d/' + c.transcriptFileId + '/view' : ''
      });
    }
  });

  return { ok: true, rows: rows, totalConversations: filtered.length, totalRows: rows.length };
}

function getDriveFolders_(b) {
  if (b.admin !== ADMIN_CODE) return { ok: false, error: 'Wrong admin code' };
  const root = rootFolder_();
  const folders = [];
  const it = root.getFolders();
  while (it.hasNext()) {
    const f = it.next();
    // Count files in language folder
    let fileCount = 0;
    const subIt = f.getFolders();
    while (subIt.hasNext()) { subIt.next(); fileCount++; }
    folders.push({
      name: f.getName(),
      url: f.getUrl(),
      id: f.getId(),
      conversations: fileCount
    });
  }
  return { ok: true, rootUrl: root.getUrl(), rootId: root.getId(), folders: folders };
}

function setRules_(b) {
  if (b.admin !== ADMIN_CODE) return { ok: false, error: 'Wrong admin code' };
  const r = {};
  for (const k in DEFAULT_RULES) {
    const v = Number(b.rules[k]);
    if (!(v > 0)) return { ok: false, error: 'Galat value: ' + k };
    r[k] = v;
  }
  prop_().setProperty('rules', JSON.stringify(r));
  return { ok: true, rules: r };
}
