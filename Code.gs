/**
 * Code.gs — نظام إدارة حضور المجالس القرآنية (الإصدار 2.2 — نظام الحسابات والأدوار)
 * =========================================================================
 * التثبيت:
 * 1. الصق هذا الكود كاملاً في محرر Apps Script التابع لجدول Google Sheets.
 * 2. اختر الدالة setup() أو migrate() واضغط زر تشغيل (Run).
 * 3. ستقوم الدالة بإنشاء حساب المشرف العام الأولي:
 *    - اسم المستخدم: HIMA
 *    - كلمة المرور المؤقتة: 0000 (يجب تغييرها إجبارياً عند أول تسجيل دخول).
 * 4. Deploy → New deployment → Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. انسخ الرابط وضعه في ملف js/config.js في التطبيق (متغير SCRIPT_URL).
 * =========================================================================
 */

// ==================== دوال تطبيع الوقت والتاريخ ====================

function normalizeSheetTime(val) {
  if (!val && val !== 0) return '';
  if (typeof val === 'string') {
    var m = val.match(/(\d{1,2}):(\d{2})/);
    if (m) return ('0'+m[1]).slice(-2) + ':' + m[2];
    return '';
  }
  if (val instanceof Date) {
    var h = val.getHours(), mn = val.getMinutes();
    return ('0'+h).slice(-2) + ':' + ('0'+mn).slice(-2);
  }
  if (typeof val === 'number') {
    var totalMin = Math.round(val * 24 * 60);
    var h = Math.floor(totalMin / 60) % 24;
    var mn = totalMin % 60;
    return ('0'+h).slice(-2) + ':' + ('0'+mn).slice(-2);
  }
  return '';
}

function normalizeSheetDate(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    var m = val.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[0];
    return val;
  }
  if (val instanceof Date) {
    var y = val.getFullYear(), mo = val.getMonth()+1, d = val.getDate();
    return y + '-' + ('0'+mo).slice(-2) + '-' + ('0'+d).slice(-2);
  }
  return '';
}

function repairTimeAndDateColumns() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd');
  var totalRepaired = 0;
  var report = {};

  // تعريف الأعمدة لكل ورقة (اسم العمود → نوع: 'time' أو 'date')
  var sheetConfigs = [
    {
      name: SHEET_NAMES.SESSIONS,
      columns: { startTime: 'time', date: 'date', createdAt: 'date', updatedAt: 'date' }
    },
    {
      name: SHEET_NAMES.ATTENDANCE,
      columns: { arrivalTime: 'time', date: 'date', updatedAt: 'date' }
    },
    {
      name: SHEET_NAMES.SCHEDULE,
      columns: { startTime: 'time', fromDate: 'date', toDate: 'date', createdAt: 'date' }
    }
  ];

  sheetConfigs.forEach(function(config) {
    var sheet = ss.getSheetByName(config.name);
    if (!sheet) return;

    // إنشاء نسخة احتياطية
    var backupName = config.name + '_backup_' + today;
    if (!ss.getSheetByName(backupName)) {
      sheet.copyTo(ss).setName(backupName);
    }

    var data = sheet.getDataRange().getValues();
    if (data.length < 2) return;

    var headers = data[0];
    var repaired = 0;

    // ابحث عن أعمدة الوقت والتاريخ
    headers.forEach(function(header, colIdx) {
      var colType = config.columns[header];
      if (!colType) return;

      for (var rowIdx = 1; rowIdx < data.length; rowIdx++) {
        var val = data[rowIdx][colIdx];
        if (!val && val !== 0) continue;

        var normalized = colType === 'time' ? normalizeSheetTime(val) : normalizeSheetDate(val);
        if (normalized !== '' && normalized !== String(val)) {
          var cell = sheet.getRange(rowIdx + 1, colIdx + 1);
          cell.setValue(normalized);
          cell.setNumberFormat('@');
          repaired++;
        } else if (normalized !== '') {
          // Ensure text format even if value looks OK
          sheet.getRange(rowIdx + 1, colIdx + 1).setNumberFormat('@');
        }
      }
    });

    totalRepaired += repaired;
    report[config.name] = { repaired: repaired };
    Logger.log('تم إصلاح ' + repaired + ' خلية في ورقة: ' + config.name);
  });

  Logger.log('إجمالي الخلايا المصلحة: ' + totalRepaired);
  return { repaired: totalRepaired, sheets: report };
}

// ==================== الثوابت وأسماء الأوراق ====================

const SHEET_NAMES = {
  MAJALIS: 'المجالس',
  MEMBERS: 'الأعضاء',
  SESSIONS: 'الجلسات',
  ATTENDANCE: 'الحضور',
  SCHEDULE: 'الجدول الأسبوعي',
  USERS: 'المستخدمون',
  LOGIN_SESSIONS: 'جلسات_الدخول',
  LOGIN_LOG: 'سجل_الدخول',
  AUDIT_LOG: 'سجل التدقيق',
  SETTINGS: 'الإعدادات',
  STATS_GLOBAL: 'الإحصائيات العامة'
};

const STATUS_COLORS = {
  'حاضر':  { bg: '#d9ead3', fg: '#16a34a' },
  'متأخر': { bg: '#fff2cc', fg: '#d97706' },
  'غائب':  { bg: '#f4cccc', fg: '#dc2626' },
  'عطلة':  { bg: '#efefef', fg: '#666666' }
};

const HEADER_BG = '#0F4C3A';
const HEADER_FG = '#FFFFFF';
const GOLD = '#C9A24B';

// ==================== نقطة الدخول الرئيسية ====================

function doPost(e) {
  const output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return output.setContent(JSON.stringify({ error: 'لا توجد بيانات مرسلة', code: 400 }));
    }

    const body = JSON.parse(e.postData.contents);
    const action = body.action;
    const payload = body.payload || {};

    // 1. إجراءات عامة بدون رمز جلسة
    if (action === 'listPublic') {
      const lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        return output.setContent(JSON.stringify(listPublicMajalis()));
      } finally { lock.releaseLock(); }
    }

    if (action === 'view') {
      const lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        return output.setContent(JSON.stringify(handleView(body.token || payload.token)));
      } finally { lock.releaseLock(); }
    }

    if (action === 'ping') {
      return output.setContent(JSON.stringify({ status: 'ok', message: 'خادم مجالس القرآن جاهز ومستقر ✔', time: new Date().toISOString() }));
    }

    // 2. تسجيل الدخول العام
    if (action === 'login') {
      const lock = LockService.getScriptLock();
      lock.waitLock(15000);
      try {
        const loginRes = handleLogin(payload.username, payload.password, payload.rememberMe);
        return output.setContent(JSON.stringify(loginRes));
      } finally { lock.releaseLock(); }
    }

    // 3. فحص رمز الجلسة لجميع العمليات الإدارية الأخرى
    const sessionToken = body.token || payload.token;
    if (!sessionToken) {
      return output.setContent(JSON.stringify({ error: 'رمز الجلسة مطلوب للوصول إلى هذا المورد', code: 401 }));
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      // التحقق من صحة وصلاحية الجلسة
      const currentUser = authenticateSession(sessionToken);
      if (!currentUser) {
        return output.setContent(JSON.stringify({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً', code: 401 }));
      }

      const result = handleAuthenticatedAction(action, payload, currentUser, sessionToken);
      return output.setContent(JSON.stringify(result));
    } finally {
      lock.releaseLock();
    }

  } catch (err) {
    Logger.log('خطأ في doPost: ' + err.message + '\n' + err.stack);
    const statusCode = err.code || (err.message && err.message.includes('403') ? 403 : 500);
    return output.setContent(JSON.stringify({ error: err.message, code: statusCode }));
  }
}

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({
    status: 'ok',
    system: 'نظام إدارة حضور مجالس القرآن الكريم (v2.2)',
    auth: 'نظام المصادقة والأدوار المتقدم مفعل ✔',
    time: new Date().toISOString()
  })).setMimeType(ContentService.MimeType.JSON);
}

// ==================== مصادقة الجلسات والأدوار ====================

function handleAuthenticatedAction(action, payload, user, token) {
  switch (action) {
    // معلومات المستخدم الحالي والجلسة
    case 'whoami':
      return { status: 'ok', user: sanitizeUser(user) };

    case 'logout':
      return revokeSession(token);

    case 'changeMyPassword':
      return changeUserPassword(user.id, payload.oldPassword, payload.newPassword);

    // سحب البيانات (مصفى حسب الصلاحيات والمجالس)
    case 'pull':
      return pullDataForUser(user, payload.majlisId);

    // العمليات على المجالس
    case 'upsertMajlis':
      requireSuperAdmin(user);
      return upsertMajlisRecord(payload.majlis, user);

    // === إدارة المجالس وسلة المحذوفات (المشرف العام) ===
    case 'listAllMajlis':
      requireSuperAdmin(user);
      return { majalis: listAllMajalisWithStats() };

    case 'archiveMajlis':
      requireSuperAdmin(user);
      return archiveMajlisRecord(payload.majlisId || payload.majlisIds, user);

    case 'deleteMajlis':
      requireSuperAdmin(user);
      verifySuperAdminPassword(user, payload.password);
      return deleteMajlisRecord(payload.majlisId || payload.majlisIds, user, payload.confirmText);

    case 'restoreMajlis':
      requireSuperAdmin(user);
      return restoreMajlisRecord(payload.majlisId || payload.majlisIds, user);

    case 'purgeMajlis':
      requireSuperAdmin(user);
      verifySuperAdminPassword(user, payload.password);
      return purgeMajlisPermanently(payload.majlisId || payload.majlisIds, user, payload.confirmName);

    case 'exportMajlis':
      checkMajlisPermission(user, payload.majlisId, 'export');
      return exportMajlisData(payload.majlisId);

    case 'setMajlisAdmins':
      requireSuperAdmin(user);
      return setMajlisAdminsRecord(payload.majlisId, payload.admins, user);

    case 'listAuditLog':
      requireSuperAdmin(user);
      return { logs: getRecentAuditLogs(payload.limit || 50) };

    case 'savePublishedUrl':
      requireSuperAdmin(user);
      return savePublishedUrlRecord(payload.url, user);

    case 'setVisibility':
      requireSuperAdmin(user);
      return setMajlisVisibilityRecord(payload.majlisId, payload.visibility);

    case 'setSharing':
      checkMajlisPermission(user, payload.majlisId, 'share');
      return setSharingRecord(payload.majlisId, payload);

    case 'rotateToken':
      checkMajlisPermission(user, payload.majlisId, 'share');
      return rotateTokenRecord(payload.majlisId, payload.tokenType, payload.memberId);

    // العمليات على الجلسات والتقويم
    case 'upsertSession':
      checkMajlisPermission(user, payload.session?.majlisId, 'takeAttendance');
      return upsertSessionRecord(payload.session, user);

    case 'cancelSession':
      checkMajlisPermission(user, payload.majlisId, 'takeAttendance');
      return cancelSessionRecord(payload.sessionId, payload.reason, user);

    case 'closeSession':
      checkMajlisPermission(user, payload.majlisId, 'takeAttendance');
      return closeSessionRecord(payload.sessionId, user);

    case 'reopenSession':
      checkMajlisPermission(user, payload.majlisId, 'takeAttendance');
      return reopenSessionRecord(payload.sessionId, user);

    case 'deleteSession':
      requireSuperAdmin(user);
      return deleteSessionRecord(payload.sessionId);

    // العمليات على الحضور
    case 'upsertAttendance':
      return upsertAttendanceBatch(payload.records, user);

    // العمليات على الأعضاء
    case 'upsertMembers':
      return upsertMembersBatch(payload.members, user);

    case 'archiveMember':
      return archiveMemberRecord(payload.memberId, payload.majlisId, user);

    case 'deleteMember':
      return deleteMemberRecord(payload.memberId, payload.majlisId, user);

    // الجدول الأسبوعي
    case 'upsertSchedule':
      checkMajlisPermission(user, payload.schedule?.majlisId, 'manageSchedule');
      return upsertScheduleRecord(payload.schedule, user);

    // === إدارة المشرفين (للمشرف العام فقط) ===
    case 'listAdmins':
      requireSuperAdmin(user);
      return { admins: listAllAdmins() };

    case 'upsertAdmin':
      requireSuperAdmin(user);
      return upsertAdminAccount(payload.admin);

    case 'resetAdminPassword':
      requireSuperAdmin(user);
      return resetAdminPasswordBySuper(payload.adminId, payload.newPassword, payload.mustChange);

    case 'setAdminActive':
      requireSuperAdmin(user);
      return setAdminStatus(payload.adminId, payload.active);

    case 'deleteAdmin':
      requireSuperAdmin(user);
      verifySuperAdminPassword(user, payload.password);
      return deleteAdminAccount(payload.adminId, payload.password, user);

    case 'listLoginLog':
      requireSuperAdmin(user);
      return { logs: getRecentLoginLogs(payload.limit || 50) };

    case 'setSheetSettings':
      requireSuperAdmin(user);
      return { updated: true };

    default:
      throw new Error(`الإجراء غير معروف: ${action}`);
  }
}

// ==================== حماية مكافحة القوة الغاشمة (Brute Force) ====================

function checkBruteForce(username) {
  const cache = CacheService.getScriptCache();
  const key = 'bf_' + (username || '').toLowerCase().trim();
  const attempts = parseInt(cache.get(key) || '0', 10);
  if (attempts >= 5) {
    throw new Error('تم حظر تسجيل الدخول مؤقتاً لمدة 15 دقيقة بسبب تكرار المحاولات الخاطئة (5 محاولات). يرجى الانتظار والمحاولة لاحقاً.');
  }
  return attempts;
}

function recordFailedLogin(username) {
  const cache = CacheService.getScriptCache();
  const key = 'bf_' + (username || '').toLowerCase().trim();
  const attempts = parseInt(cache.get(key) || '0', 10) + 1;
  cache.put(key, String(attempts), 900); // 15 دقيقة
  Utilities.sleep(600); // تأخير زمني لمنع الهجمات
}

function clearBruteForce(username) {
  const cache = CacheService.getScriptCache();
  cache.remove('bf_' + (username || '').toLowerCase().trim());
}

// ==================== التجزئة والتمليح الآمن لكلمات المرور ====================

function hashPassword(password, salt) {
  if (!password || !salt) return '';
  let digest = salt + ':' + password;
  // 500 دورة من تجزئة SHA-256 لمنع جداول قوس قزح
  for (let i = 0; i < 500; i++) {
    const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest, Utilities.Charset.UTF_8);
    digest = raw.map(b => (b < 0 ? b + 256 : b).toString(16).padStart(2, '0')).join('');
  }
  return digest;
}

function generateRandomSalt(len = 16) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, Utilities.getUuid() + Math.random()))
    .replace(/[^a-zA-Z0-9]/g, '').substring(0, len);
}

function generateSecureToken(len = 36) {
  return (Utilities.getUuid() + '-' + generateRandomSalt(16)).replace(/[^a-zA-Z0-9-]/g, '').substring(0, len);
}

// ==================== معالجة تسجيل الدخول (handleLogin) ====================

function handleLogin(username, password, rememberMe) {
  if (!username || !password) {
    throw new Error('الرجاء إدخال اسم المستخدم وكلمة المرور');
  }

  const cleanUser = String(username).trim().toLowerCase();
  checkBruteForce(cleanUser);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const users = readUsersSheet(ss);
  const foundUser = users.find(u => u.username.toLowerCase() === cleanUser);

  if (!foundUser) {
    recordFailedLogin(cleanUser);
    logLoginAttempt(cleanUser, '', 'فشل: اسم المستخدم غير مسجل');
    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
  }

  if (foundUser.active === 'معطّل' || foundUser.active === false) {
    recordFailedLogin(cleanUser);
    logLoginAttempt(cleanUser, foundUser.name, 'فشل: الحساب معطّل');
    throw new Error('تم تعطيل هذا الحساب، يرجى التواصل مع المشرف العام');
  }

  // مطابقة كلمة المرور بالتمليح والتجزئة
  const computedHash = hashPassword(String(password), foundUser.salt);
  if (computedHash !== foundUser.passwordHash) {
    recordFailedLogin(cleanUser);
    logLoginAttempt(cleanUser, foundUser.name, 'فشل: كلمة مرور خاطئة');
    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
  }

  // نجاح تسجيل الدخول
  clearBruteForce(cleanUser);
  logLoginAttempt(cleanUser, foundUser.name, 'نجاح');

  // تحديث وقت آخر دخول
  updateUserField(ss, foundUser.id, 11, new Date().toISOString());

  // إنشاء جلسة دخول جديدة
  const token = generateSecureToken();
  const validityHours = rememberMe ? 24 * 30 : 12; // 30 يوماً أو 12 ساعة
  const expiresAt = new Date(Date.now() + validityHours * 3600 * 1000).toISOString();

  saveSessionToken(ss, {
    token: token,
    userId: foundUser.id,
    username: foundUser.username,
    role: foundUser.role,
    expiresAt: expiresAt,
    createdAt: new Date().toISOString()
  });

  return {
    status: 'ok',
    token: token,
    user: sanitizeUser(foundUser)
  };
}

function authenticateSession(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache();
  const cached = cache.get('sess_' + token);
  let sessionData = null;

  if (cached) {
    try { sessionData = JSON.parse(cached); } catch(e) {}
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  if (!sessionData) {
    const sessions = readSheetV2(ss, SHEET_NAMES.LOGIN_SESSIONS, ['token', 'userId', 'username', 'role', 'expiresAt', 'createdAt']);
    const sess = sessions.find(s => s.token === token);
    if (!sess) return null;

    if (new Date(sess.expiresAt).getTime() < Date.now()) {
      deleteSessionToken(ss, token);
      return null;
    }
    sessionData = sess;
    cache.put('sess_' + token, JSON.stringify(sess), 1800); // 30 دقيقة كاش
  }

  // التحقق من حالة المستخدم
  const users = readUsersSheet(ss);
  const user = users.find(u => u.id === sessionData.userId);
  if (!user || user.active === 'معطّل' || user.active === false) {
    deleteSessionToken(ss, token);
    return null;
  }

  return user;
}

function saveSessionToken(ss, session) {
  const sheet = createOrGetSheetV2(ss, SHEET_NAMES.LOGIN_SESSIONS);
  sheet.appendRow([session.token, session.userId, session.username, session.role, session.expiresAt, session.createdAt]);
  CacheService.getScriptCache().put('sess_' + session.token, JSON.stringify(session), 1800);
}

function deleteSessionToken(ss, token) {
  CacheService.getScriptCache().remove('sess_' + token);
  const sheet = ss.getSheetByName(SHEET_NAMES.LOGIN_SESSIONS);
  if (!sheet) return;
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === token) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
}

function revokeAllUserSessions(ss, userId) {
  const sheet = ss.getSheetByName(SHEET_NAMES.LOGIN_SESSIONS);
  if (!sheet) return;
  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    if (data[i][1] === userId) {
      CacheService.getScriptCache().remove('sess_' + data[i][0]);
      sheet.deleteRow(i + 1);
    }
  }
}

function revokeSession(token) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  deleteSessionToken(ss, token);
  return { status: 'ok', loggedOut: true };
}

// ==================== تغيير كلمة المرور للمستخدم الحالي ====================

function changeUserPassword(userId, oldPassword, newPassword) {
  if (!newPassword || String(newPassword).length < 4) {
    throw new Error('كلمة المرور الجديدة يجب أن تتكون من 4 أحرف أو أرقام على الأقل');
  }
  if (String(newPassword) === '0000') {
    throw new Error('لا يمكن اختيار كلمة المرور الافتراضية 0000. اختر كلمة مرور أخرى آمنة.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const users = readUsersSheet(ss);
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('المستخدم غير موجود');

  // فحص كلمة المرور القديمة: مطلوب فقط إذا لم يكن المستخدم ملزماً بتعيين كلمة مرور عند أول دخول
  const isMandatoryChange = (user.mustChangePassword === true || user.mustChangePassword === 'true');
  if (!isMandatoryChange) {
    const oldHash = hashPassword(String(oldPassword), user.salt);
    if (oldHash !== user.passwordHash) {
      throw new Error('كلمة المرور الحالية غير صحيحة');
    }
    if (oldPassword === newPassword) {
      throw new Error('كلمة المرور الجديدة مطابقة لكلمة المرور الحالية');
    }
  }

  const newSalt = generateRandomSalt(16);
  const newHash = hashPassword(String(newPassword), newSalt);

  // تحديث في الورقة
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === userId) {
      sheet.getRange(i + 1, 8).setValue(newSalt);
      sheet.getRange(i + 1, 9).setValue(newHash);
      sheet.getRange(i + 1, 10).setValue('لا'); // mustChangePassword = false
      return { status: 'ok', message: 'تم تغيير كلمة المرور بنجاح ✔' };
    }
  }
  throw new Error('فشل تحديث كلمة المرور');
}

// ==================== التحقق من كلمة مرور المشرف العام (للحذف المحمي) ====================
//
// تُعدّ هذه الدالة ضرورة أمنية لا تزيينًا: كلّ إجراء مدمِّر
// (deleteMajlis، purgeMajlis، deleteAdmin) يستدعيها قبل تنفيذ أي تعديل.
// تعمل مع CacheService لعدّ الأخطاء من جانب الخادم (لا من جانب العميل).
// الفصل الكامل عن عدّاد القوة الغاشمة لتسجيل الدخول مضمون باستخدام
// مفتاح تخزين مختلف: 'del_lock_<userId>' بدلاً من 'bf_<username>'.
//
function verifySuperAdminPassword(user, password) {
  if (!password) {
    const err = new Error('كلمة مرور المشرف العام مطلوبة لتنفيذ هذا الإجراء');
    err.code = 403;
    throw err;
  }

  // ─── عدّاد الأخطاء المنفصل (جانب الخادم) ─────────────────────────────
  const cache = CacheService.getScriptCache();
  const lockKey = 'del_lock_' + (user.id || user.username || '').replace(/[^a-zA-Z0-9_]/g, '_');
  const attempts = parseInt(cache.get(lockKey) || '0', 10);

  if (attempts >= 3) {
    const err = new Error('تم قفل محاولات تأكيد الحذف لمدة 15 دقيقة بسبب 3 محاولات بكلمة مرور خاطئة. لا يزال بإمكانك تسجيل الدخول والعمل بشكل اعتيادي.');
    err.code = 429;
    throw err;
  }

  // ─── مطابقة كلمة المرور بالتجزئة والتمليح ───────────────────────────
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const users = readUsersSheet(ss);
  const rawUser = users.find(u => u.id === user.id);
  if (!rawUser) {
    const err = new Error('المستخدم غير موجود في السجل');
    err.code = 403;
    throw err;
  }

  const computed = hashPassword(String(password), rawUser.salt);
  if (computed !== rawUser.passwordHash) {
    // تسجيل الفشل في العدّاد (600 ثانية = 15 دق)
    cache.put(lockKey, String(attempts + 1), 900);
    logAuditAction(user, 'فشل تأكيد الحذف', '', {
      attempts: attempts + 1,
      remaining: Math.max(0, 2 - attempts)
    }, 'فشل');
    if (attempts + 1 >= 3) {
      const err = new Error('كلمة المرور غير صحيحة. تم قفل محاولات تأكيد الحذف لمدة 15 دقيقة.');
      err.code = 429;
      throw err;
    }
    const err = new Error(`كلمة المرور غير صحيحة (المتبقي: ${2 - attempts} محاولة قبل القفل المؤقت)`);
    err.code = 403;
    throw err;
  }

  // نجاح: إعادة تعيين العدّاد
  cache.remove(lockKey);
}

// ==================== التحقق من الصلاحيات والأدوار ====================

function requireSuperAdmin(user) {
  if (!user || user.role !== 'super_admin') {
    const err = new Error('عذراً، هذا الإجراء مخصص للمشرف العام فقط (403)');
    err.code = 403;
    throw err;
  }
}

function checkMajlisPermission(user, majlisId, permissionKey) {
  if (!user) {
    const err = new Error('غير مصرح (401)');
    err.code = 401;
    throw err;
  }

  if (user.role === 'super_admin') return true;

  // فحص ما إذا كان المجلس مسنداً لهذا المشرف
  const assigned = Array.isArray(user.assignedMajalis) ? user.assignedMajalis : [];
  if (majlisId && !assigned.includes('*') && !assigned.includes(majlisId)) {
    const err = new Error('هذا المجلس غير مصرح لك بإدارته (403)');
    err.code = 403;
    throw err;
  }

  // فحص الصلاحية الجزئية المحددة
  if (permissionKey && user.permissions) {
    if (user.permissions[permissionKey] === false) {
      const err = new Error(`ليس لديك صلاحية تنفيذ هذا الإجراء (${permissionKey}) (403)`);
      err.code = 403;
      throw err;
    }
  }

  return true;
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.role,
    assignedMajalis: Array.isArray(user.assignedMajalis) ? user.assignedMajalis : [],
    permissions: user.permissions || {},
    mustChangePassword: user.mustChangePassword === true || user.mustChangePassword === 'نعم' || user.mustChangePassword === 'true'
  };
}

// ==================== إدارة المشرفين (المشرف العام) ====================

function listAllAdmins() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const users = readUsersSheet(ss);
  return users.map(u => ({
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    assignedMajalis: u.assignedMajalis,
    permissions: u.permissions,
    active: u.active !== 'معطّل' && u.active !== false,
    mustChangePassword: u.mustChangePassword === true || u.mustChangePassword === 'نعم',
    lastLogin: u.lastLogin || '',
    createdAt: u.createdAt || ''
  }));
}

function upsertAdminAccount(admin) {
  if (!admin || !admin.name || !admin.username) {
    throw new Error('الاسم واسم المستخدم مطلوبان');
  }

  const cleanUser = String(admin.username).trim().toLowerCase();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const users = readUsersSheet(ss);

  // التأكد من تفرد اسم المستخدم
  const existingWithSameUser = users.find(u => u.username.toLowerCase() === cleanUser && u.id !== admin.id);
  if (existingWithSameUser) {
    throw new Error(`اسم المستخدم "${cleanUser}" مسجل بالفعل لمشرف آخر`);
  }

  const sheet = createOrGetSheetV2(ss, SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();

  let targetId = admin.id;
  let rowIdx = -1;

  if (targetId) {
    rowIdx = data.findIndex((r, i) => i > 0 && r[0] === targetId);
  }

  if (rowIdx === -1) {
    // إنشاء مشرف جديد
    targetId = 'admin_' + Utilities.getUuid().substring(0, 8);
    const salt = generateRandomSalt(16);
    const initialPassword = admin.password ? String(admin.password).trim() : '123456';
    const passHash = hashPassword(initialPassword, salt);

    const newRow = [
      targetId,
      admin.name.trim(),
      cleanUser,
      admin.role || 'admin',
      JSON.stringify(admin.assignedMajalis || []),
      JSON.stringify(admin.permissions || { takeAttendance: true, editPastSessions: true, manageMembers: true, manageSchedule: true, share: true }),
      admin.active !== false ? 'نشط' : 'معطّل',
      salt,
      passHash,
      admin.mustChangePassword !== false ? 'نعم' : 'لا',
      '',
      new Date().toISOString()
    ];
    sheet.appendRow(newRow);
    return { status: 'ok', id: targetId, created: true, initialPassword: initialPassword };
  } else {
    // تعديل مشرف قائم
    const existingRow = data[rowIdx];
    const isHima = existingRow[2].toLowerCase() === 'hima';

    let role = admin.role || existingRow[3];
    if (isHima) role = 'super_admin'; // حماية HIMA من تغيير الدور

    sheet.getRange(rowIdx + 1, 2).setValue(admin.name.trim());
    sheet.getRange(rowIdx + 1, 3).setValue(isHima ? 'hima' : cleanUser);
    sheet.getRange(rowIdx + 1, 4).setValue(role);
    sheet.getRange(rowIdx + 1, 5).setValue(JSON.stringify(admin.assignedMajalis || []));
    sheet.getRange(rowIdx + 1, 6).setValue(JSON.stringify(admin.permissions || {}));
    sheet.getRange(rowIdx + 1, 7).setValue(admin.active !== false ? 'نشط' : 'معطّل');

    if (admin.password && String(admin.password).trim().length >= 4) {
      const newSalt = generateRandomSalt(16);
      const newHash = hashPassword(String(admin.password).trim(), newSalt);
      sheet.getRange(rowIdx + 1, 8).setValue(newSalt);
      sheet.getRange(rowIdx + 1, 9).setValue(newHash);
      sheet.getRange(rowIdx + 1, 10).setValue(admin.mustChangePassword !== false ? 'نعم' : 'لا');
      revokeAllUserSessions(ss, targetId);
    }

    return { status: 'ok', id: targetId, updated: true };
  }
}

function resetAdminPasswordBySuper(adminId, newPassword, mustChange = true) {
  if (!adminId) throw new Error('معرف المشرف مطلوب');
  const pass = newPassword ? String(newPassword).trim() : '123456';
  if (pass.length < 4) throw new Error('كلمة المرور يجب أن لا تقل عن 4 خانات');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === adminId) {
      const newSalt = generateRandomSalt(16);
      const newHash = hashPassword(pass, newSalt);
      sheet.getRange(i + 1, 8).setValue(newSalt);
      sheet.getRange(i + 1, 9).setValue(newHash);
      sheet.getRange(i + 1, 10).setValue(mustChange ? 'نعم' : 'لا');

      // قطع أي جلسات نشطة له
      revokeAllUserSessions(ss, adminId);
      return { status: 'ok', reset: true, newPassword: pass };
    }
  }
  throw new Error('المشرف غير موجود');
}

function setAdminStatus(adminId, active) {
  if (!adminId) throw new Error('معرف المشرف مطلوب');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === adminId) {
      if (data[i][2].toLowerCase() === 'hima') {
        throw new Error('لا يمكن تعطيل حساب المشرف العام الرئيسي (HIMA)');
      }
      const statusText = active ? 'نشط' : 'معطّل';
      sheet.getRange(i + 1, 7).setValue(statusText);

      if (!active) {
        revokeAllUserSessions(ss, adminId);
      }
      return { status: 'ok', updated: true, active: active };
    }
  }
  throw new Error('المشرف غير موجود');
}

function deleteAdminAccount(adminId) {
  if (!adminId) throw new Error('معرف المشرف مطلوب');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === adminId) {
      if (data[i][2].toLowerCase() === 'hima') {
        throw new Error('لا يمكن حذف حساب المشرف العام الرئيسي (HIMA)');
      }
      revokeAllUserSessions(ss, adminId);
      sheet.deleteRow(i + 1);
      return { status: 'ok', deleted: true };
    }
  }
  throw new Error('المشرف غير موجود');
}

function logLoginAttempt(username, name, status, details = '') {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = createOrGetSheetV2(ss, SHEET_NAMES.LOGIN_LOG);
    const row = [
      'log_' + Utilities.getUuid().substring(0, 8),
      new Date().toISOString(),
      username,
      name || '',
      status,
      details
    ];
    sheet.appendRow(row);
  } catch(e) {
    Logger.log('خطأ في تسجيل الدخول: ' + e.message);
  }
}

function getRecentLoginLogs(limit = 50) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.LOGIN_LOG);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const rows = data.slice(1).reverse().slice(0, limit);
  return rows.map(r => ({
    id: r[0],
    timestamp: r[1],
    username: r[2],
    name: r[3],
    status: r[4],
    details: r[5]
  }));
}

// ==================== سحب البيانات للمستخدم المصادق ====================

function pullDataForUser(user, majlisId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const allMajalis = readSheetV2(ss, SHEET_NAMES.MAJALIS, ['id','name','color','icon','defaultStartTime','lateThresholdMin','active','createdAt','updatedAt','viewToken','sharingEnabled','privacyLevel','sections','visibility','deletedAt']);
  const allMembers = readSheetV2(ss, SHEET_NAMES.MEMBERS, ['id','majlisId','name','active','phone','note','addedAt','updatedAt','personalToken']);
  const allSessions = readSheetV2(ss, SHEET_NAMES.SESSIONS, ['id','majlisId','date','hijriDate','dayOfWeek','startTime','title','isHoliday','status','sessionType','cancelReason','createdAt','updatedAt']);
  const allAttendance = readSheetV2(ss, SHEET_NAMES.ATTENDANCE, ['id','majlisId','sessionId','date','dayOfWeek','memberId','memberName','status','arrivalTime','lateMinutes','absenceType','note','updatedAt','editorUsername']);
  const allSchedules = readSheetV2(ss, SHEET_NAMES.SCHEDULE, ['id','majlisId','dayOfWeek','startTime','title','fromDate','toDate','active','createdAt']);

  // جمع المعرفات المحذوفة في سلة المحذوفات لتنظيفها من الأجهزة ومنع عودتها
  const deletedMajalisIds = allMajalis.filter(m => m.deletedAt || m.active === 'سلة المحذوفات' || m.active === false).map(m => m.id);

  // تصفية المجالس المسموحة للمشرف البسيط
  let allowedMajalisIds = null;
  if (user.role !== 'super_admin') {
    allowedMajalisIds = Array.isArray(user.assignedMajalis) ? user.assignedMajalis : [];
  }

  const isAllowed = (mId) => {
    if (!allowedMajalisIds) return true;
    return allowedMajalisIds.includes('*') || allowedMajalisIds.includes(mId);
  };

  const filterFn = (arr) => {
    return arr.filter(r => {
      const targetMajlis = r.majlisId || r.id;
      if (deletedMajalisIds.includes(targetMajlis)) return false; // منع إرسال المحذوفات في المزامنة العادية
      if (majlisId && targetMajlis !== majlisId) return false;
      return isAllowed(targetMajlis);
    });
  };

  allMajalis.forEach(m => {
    m.active = (m.active !== 'مؤرشف' && m.active !== 'سلة المحذوفات' && !m.deletedAt);
    m.sharingEnabled = m.sharingEnabled === true || m.sharingEnabled === 'true';
    if (m.sections && typeof m.sections === 'string') {
      try { m.sections = JSON.parse(m.sections); } catch(e) {}
    }
  });

  allSessions.forEach(s => { s.isHoliday = s.isHoliday === true || s.isHoliday === 'نعم'; });
  allAttendance.forEach(a => { a.lateMinutes = Number(a.lateMinutes) || 0; });

  return {
    majalis: filterFn(allMajalis),
    members: filterFn(allMembers),
    sessions: filterFn(allSessions),
    attendance: filterFn(allAttendance),
    schedules: filterFn(allSchedules),
    deletedMajalisIds: deletedMajalisIds,
    user: sanitizeUser(user)
  };
}

// ==================== قراءة عامة (Public Views) ====================

function listPublicMajalis() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const majalisData = readSheetV2(ss, SHEET_NAMES.MAJALIS,
    ['id','name','color','icon','defaultStartTime','lateThresholdMin','active','createdAt','updatedAt','viewToken','sharingEnabled','privacyLevel','sections','visibility']);

  const publicMajalis = majalisData.filter(m => m.active !== 'مؤرشف' && m.visibility === 'عام');

  const sessionsAll = readSheetV2(ss, SHEET_NAMES.SESSIONS, ['id','majlisId','date','status','isHoliday']);
  const attendanceAll = readSheetV2(ss, SHEET_NAMES.ATTENDANCE, ['id','majlisId','sessionId','date','dayOfWeek','memberId','memberName','status']);
  const schedules = readSheetV2(ss, SHEET_NAMES.SCHEDULE, ['id','majlisId','dayOfWeek','startTime','active']);

  return publicMajalis.map(m => {
    const majlisId = m.id;
    const majlisSessions = sessionsAll.filter(s => s.majlisId === majlisId && s.status === 'closed');
    const majlisAtt = attendanceAll.filter(a => a.majlisId === majlisId);
    const present = majlisAtt.filter(a => a.status === 'حاضر' || a.status === 'متأخر').length;
    const total = majlisAtt.filter(a => a.status !== '').length;
    const majlisSchedule = schedules.filter(s => s.majlisId === majlisId && s.active !== false && s.active !== 'false');

    return {
      id: majlisId,
      name: m.name,
      color: m.color,
      icon: m.icon,
      defaultStartTime: m.defaultStartTime,
      viewToken: m.viewToken,
      sharingEnabled: m.sharingEnabled === true || m.sharingEnabled === 'true',
      sessionsCount: majlisSessions.length,
      attendanceRate: total > 0 ? Math.round((present / total) * 100) : 0,
      schedule: majlisSchedule.map(s => ({ dayOfWeek: s.dayOfWeek, startTime: s.startTime }))
    };
  });
}

function handleView(token) {
  if (!token) return { error: 'رمز المشاهدة مطلوب' };
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const majalisData = readSheetV2(ss, SHEET_NAMES.MAJALIS, ['id','name','color','icon','defaultStartTime','lateThresholdMin','active','createdAt','viewToken','sharingEnabled','privacyLevel','sections']);
  let targetMajlis = majalisData.find(m => m.viewToken === token && m.sharingEnabled === true);
  let privacyLevel = 2;
  let memberId = null;

  if (!targetMajlis) {
    const membersData = readSheetV2(ss, SHEET_NAMES.MEMBERS, ['id','majlisId','name','active','phone','note','addedAt','personalToken']);
    const memberWithToken = membersData.find(m => m.personalToken === token);
    if (memberWithToken) {
      targetMajlis = majalisData.find(m => m.id === memberWithToken.majlisId);
      if (targetMajlis) { privacyLevel = 3; memberId = memberWithToken.id; }
    }
  } else {
    privacyLevel = parseInt(targetMajlis.privacyLevel) || 2;
  }

  if (!targetMajlis) return { error: 'رابط غير صالح أو منتهي الصلاحية' };

  const majlisId = targetMajlis.id;
  let sections = { calendar: true, rankings: true, heatmap: true, charts: true };
  if (targetMajlis.sections) {
    try { sections = typeof targetMajlis.sections === 'string' ? JSON.parse(targetMajlis.sections) : targetMajlis.sections; } catch(e) {}
  }

  const allMembers = readSheetV2(ss, SHEET_NAMES.MEMBERS, ['id','majlisId','name','active','addedAt']).filter(m => m.majlisId === majlisId && m.active !== 'مؤرشف');
  const allSessions = readSheetV2(ss, SHEET_NAMES.SESSIONS, ['id','majlisId','date','hijriDate','dayOfWeek','startTime','title','status','isHoliday']).filter(s => s.majlisId === majlisId);
  const allAttendance = readSheetV2(ss, SHEET_NAMES.ATTENDANCE, ['id','majlisId','sessionId','date','dayOfWeek','memberId','memberName','status','arrivalTime','lateMinutes']).filter(a => a.majlisId === majlisId);

  return {
    privacyLevel,
    sections,
    majlis: {
      id: targetMajlis.id,
      name: targetMajlis.name,
      color: targetMajlis.color,
      icon: targetMajlis.icon,
      defaultStartTime: targetMajlis.defaultStartTime
    },
    members: privacyLevel === 1 ? [] : allMembers.map(m => ({ id: m.id, name: m.name })),
    sessions: allSessions,
    attendance: allAttendance
  };
}

// ==================== العمليات الإدارية المنفذة على الأوراق ====================

function upsertMajlisRecord(majlis, user) {
  if (!majlis || !majlis.id || !majlis.name) throw new Error('بيانات المجلس غير مكتملة');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  const data = sheet.getDataRange().getValues();
  const row = [
    majlis.id,
    majlis.name,
    majlis.color || '#0F4C3A',
    majlis.icon || '🕌',
    majlis.defaultStartTime || '19:00',
    majlis.lateThresholdMin || 15,
    majlis.active !== false ? 'نشط' : 'مؤرشف',
    majlis.createdAt || formatToday(),
    new Date().toISOString(),
    majlis.viewToken || '',
    majlis.sharingEnabled ? true : false,
    majlis.privacyLevel || 2,
    majlis.sections ? JSON.stringify(majlis.sections) : '{}',
    majlis.visibility || 'خاص'
  ];
  const rowIdx = data.findIndex((r, i) => i > 0 && r[0] === majlis.id);
  if (rowIdx === -1) sheet.appendRow(row);
  else row.forEach((val, col) => sheet.getRange(rowIdx + 1, col + 1).setValue(val));
  return { upserted: true };
}

// ==================== إدارة المجالس، سلة المحذوفات، والحذف المحمي ====================

function isMajlisDeletedOrMissing(ss, majlisId) {
  if (!majlisId) return true;
  const sheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  if (!sheet) return false;
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === majlisId) {
      const deletedAt = data[i][14]; // Col 15: deletedAt
      return !!deletedAt;
    }
  }
  return true;
}

function archiveMajlisRecord(majlisIds, user) {
  const ids = Array.isArray(majlisIds) ? majlisIds : [majlisIds];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mSheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  const data = mSheet.getDataRange().getValues();
  let count = 0;
  ids.forEach(mId => {
    for (let i = 1; i < data.length; i++) {
      if (data[i][0] === mId) {
        mSheet.getRange(i + 1, 7).setValue('مؤرشف');
        mSheet.getRange(i + 1, 9).setValue(new Date().toISOString());
        count++;
        logAuditAction(user, 'أرشفة مجلس', (data[i][1] || mId) + ' (' + mId + ')', 'تم نقل المجلس إلى الأرشيف');
        break;
      }
    }
  });
  return { status: 'ok', archived: true, count: count };
}

function deleteMajlisRecord(majlisIds, user, confirmText) {
  const ids = Array.isArray(majlisIds) ? majlisIds : [majlisIds];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mSheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  const mData = mSheet.getDataRange().getValues();

  let affectedCounts = { majalis: 0, members: 0, sessions: 0, attendance: 0 };
  const memSheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
  const sessSheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  const attSheet = ss.getSheetByName(SHEET_NAMES.ATTENDANCE);

  const memData = memSheet ? memSheet.getDataRange().getValues() : [];
  const sessData = sessSheet ? sessSheet.getDataRange().getValues() : [];
  const attData = attSheet ? attSheet.getDataRange().getValues() : [];

  const now = new Date().toISOString();

  ids.forEach(mId => {
    let majlisName = mId;
    for (let i = 1; i < mData.length; i++) {
      if (mData[i][0] === mId) {
        majlisName = mData[i][1] || mId;
        // Col 7: active -> 'سلة المحذوفات', Col 15: deletedAt -> now
        mSheet.getRange(i + 1, 7).setValue('سلة المحذوفات');
        mSheet.getRange(i + 1, 15).setValue(now);
        mSheet.getRange(i + 1, 11).setValue(false); // إيقاف المشاركة فوراً
        affectedCounts.majalis++;
        break;
      }
    }

    // إخفاء الأوراق الخاصة بالمجلس
    ss.getSheets().forEach(sh => {
      const sName = sh.getName();
      if (sName.includes(majlisName) && (sName.startsWith('مصفوفة') || sName.startsWith('إحصائيات'))) {
        try { sh.hideSheet(); } catch(e) {}
      }
    });

    const mCount = memData.filter((r, idx) => idx > 0 && r[1] === mId).length;
    const sCount = sessData.filter((r, idx) => idx > 0 && r[1] === mId).length;
    const aCount = attData.filter((r, idx) => idx > 0 && r[1] === mId).length;

    affectedCounts.members += mCount;
    affectedCounts.sessions += sCount;
    affectedCounts.attendance += aCount;

    logAuditAction(user, 'حذف إلى سلة المحذوفات', majlisName + ' (' + mId + ')', { members: mCount, sessions: sCount, attendance: aCount });
  });

  return { status: 'ok', movedToTrash: true, affected: affectedCounts };
}

function restoreMajlisRecord(majlisIds, user) {
  const ids = Array.isArray(majlisIds) ? majlisIds : [majlisIds];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mSheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  const mData = mSheet.getDataRange().getValues();
  let restoredCount = 0;

  ids.forEach(mId => {
    let majlisName = mId;
    for (let i = 1; i < mData.length; i++) {
      if (mData[i][0] === mId) {
        majlisName = mData[i][1] || mId;
        mSheet.getRange(i + 1, 7).setValue('نشط');
        mSheet.getRange(i + 1, 15).setValue(''); // تفريغ deletedAt
        mSheet.getRange(i + 1, 11).setValue(false); // المشاركة معطلة افتراضياً
        restoredCount++;
        break;
      }
    }

    // إظهار الأوراق الخاصة بالمجلس
    ss.getSheets().forEach(sh => {
      const sName = sh.getName();
      if (sName.includes(majlisName) && (sName.startsWith('مصفوفة') || sName.startsWith('إحصائيات'))) {
        try { sh.showSheet(); } catch(e) {}
      }
    });

    logAuditAction(user, 'استعادة من سلة المحذوفات', majlisName + ' (' + mId + ')', 'تمت الاستعادة بنجاح');
  });

  return { status: 'ok', restored: true, count: restoredCount };
}

function purgeMajlisPermanently(majlisIds, user, confirmName) {
  const ids = Array.isArray(majlisIds) ? majlisIds : [majlisIds];
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let totalDeleted = { members: 0, sessions: 0, attendance: 0, schedules: 0, majalis: 0, sheets: 0 };

  ids.forEach(mId => {
    const mSheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
    const mData = mSheet.getDataRange().getValues();
    let majlisName = mId;
    for (let i = 1; i < mData.length; i++) {
      if (mData[i][0] === mId) {
        majlisName = mData[i][1];
        break;
      }
    }

    if (ids.length === 1 && confirmName) {
      if (confirmName.trim() !== majlisName.trim()) {
        throw new Error(`اسم المجلس غير مطابق. المطلوب: "${majlisName}"`);
      }
    }

    totalDeleted.attendance += deleteRowsInBatches(ss.getSheetByName(SHEET_NAMES.ATTENDANCE), 1, mId);
    totalDeleted.sessions += deleteRowsInBatches(ss.getSheetByName(SHEET_NAMES.SESSIONS), 1, mId);
    totalDeleted.members += deleteRowsInBatches(ss.getSheetByName(SHEET_NAMES.MEMBERS), 1, mId);
    totalDeleted.schedules += deleteRowsInBatches(ss.getSheetByName(SHEET_NAMES.SCHEDULE), 1, mId);
    totalDeleted.majalis += deleteRowsInBatches(mSheet, 0, mId);

    ss.getSheets().forEach(sh => {
      const sName = sh.getName();
      if (sName.includes(majlisName) && (sName.startsWith('مصفوفة') || sName.startsWith('إحصائيات'))) {
        try { ss.deleteSheet(sh); totalDeleted.sheets++; } catch(e) {}
      }
    });

    logAuditAction(user, 'حذف نهائي', majlisName + ' (' + mId + ')', totalDeleted);
  });

  return { status: 'ok', purged: true, deletedCounts: totalDeleted };
}

function deleteRowsInBatches(sheet, colIdx, targetVal) {
  if (!sheet) return 0;
  const data = sheet.getDataRange().getValues();
  const rowsToDelete = [];
  for (let i = 1; i < data.length; i++) {
    if (data[i][colIdx] === targetVal) {
      rowsToDelete.push(i + 1);
    }
  }
  if (rowsToDelete.length === 0) return 0;

  rowsToDelete.sort((a, b) => b - a);
  let blocks = [];
  let currentBlock = [rowsToDelete[0], 1];

  for (let i = 1; i < rowsToDelete.length; i++) {
    const row = rowsToDelete[i];
    if (row === currentBlock[0] - currentBlock[1]) {
      currentBlock[1]++;
    } else {
      blocks.push(currentBlock);
      currentBlock = [row, 1];
    }
  }
  blocks.push(currentBlock);

  blocks.forEach(b => {
    const startRow = b[0] - b[1] + 1;
    sheet.deleteRows(startRow, b[1]);
  });

  return rowsToDelete.length;
}

function listAllMajalisWithStats() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const allMajalis = readSheetV2(ss, SHEET_NAMES.MAJALIS,
    ['id','name','color','icon','defaultStartTime','lateThresholdMin','active','createdAt','updatedAt','viewToken','sharingEnabled','privacyLevel','sections','visibility','deletedAt','assignedAdmins']);
  const allMembers = readSheetV2(ss, SHEET_NAMES.MEMBERS, ['id','majlisId','active']);
  const allSessions = readSheetV2(ss, SHEET_NAMES.SESSIONS, ['id','majlisId','status','date']);
  const allAttendance = readSheetV2(ss, SHEET_NAMES.ATTENDANCE, ['id','majlisId','status','date']);
  const allUsers = readUsersSheet(ss);

  return allMajalis.map(m => {
    const mMembers = allMembers.filter(mb => mb.majlisId === m.id);
    const mSessions = allSessions.filter(s => s.majlisId === m.id);
    const mAtt = allAttendance.filter(a => a.majlisId === m.id);

    let admins = [];
    allUsers.forEach(u => {
      const assigned = Array.isArray(u.assignedMajalis) ? u.assignedMajalis : [];
      if (assigned.includes('*') || assigned.includes(m.id)) {
        admins.push({ id: u.id, username: u.username, name: u.name, role: u.role });
      }
    });

    let status = m.active;
    if (m.deletedAt) {
      status = 'سلة المحذوفات';
    } else if (m.active === 'مؤرشف' || m.active === false) {
      status = 'مؤرشف';
    } else {
      status = 'نشط';
    }

    let lastActivity = m.updatedAt || m.createdAt;
    const sortedAtt = [...mAtt].sort((a,b) => (b.date || '').localeCompare(a.date || ''));
    if (sortedAtt.length > 0 && sortedAtt[0].date) lastActivity = sortedAtt[0].date;

    return {
      id: m.id,
      name: m.name,
      color: m.color,
      icon: m.icon,
      status: status,
      deletedAt: m.deletedAt || null,
      visibility: m.visibility || 'خاص',
      membersCount: mMembers.length,
      sessionsCount: mSessions.length,
      attendanceCount: mAtt.length,
      createdAt: m.createdAt,
      lastActivity: lastActivity,
      assignedAdmins: admins,
      isDemo: String(m.name).includes('تجريبي') || String(m.id).startsWith('demo_'),
      isTest: String(m.name).includes('000000') || String(m.name).toLowerCase().includes('test')
    };
  });
}

function exportMajlisData(majlisId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const allMajalis = readSheetV2(ss, SHEET_NAMES.MAJALIS, ['id','name','color','icon','defaultStartTime','lateThresholdMin','active','createdAt','updatedAt','viewToken','sharingEnabled','privacyLevel','sections','visibility','deletedAt']);
  const majlis = allMajalis.find(m => m.id === majlisId);
  if (!majlis) throw new Error('المجلس غير موجود');

  const members = readSheetV2(ss, SHEET_NAMES.MEMBERS, ['id','majlisId','name','active','phone','note','addedAt','updatedAt']).filter(m => m.majlisId === majlisId);
  const sessions = readSheetV2(ss, SHEET_NAMES.SESSIONS, ['id','majlisId','date','hijriDate','dayOfWeek','startTime','title','isHoliday','status','sessionType','cancelReason','createdAt','updatedAt']).filter(s => s.majlisId === majlisId);
  const attendance = readSheetV2(ss, SHEET_NAMES.ATTENDANCE, ['id','majlisId','sessionId','date','dayOfWeek','memberId','memberName','status','arrivalTime','lateMinutes','absenceType','note','updatedAt']).filter(a => a.majlisId === majlisId);
  const schedules = readSheetV2(ss, SHEET_NAMES.SCHEDULE, ['id','majlisId','dayOfWeek','startTime','title','fromDate','toDate','active','createdAt']).filter(s => s.majlisId === majlisId);

  return {
    version: '3.0',
    exportedAt: new Date().toISOString(),
    majlis: majlis,
    members: members,
    sessions: sessions,
    attendance: attendance,
    schedules: schedules
  };
}

function setMajlisAdminsRecord(majlisId, adminUsernames, user) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const uSheet = ss.getSheetByName(SHEET_NAMES.USERS);
  const uData = uSheet.getDataRange().getValues();
  const targetUsernames = Array.isArray(adminUsernames) ? adminUsernames.map(u => String(u).toLowerCase().trim()) : [];

  for (let i = 1; i < uData.length; i++) {
    const uname = String(uData[i][2]).toLowerCase().trim();
    if (uData[i][3] === 'super_admin') continue;

    let assigned = [];
    try { assigned = JSON.parse(uData[i][4]); } catch(e) {}
    if (!Array.isArray(assigned)) assigned = [];

    const shouldHave = targetUsernames.includes(uname);
    const hasIt = assigned.includes(majlisId);

    if (shouldHave && !hasIt) {
      assigned.push(majlisId);
      uSheet.getRange(i + 1, 5).setValue(JSON.stringify(assigned));
    } else if (!shouldHave && hasIt) {
      assigned = assigned.filter(id => id !== majlisId);
      uSheet.getRange(i + 1, 5).setValue(JSON.stringify(assigned));
    }
  }

  logAuditAction(user, 'تعديل المشرفين المسؤولين', majlisId, { admins: targetUsernames });
  return { status: 'ok', updated: true };
}

function savePublishedUrlRecord(url, user) {
  requireSuperAdmin(user);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!sheet) {
    sheet = createOrGetSheetV2(ss, SHEET_NAMES.SETTINGS);
    sheet.appendRow(['المفتاح', 'القيمة', 'تاريخ التحديث']);
    styleHeaderV2(sheet, 3);
  }
  const data = sheet.getDataRange().getValues();
  let found = false;
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === 'publishedSiteUrl') {
      sheet.getRange(i + 1, 2).setValue(url);
      sheet.getRange(i + 1, 3).setValue(new Date().toISOString());
      found = true;
      break;
    }
  }
  if (!found) {
    sheet.appendRow(['publishedSiteUrl', url, new Date().toISOString()]);
  }
  logAuditAction(user, 'تحديث عنوان الموقع المنشور', '', url);
  return { status: 'ok', saved: true, url: url };
}

function logAuditAction(user, action, targetMajlis, details, status) {
  try {
    status = status || 'نجاح';
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = createOrGetSheetV2(ss, SHEET_NAMES.AUDIT_LOG);
    setupAuditLogSheet(sheet);
    sheet.appendRow([
      new Date().toISOString(),
      user?.username || 'نظام',
      action,
      targetMajlis || '',
      typeof details === 'object' ? JSON.stringify(details) : String(details || ''),
      status
    ]);
  } catch (err) {
    Logger.log('فشل تسجيل التدقيق: ' + err.message);
  }
}

function getRecentAuditLogs(limit) {
  limit = limit || 100;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.AUDIT_LOG);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const logs = [];
  for (let i = data.length - 1; i >= 1 && logs.length < limit; i--) {
    logs.push({
      timestamp: data[i][0],
      username: data[i][1],
      action: data[i][2],
      target: data[i][3],
      details: data[i][4],
      status: data[i][5]
    });
  }
  return logs;
}


function setMajlisVisibilityRecord(majlisId, visibility) {
  return updateSheetField(SHEET_NAMES.MAJALIS, majlisId, 14, visibility || 'خاص');
}

function setSharingRecord(majlisId, config) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === majlisId) {
      if (config.sharingEnabled !== undefined) sheet.getRange(i + 1, 11).setValue(config.sharingEnabled);
      if (config.privacyLevel !== undefined) sheet.getRange(i + 1, 12).setValue(config.privacyLevel);
      if (config.sections !== undefined) sheet.getRange(i + 1, 13).setValue(JSON.stringify(config.sections));
      sheet.getRange(i + 1, 9).setValue(new Date().toISOString());
      return { updated: true };
    }
  }
  return { updated: false };
}

function rotateTokenRecord(majlisId, tokenType, memberId) {
  const newToken = generateSecureToken(32);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (tokenType === 'view') {
    return updateSheetField(SHEET_NAMES.MAJALIS, majlisId, 10, newToken);
  } else if (tokenType === 'personal' && memberId) {
    return updateSheetField(SHEET_NAMES.MEMBERS, memberId, 9, newToken);
  }
  return { rotated: false };
}

function upsertSessionRecord(session, user) {
  if (!session || !session.id) throw new Error('بيانات الجلسة غير مكتملة');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (isMajlisDeletedOrMissing(ss, session.majlisId)) {
    return { rejected: true, reason: 'majlis_deleted', majlisId: session.majlisId };
  }
  const sheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  const data = sheet.getDataRange().getValues();
  const row = [
    session.id,
    session.majlisId || '',
    session.date,
    getHijriDateV2(session.date),
    getDayOfWeekV2(session.date),
    session.startTime || '',
    session.title || '',
    session.isHoliday ? 'نعم' : 'لا',
    session.status || 'open',
    session.sessionType || 'weekly',
    session.cancelReason || '',
    session.createdAt || new Date().toISOString(),
    new Date().toISOString()
  ];
  const rowIdx = data.findIndex((r, i) => i > 0 && r[0] === session.id);
  if (rowIdx === -1) sheet.appendRow(row);
  else row.forEach((val, col) => sheet.getRange(rowIdx + 1, col + 1).setValue(val));
  return { upserted: true };
}

function cancelSessionRecord(sessionId, reason, user) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === sessionId) {
      sheet.getRange(i + 1, 9).setValue('cancelled');
      sheet.getRange(i + 1, 11).setValue(reason || '');
      sheet.getRange(i + 1, 13).setValue(new Date().toISOString());
      return { cancelled: true };
    }
  }
  return { cancelled: false };
}

function closeSessionRecord(sessionId, user) {
  return updateSheetField(SHEET_NAMES.SESSIONS, sessionId, 9, 'closed');
}

function reopenSessionRecord(sessionId, user) {
  return updateSheetField(SHEET_NAMES.SESSIONS, sessionId, 9, 'open');
}

function deleteSessionRecord(sessionId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return deleteRowById(ss.getSheetByName(SHEET_NAMES.SESSIONS), sessionId);
}

function upsertAttendanceBatch(records, user) {
  if (!records || !Array.isArray(records) || records.length === 0) return { updated: 0, rejected: [] };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.ATTENDANCE);
  const data = sheet.getDataRange().getValues();
  const keyMap = {};

  for (let i = 1; i < data.length; i++) {
    const key = `${data[i][2]}_${data[i][5]}`; // sessionId_memberId
    keyMap[key] = i;
  }

  let updated = 0;
  const newRows = [];
  const rejected = []; // Anti-résurrection : écritures rejetées sur مجالس supprimés

  records.forEach(record => {
    if (!record.id || !record.sessionId || !record.memberId) return;

    // ─── Anti-résurrection : rejeter silencieusement les écritures sur مجالس supprimés ───
    // Un appareil hors-ligne qui avait des modifications en attente ne doit pas recréer
    // un مجلس supprimé. Le rejet est sélectif : les autres enregistrements du même lot passent.
    if (isMajlisDeletedOrMissing(ss, record.majlisId)) {
      rejected.push({ id: record.id, majlisId: record.majlisId, reason: 'majlis_deleted' });
      return; // skip ce seul enregistrement, le lot continue
    }

    checkMajlisPermission(user, record.majlisId, 'takeAttendance');

    const row = [
      record.id,
      record.majlisId || '',
      record.sessionId,
      record.date,
      getDayOfWeekV2(record.date),
      record.memberId,
      record.memberName || '',
      record.status || 'غائب',
      record.arrivalTime || '',
      Number(record.lateMinutes) || 0,
      record.absenceType || '',
      record.note || '',
      new Date().toISOString(),
      user.username || '' // اسم الكاتب المسؤول عن التعديل
    ];

    const key = `${record.sessionId}_${record.memberId}`;
    if (keyMap[key] !== undefined) {
      const sheetRow = keyMap[key] + 1;
      row.forEach((val, col) => sheet.getRange(sheetRow, col + 1).setValue(val));
      data[keyMap[key]] = row;
    } else {
      newRows.push(row);
      keyMap[key] = data.length;
      data.push(row);
    }
    updated++;
  });

  if (newRows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, newRows.length, newRows[0].length).setValues(newRows);
  }
  return { updated, rejected };
}

function upsertMembersBatch(members, user) {
  if (!members || !Array.isArray(members) || members.length === 0) return { updated: 0, rejected: [] };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.MEMBERS);
  const data = sheet.getDataRange().getValues();
  let updated = 0;
  const rejected = [];

  members.forEach(member => {
    if (!member.id || !member.name) return;

    // مكافحة القيامة / الحذف: رفض إضافة أعضاء لمجلس محذوف دون التأثير على البقية
    if (isMajlisDeletedOrMissing(ss, member.majlisId)) {
      rejected.push({ id: member.id, majlisId: member.majlisId, reason: 'majlis_deleted' });
      return;
    }

    checkMajlisPermission(user, member.majlisId, 'manageMembers');

    const row = [
      member.id,
      member.majlisId || '',
      member.name,
      member.active !== false ? 'نشط' : 'مؤرشف',
      member.phone || '',
      member.note || '',
      member.addedAt || formatToday(),
      new Date().toISOString(),
      member.personalToken || ''
    ];
    const rowIdx = data.findIndex((r, i) => i > 0 && r[0] === member.id);
    if (rowIdx === -1) { sheet.appendRow(row); data.push(row); }
    else { row.forEach((val, col) => sheet.getRange(rowIdx + 1, col + 1).setValue(val)); data[rowIdx] = row; }
    updated++;
  });
  return { updated, rejected };
}

function archiveMemberRecord(memberId, majlisId, user) {
  checkMajlisPermission(user, majlisId, 'manageMembers');
  return updateSheetField(SHEET_NAMES.MEMBERS, memberId, 4, 'مؤرشف');
}

function deleteMemberRecord(memberId, majlisId, user) {
  checkMajlisPermission(user, majlisId, 'manageMembers');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return deleteRowById(ss.getSheetByName(SHEET_NAMES.MEMBERS), memberId);
}

function upsertScheduleRecord(schedule, user) {
  if (!schedule || !schedule.id) throw new Error('بيانات الجدول غير مكتملة');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (isMajlisDeletedOrMissing(ss, schedule.majlisId)) {
    return { rejected: true, reason: 'majlis_deleted', majlisId: schedule.majlisId };
  }
  const sheet = ss.getSheetByName(SHEET_NAMES.SCHEDULE);
  const data = sheet.getDataRange().getValues();
  const row = [
    schedule.id,
    schedule.majlisId || '',
    schedule.dayOfWeek,
    schedule.startTime || '',
    schedule.title || '',
    schedule.fromDate || '',
    schedule.toDate || '',
    schedule.active !== false ? true : false,
    new Date().toISOString()
  ];
  const rowIdx = data.findIndex((r, i) => i > 0 && r[0] === schedule.id);
  if (rowIdx === -1) sheet.appendRow(row);
  else row.forEach((val, col) => sheet.getRange(rowIdx + 1, col + 1).setValue(val));
  return { upserted: true };
}

// ==================== قراءة أوراق المستخدمين والجداول المساعدة ====================

function readUsersSheet(ss) {
  const sheet = createOrGetSheetV2(ss, SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];

  return data.slice(1).filter(r => r[0]).map(r => {
    let assigned = [];
    let perms = {};
    try { assigned = JSON.parse(r[4] || '[]'); } catch(e) { assigned = []; }
    try { perms = JSON.parse(r[5] || '{}'); } catch(e) { perms = {}; }

    return {
      id: String(r[0]),
      name: String(r[1] || ''),
      username: String(r[2] || '').toLowerCase().trim(),
      role: String(r[3] || 'admin'),
      assignedMajalis: assigned,
      permissions: perms,
      active: r[6] !== 'معطّل' && r[6] !== false,
      salt: String(r[7] || ''),
      passwordHash: String(r[8] || ''),
      mustChangePassword: r[9] === 'نعم' || r[9] === true || r[9] === 'true',
      lastLogin: r[10] ? String(r[10]) : '',
      createdAt: r[11] ? String(r[11]) : ''
    };
  });
}

function updateUserField(ss, recordId, colIndex, value) {
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  if (!sheet) return;
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === recordId) {
      sheet.getRange(i + 1, colIndex).setValue(value);
      break;
    }
  }
}

// أعمدة الوقت والتاريخ المعروفة
var TIME_COLUMNS = { startTime: true, arrivalTime: true, endTime: true, timeFrom: true, timeTo: true, defaultStartTime: true };
var DATE_COLUMNS = { date: true, deletedAt: true, createdAt: true, updatedAt: true, addedAt: true, fromDate: true, toDate: true, hijriDate: false, expiresAt: true };

function readSheetV2(ss, sheetName, keys) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  return data.slice(1).filter(row => row[0] !== '' && row[0] !== null).map(row => {
    const obj = {};
    keys.forEach((key, i) => {
      let val = row[i] !== undefined ? row[i] : '';
      if (TIME_COLUMNS[key]) {
        val = normalizeSheetTime(val);
      } else if (DATE_COLUMNS[key]) {
        val = normalizeSheetDate(val);
      } else if (val instanceof Date) {
        val = Utilities.formatDate(val, 'UTC', 'yyyy-MM-dd');
      }
      obj[key] = val;
    });
    return obj;
  });
}

function createOrGetSheetV2(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) { sheet = ss.insertSheet(name); }
  sheet.setRightToLeft(true);
  return sheet;
}

function updateSheetField(sheetName, recordId, colIndex, value) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { updated: false };
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === recordId) {
      sheet.getRange(i + 1, colIndex).setValue(value);
      return { updated: true };
    }
  }
  return { updated: false };
}

function deleteRowById(sheet, id) {
  if (!sheet) return { deleted: false };
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === id) { sheet.deleteRow(i + 1); return { deleted: true }; }
  }
  return { deleted: false };
}

function getHijriDateV2(dateStr) {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr + 'T00:00:00');
    return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd') + ' هـ (تقريبي)';
  } catch(e) { return ''; }
}

function getDayOfWeekV2(dateStr) {
  if (!dateStr) return '';
  const days = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
  try { return days[new Date(dateStr + 'T00:00:00').getDay()]; } catch(e) { return ''; }
}

function formatToday() {
  return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
}

// ==================== الإعداد والتثبيت الأولي والهجرة ====================

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // إنشاء كافة الأوراق
  Object.values(SHEET_NAMES).forEach(name => createOrGetSheetV2(ss, name));

  setupMajalisSheet(ss.getSheetByName(SHEET_NAMES.MAJALIS));
  setupMembersSheetV2(ss.getSheetByName(SHEET_NAMES.MEMBERS));
  setupSessionsSheetV2(ss.getSheetByName(SHEET_NAMES.SESSIONS));
  setupAttendanceSheetV2(ss.getSheetByName(SHEET_NAMES.ATTENDANCE));
  setupScheduleSheet(ss.getSheetByName(SHEET_NAMES.SCHEDULE));
  setupUsersSheet(ss.getSheetByName(SHEET_NAMES.USERS));
  setupLoginSessionsSheet(ss.getSheetByName(SHEET_NAMES.LOGIN_SESSIONS));
  setupLoginLogSheet(ss.getSheetByName(SHEET_NAMES.LOGIN_LOG));

  // ضمان وجود المشرف العام HIMA
  ensureSuperAdminHima(ss);

  applyNativeConditionalFormattingV2(ss);
  ss.getSheets().forEach(s => s.setRightToLeft(true));

  Logger.log('========================================================================');
  Logger.log('✔ تم تجهيز جدول نظام إدارة المجالس القرآنية بنجاح!');
  Logger.log('بيانات المشرف العام الأولية:');
  Logger.log('- اسم المستخدم: HIMA');
  Logger.log('- كلمة المرور المؤقتة: 0000 (يجب تغييرها إجبارياً عند أول تسجيل دخول)');
  Logger.log('الخطوة التالية:');
  Logger.log('Deploy (نشر) -> New deployment (نشر جديد) -> Web app:');
  Logger.log('- Execute as: Me');
  Logger.log('- Who has access: Anyone');
  Logger.log('انسخ الرابط المنتهي بـ /exec وضعه في ملف js/config.js');
  Logger.log('========================================================================');
}

function migrate() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const auditSheet = createOrGetSheetV2(ss, SHEET_NAMES.AUDIT_LOG);
  setupAuditLogSheet(auditSheet);

  createOrGetSheetV2(ss, SHEET_NAMES.SETTINGS);

  const mSheet = ss.getSheetByName(SHEET_NAMES.MAJALIS);
  if (mSheet && mSheet.getLastRow() > 0) {
    const lastCol = Math.max(16, mSheet.getLastColumn());
    const headerRow = mSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    if (!headerRow[14]) mSheet.getRange(1, 15).setValue('محذوف في');
    if (!headerRow[15]) mSheet.getRange(1, 16).setValue('المشرفون المسؤولون');
    styleHeaderV2(mSheet, 16);
  }

  setup();
  Logger.log('✔ تمت الترقية والهجرة بنجاح! تمت إضافة سجل التدقيق وسلة المحذوفات بأمان.');
}

function resetSuperAdmin() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = createOrGetSheetV2(ss, SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();

  const initPass = PropertiesService.getScriptProperties().getProperty('INITIAL_ADMIN_PASSWORD') || '0000';
  const salt = generateRandomSalt(16);
  const hash = hashPassword(initPass, salt);

  let rowIdx = -1;
  for (let i = 1; i < data.length; i++) {
    if (data[i][2] && String(data[i][2]).toLowerCase() === 'hima') {
      rowIdx = i;
      break;
    }
  }

  if (rowIdx !== -1) {
    sheet.getRange(rowIdx + 1, 4).setValue('super_admin');
    sheet.getRange(rowIdx + 1, 5).setValue(JSON.stringify(['*']));
    sheet.getRange(rowIdx + 1, 6).setValue(JSON.stringify({ all: true }));
    sheet.getRange(rowIdx + 1, 7).setValue('نشط');
    sheet.getRange(rowIdx + 1, 8).setValue(salt);
    sheet.getRange(rowIdx + 1, 9).setValue(hash);
    sheet.getRange(rowIdx + 1, 10).setValue('نعم');
    revokeAllUserSessions(ss, data[rowIdx][0]);
  } else {
    sheet.appendRow([
      'user_super_hima',
      'المشرف العام (HIMA)',
      'hima',
      'super_admin',
      JSON.stringify(['*']),
      JSON.stringify({ all: true }),
      'نشط',
      salt,
      hash,
      'نعم',
      '',
      new Date().toISOString()
    ]);
  }

  Logger.log('✔ تم إعادة تعيين المشرف العام: HIMA / 0000 (يجب التغيير عند الدخول)');
}

function ensureSuperAdminHima(ss) {
  const sheet = createOrGetSheetV2(ss, SHEET_NAMES.USERS);
  const data = sheet.getDataRange().getValues();
  const exists = data.some((r, i) => i > 0 && String(r[2]).toLowerCase() === 'hima');

  if (!exists) {
    const initPass = PropertiesService.getScriptProperties().getProperty('INITIAL_ADMIN_PASSWORD') || '0000';
    const salt = generateRandomSalt(16);
    const hash = hashPassword(initPass, salt);
    sheet.appendRow([
      'user_super_hima',
      'المشرف العام (HIMA)',
      'hima',
      'super_admin',
      JSON.stringify(['*']),
      JSON.stringify({ all: true }),
      'نشط',
      salt,
      hash,
      'نعم', // mustChangePassword = true
      '',
      new Date().toISOString()
    ]);
  }
}

// ==================== تخطيط وتنسيق الأوراق ====================

function setupUsersSheet(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف', 'الاسم', 'اسم المستخدم', 'الدور', 'المجالس المسموحة', 'الصلاحيات', 'الحالة', 'ملح التشفير (Salt)', 'بصمة كلمة المرور', 'يجب تغيير كلمة المرور', 'آخر دخول', 'تاريخ الإنشاء'];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupLoginSessionsSheet(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['رمز الجلسة (Token)', 'معرّف المستخدم', 'اسم المستخدم', 'الدور', 'تاريخ الانتهاء', 'تاريخ الإنشاء'];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupLoginLogSheet(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف', 'التاريخ والوقت', 'اسم المستخدم', 'الاسم', 'الحالة', 'تفاصيل'];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupMajalisSheet(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف','الاسم','اللون','الأيقونة','وقت البدء الافتراضي','حد التأخر (دقيقة)','الحالة','تاريخ الإنشاء','آخر تعديل','رمز المشاهدة','المشاركة مفعّلة','مستوى الخصوصية','الأقسام المرئية','الظهور','محذوف في','المشرفون المسؤولون'];
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupAuditLogSheet(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['التاريخ والوقت','اسم المستخدم','نوع العملية','اسم المجلس والمعرف','التفاصيل والإحصائيات','الحالة'];
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupMembersSheetV2(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف','معرّف المجلس','الاسم','الحالة','الهاتف','ملاحظة','تاريخ الإضافة','آخر تعديل','الرمز الشخصي'];
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupSessionsSheetV2(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف','معرّف المجلس','التاريخ الميلادي','التاريخ الهجري','اليوم','وقت البدء','العنوان','يوم عطلة','الحالة','نوع الجلسة','سبب الإلغاء','تاريخ الإنشاء','آخر تعديل'];
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupAttendanceSheetV2(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف','معرّف المجلس','معرّف الجلسة','التاريخ','اليوم','معرّف العضو','اسم العضو','الحالة','وقت الوصول','دقائق التأخر','نوع الغياب','ملاحظة','آخر تعديل','الكاتب'];
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function setupScheduleSheet(sheet) {
  if (sheet.getLastRow() > 0) return;
  const headers = ['المعرّف','معرّف المجلس','يوم الأسبوع (0-6)','وقت البدء','العنوان','من تاريخ','إلى تاريخ','نشط','تاريخ الإنشاء'];
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  styleHeaderV2(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function styleHeaderV2(sheet, colCount) {
  sheet.getRange(1, 1, 1, colCount).setBackground(HEADER_BG).setFontColor(HEADER_FG).setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.setRowHeight(1, 38);
}

function applyNativeConditionalFormattingV2(ss) {
  const attSheet = ss.getSheetByName(SHEET_NAMES.ATTENDANCE);
  if (attSheet) {
    const range = attSheet.getRange('H2:H1000');
    const rules = ['حاضر','متأخر','غائب'].map(status =>
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(status).setBackground(STATUS_COLORS[status].bg).setFontColor(STATUS_COLORS[status].fg).setRanges([range]).build()
    );
    attSheet.setConditionalFormatRules(rules);
  }
}
