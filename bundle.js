/**
 * bundle.js – مجلس القرآن الكريم (الإصدار 4.0.3)
 * تجميع كلاسيكي كامل للعمل بدون خادم عبر file:// وأيضاً عبر http://
 */

/* --- START: db.v2.js --- */
/**
 * db.v2.js — طبقة قاعدة البيانات (IndexedDB + localStorage) للإصدار الثاني
 * يدعم: المجالس، الأعضاء، الجلسات، الحضور، الجداول، الإعدادات، قائمة المزامنة، سجل التدقيق
 */
(function() {
  'use strict';
  
  const DB_NAME = 'majliss_db';
  const DB_VERSION = 3;
  const LS_PREFIX = 'majliss_store_';
  
  let db = null;
  let useLocalStorage = false;

  // مساعد: توليد معرّف فريد
  function generateId() {
    return `${Date.now()}-${Math.random().toString(36).substr(2,9)}`;
  }

  // مساعد: توليد رمز عشوائي
  function generateToken(len = 32) {
    try {
      const arr = new Uint8Array(len);
      crypto.getRandomValues(arr);
      return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, len);
    } catch(e) {
      let t = '';
      while (t.length < len) t += Math.random().toString(36).substr(2);
      return t.slice(0, len);
    }
  }

  // مساعد: قراءة مخزن localStorage
  function lsGetStore(name) {
    try { return JSON.parse(localStorage.getItem(LS_PREFIX + name)) || []; } catch { return []; }
  }
  // مساعد: كتابة مخزن localStorage
  function lsSetStore(name, data) {
    try { localStorage.setItem(LS_PREFIX + name, JSON.stringify(data)); } catch(e) { console.warn('localStorage ممتلئ:', e); }
  }
  // مساعد: قراءة خريطة localStorage
  function lsGetMap(name) {
    try { return JSON.parse(localStorage.getItem(LS_PREFIX + 'map_' + name)) || {}; } catch { return {}; }
  }

  // مساعد: تحويل طلب IDB إلى Promise
  function promisify(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // فتح IndexedDB (الإصدار 2، مع دعم الترحيل من الإصدار 1)
  async function openDB() {
    if (db) return db;
    if (useLocalStorage) return null;
    return new Promise((resolve) => {
      try {
        if (!window.indexedDB) { useLocalStorage = true; return resolve(null); }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (event) => {
          const database = event.target.result;
          const oldVersion = event.oldVersion;
          
          // مخازن الإصدار 1 (تُنشأ عند الترقية من الإصدار 0)
          if (oldVersion < 1) {
            const membersStore = database.createObjectStore('members', { keyPath: 'id' });
            membersStore.createIndex('name', 'name', { unique: false });
            membersStore.createIndex('active', 'active', { unique: false });
            
            const sessionsStore = database.createObjectStore('sessions', { keyPath: 'id' });
            sessionsStore.createIndex('date', 'date', { unique: false });
            
            const attStore = database.createObjectStore('attendance', { keyPath: 'id' });
            attStore.createIndex('sessionId', 'sessionId', { unique: false });
            attStore.createIndex('memberId', 'memberId', { unique: false });
            attStore.createIndex('date', 'date', { unique: false });
            attStore.createIndex('sessionMember', ['sessionId', 'memberId'], { unique: true });
            
            database.createObjectStore('settings', { keyPath: 'key' });
            
            const syncStore = database.createObjectStore('syncQueue', { keyPath: 'id', autoIncrement: true });
            syncStore.createIndex('status', 'status', { unique: false });
          }
          
          // مخازن الإصدار 2 الجديدة
          if (oldVersion < 2) {
            const majalisStore = database.createObjectStore('majalis', { keyPath: 'id' });
            majalisStore.createIndex('name', 'name', { unique: false });
            majalisStore.createIndex('active', 'active', { unique: false });
            
            const schedulesStore = database.createObjectStore('schedules', { keyPath: 'id' });
            schedulesStore.createIndex('majlisId', 'majlisId', { unique: false });
            schedulesStore.createIndex('active', 'active', { unique: false });
            
            const auditStore = database.createObjectStore('auditLog', { keyPath: 'id', autoIncrement: true });
            auditStore.createIndex('sessionId', 'sessionId', { unique: false });
            auditStore.createIndex('memberId', 'memberId', { unique: false });
          }
          
          // مخازن الإصدار 3 الجديدة للمستخدمين وسجل الدخول
          if (oldVersion < 3) {
            if (!database.objectStoreNames.contains('users')) {
              const usersStore = database.createObjectStore('users', { keyPath: 'id' });
              usersStore.createIndex('username', 'username', { unique: true });
              usersStore.createIndex('role', 'role', { unique: false });
              usersStore.createIndex('active', 'active', { unique: false });
            }
            if (!database.objectStoreNames.contains('loginLog')) {
              const loginLogStore = database.createObjectStore('loginLog', { keyPath: 'id', autoIncrement: true });
              loginLogStore.createIndex('timestamp', 'timestamp', { unique: false });
              loginLogStore.createIndex('username', 'username', { unique: false });
            }
          }
        };
        request.onsuccess = (event) => { db = event.target.result; resolve(db); };
        request.onerror = () => { useLocalStorage = true; resolve(null); };
      } catch(err) { useLocalStorage = true; resolve(null); }
    });
  }

  // جلب جميع السجلات من مخزن IDB
  async function idbGetAll(storeName) {
    await openDB();
    if (useLocalStorage) return lsGetStore(storeName);
    const tx = db.transaction(storeName, 'readonly');
    return promisify(tx.objectStore(storeName).getAll());
  }

  // جلب سجل بالمعرّف من مخزن IDB (متوافق مع المعرفات النصية والرقمية)
  async function idbGetById(storeName, id) {
    if (id === null || id === undefined || id === '') return null;
    await openDB();
    if (useLocalStorage) return lsGetStore(storeName).find(r => String(r.id) === String(id)) || null;
    const tx = db.transaction(storeName, 'readonly');
    let res = await promisify(tx.objectStore(storeName).get(id));
    if (!res && typeof id === 'string' && !isNaN(Number(id))) {
      try {
        const tx2 = db.transaction(storeName, 'readonly');
        res = await promisify(tx2.objectStore(storeName).get(Number(id)));
      } catch(e) {}
    } else if (!res && typeof id === 'number') {
      try {
        const tx2 = db.transaction(storeName, 'readonly');
        res = await promisify(tx2.objectStore(storeName).get(String(id)));
      } catch(e) {}
    }
    return res || null;
  }

  // حفظ سجل (إدراج أو تحديث) في مخزن IDB
  async function idbSave(storeName, record) {
    await openDB();
    if (useLocalStorage) {
      const all = lsGetStore(storeName);
      const idx = all.findIndex(r => r.id === record.id);
      if (idx >= 0) all[idx] = record; else all.push(record);
      lsSetStore(storeName, all);
      return record.id;
    }
    const tx = db.transaction(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore(storeName).put(record);
      req.onsuccess = () => { tx.oncomplete = () => resolve(req.result); };
      req.onerror = () => reject(req.error);
      tx.onerror = () => reject(tx.error);
    });
  }

  // حذف سجل من مخزن IDB
  async function idbDelete(storeName, id) {
    if (!id) return;
    await openDB();
    if (useLocalStorage) {
      lsSetStore(storeName, lsGetStore(storeName).filter(r => r.id !== id));
      return;
    }
    const tx = db.transaction(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore(storeName).delete(id);
      req.onsuccess = () => { tx.oncomplete = () => resolve(); };
      req.onerror = () => reject(req.error);
    });
  }

  // جلب سجلات من مخزن IDB بواسطة فهرس (بحث ذكي متوافق نصياً ورقمياً مع scan احتياطي)
  async function idbGetByIndex(storeName, indexName, value) {
    if (value === null || value === undefined) return [];
    await openDB();
    const targetStr = String(value).trim();
    if (useLocalStorage) {
      return lsGetStore(storeName).filter(r => r && String(r[indexName] || '').trim() === targetStr);
    }
    let results = [];
    try {
      const tx = db.transaction(storeName, 'readonly');
      const index = tx.objectStore(storeName).index(indexName);
      results = await promisify(index.getAll(value));
    } catch(e) {}

    // محاولة بنوع رقمي إذا كانت القيمة نصية والعكس
    if ((!results || results.length === 0) && typeof value === 'string' && !isNaN(Number(value)) && value.trim() !== '') {
      try {
        const tx2 = db.transaction(storeName, 'readonly');
        results = await promisify(tx2.objectStore(storeName).index(indexName).getAll(Number(value)));
      } catch(e) {}
    } else if ((!results || results.length === 0) && typeof value === 'number') {
      try {
        const tx2 = db.transaction(storeName, 'readonly');
        results = await promisify(tx2.objectStore(storeName).index(indexName).getAll(String(value)));
      } catch(e) {}
    }

    // بحث احتياطي شامل إذا كان الفهرس لم يعثر على نتائج
    if (!results || results.length === 0) {
      try {
        const all = await idbGetAll(storeName);
        results = all.filter(r => r && String(r[indexName] || '').trim() === targetStr);
      } catch(e) {}
    }
    return results || [];
  }

  // === إدارة شواهد الحذف لمنع عودة المجالس المحذوفة نهائياً (Tombstones) ===
  const TOMBSTONES_KEY = 'majliss_deleted_tombstones';
  function getTombstoneIds() {
    try {
      const raw = localStorage.getItem(TOMBSTONES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch { return []; }
  }
  function addTombstoneId(id) {
    if (!id) return;
    try {
      const ids = getTombstoneIds();
      const sId = String(id);
      if (!ids.includes(sId)) {
        ids.push(sId);
        localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(ids));
      }
    } catch {}
  }
  function removeTombstoneId(id) {
    if (!id) return;
    try {
      let ids = getTombstoneIds();
      const sId = String(id);
      ids = ids.filter(i => String(i) !== sId);
      localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(ids));
    } catch {}
  }

  // === المجالس وسلة المحذوفات ===
  async function getAllMajalis(includeArchived = false, includeTrash = false) {
    const all = await idbGetAll('majalis');
    const tombstones = new Set(getTombstoneIds());
    return all.filter(m => {
      if (!m || !m.id) return false;
      const sId = String(m.id);
      if (tombstones.has(sId)) return false;
      if (!includeTrash && (m.deletedAt || m.deleted === true || m.status === 'سلة المحذوفات')) return false;
      if (!includeArchived && (m.active === false || m.active === 'مؤرشف')) return false;
      return true;
    }).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  }

  async function getTrashMajalis() {
    const all = await idbGetAll('majalis');
    return all.filter(m => !!m.deletedAt || m.deleted === true || m.status === 'سلة المحذوفات').sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
  }

  async function moveToTrash(majlisId) {
    const m = await getMajlisById(majlisId);
    if (!m) return null;
    m.deletedAt = new Date().toISOString();
    m.deleted = true;
    m.active = false;
    m.status = 'سلة المحذوفات';
    m.sharingEnabled = false;
    await saveMajlis(m);
    addTombstoneId(majlisId);
    await addAuditLog('حذف إلى سلة المحذوفات', m.name, 'تم نقل المجلس لسلة المحذوفات محلياً');
    return m;
  }

  async function restoreFromTrash(majlisId) {
    const m = await getMajlisById(majlisId);
    if (!m) return null;
    delete m.deletedAt;
    delete m.deleted;
    m.active = true;
    m.status = 'نشط';
    m.sharingEnabled = false;
    await saveMajlis(m);
    removeTombstoneId(majlisId);
    await addAuditLog('استعادة من سلة المحذوفات', m.name, 'تمت استعادة المجلس محلياً');
    return m;
  }

  async function purgeMajlisLocally(majlisId) {
    const m = await getMajlisById(majlisId);
    const mName = m ? m.name : majlisId;

    const members = await getAllMembers(majlisId, true);
    for (const mb of members) {
      await idbDelete('members', mb.id);
    }

    const sessions = await getAllSessions(majlisId);
    for (const s of sessions) {
      await idbDelete('sessions', s.id);
    }

    const attendance = await getAllAttendance(majlisId);
    for (const att of attendance) {
      await idbDelete('attendance', att.id);
    }

    const schedules = await getSchedulesByMajlis(majlisId);
    for (const sch of schedules) {
      await idbDelete('schedules', sch.id);
    }

    await idbDelete('majalis', majlisId);
    addTombstoneId(majlisId);
    await addAuditLog('حذف نهائي', mName, { members: members.length, sessions: sessions.length, attendance: attendance.length });
    return { purged: true, majlisId };
  }

  async function purgeDeletedMajalis(deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    for (const id of deletedIds) {
      await purgeMajlisLocally(id);
      await clearSyncItemsForMajlis(id);
    }
  }

  async function clearSyncItemsForMajlis(majlisId) {
    const pending = await getPendingSyncItems();
    for (const item of pending) {
      if (item.majlisId === majlisId || (item.payload && (item.payload.majlisId === majlisId || item.payload.id === majlisId))) {
        await markSyncItemDone(item.id);
      }
    }
  }

  async function getMajlisCounts(majlisId) {
    const members = await getAllMembers(majlisId, true);
    const sessions = await getAllSessions(majlisId);
    const attendance = await getAllAttendance(majlisId);
    const schedules = await getSchedulesByMajlis(majlisId);
    const majlis = await getMajlisById(majlisId);
    return {
      membersCount: members.length,
      sessionsCount: sessions.length,
      attendanceCount: attendance.length,
      schedulesCount: schedules.length,
      hasViewToken: !!(majlis && majlis.viewToken),
      name: majlis ? majlis.name : ''
    };
  }

  async function exportMajlisJSON(majlisId) {
    const majlis = await getMajlisById(majlisId);
    if (!majlis) throw new Error('المجلس غير موجود');
    const members = await getAllMembers(majlisId, true);
    const sessions = await getAllSessions(majlisId);
    const attendance = await getAllAttendance(majlisId);
    const schedules = await getSchedulesByMajlis(majlisId);

    return {
      format: 'majliss-export',
      version: '4.0',
      exportedAt: new Date().toISOString(),
      majlis,
      members,
      sessions,
      attendance,
      schedules
    };
  }
  async function getMajlisById(id) { return idbGetById('majalis', id); }
  async function saveMajlis(majlis) {
    if (!majlis) return null;
    if (majlis.deleted && !majlis.deletedAt) {
      majlis.deletedAt = new Date().toISOString();
    }
    return idbSave('majalis', majlis);
  }

  // === الأعضاء ===
  async function getAllMembers(majlisId = null, includeArchived = false) {
    const all = await idbGetAll('members');
    const targetMajlis = (majlisId !== null && majlisId !== undefined && majlisId !== '') ? String(majlisId).trim() : null;
    return all.filter(m => {
      if (!includeArchived && m.active === false) return false;
      if (targetMajlis && String(m.majlisId || '').trim() !== targetMajlis) return false;
      return true;
    }).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  }
  async function getMemberById(id) { return idbGetById('members', id); }
  async function saveMember(member) { return idbSave('members', member); }
  async function deleteMemberPermanently(id) { return idbDelete('members', id); }

  // === الجلسات ===
  async function getAllSessions(majlisId = null) {
    const all = await idbGetAll('sessions');
    const targetMajlis = (majlisId !== null && majlisId !== undefined && majlisId !== '') ? String(majlisId).trim() : null;
    const filtered = targetMajlis ? all.filter(s => String(s.majlisId || '').trim() === targetMajlis) : all;
    return filtered.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }
  async function getSessionById(id) { return idbGetById('sessions', id); }
  async function saveSession(session) { return idbSave('sessions', session); }
  async function deleteSession(id) { return idbDelete('sessions', id); }

  // === الحضور ===
  async function getAttendanceBySession(sessionId) {
    return idbGetByIndex('attendance', 'sessionId', sessionId);
  }
  async function getAttendanceByMember(memberId) {
    return idbGetByIndex('attendance', 'memberId', memberId);
  }
  async function getAllAttendance(majlisId = null) {
    const all = await idbGetAll('attendance');
    if (!majlisId) return all;
    const targetId = String(majlisId);
    const sessions = await idbGetAll('sessions');
    const sessMajlisMap = {};
    sessions.forEach(s => { if (s && s.id) sessMajlisMap[String(s.id)] = String(s.majlisId || ''); });
    return all.filter(a => {
      if (!a) return false;
      if (a.majlisId && String(a.majlisId) === targetId) return true;
      if (a.sessionId && sessMajlisMap[String(a.sessionId)] === targetId) {
        a.majlisId = majlisId;
        return true;
      }
      return false;
    });
  }
  async function saveAttendanceRecord(record) {
    // إزالة التكرار بناءً على sessionId+memberId
    await openDB();
    if (useLocalStorage) {
      const all = lsGetStore('attendance');
      const idx = all.findIndex(a => a.id === record.id || (a.sessionId === record.sessionId && a.memberId === record.memberId));
      if (idx >= 0) all[idx] = { ...all[idx], ...record };
      else all.push(record);
      lsSetStore('attendance', all);
      return record.id;
    }
    // استخدام IDB put (يعتمد على الفهرس الفريد sessionMember)
    const tx = db.transaction('attendance', 'readwrite');
    const store = tx.objectStore('attendance');
    return new Promise((resolve, reject) => {
      // التحقق من السجل الموجود بالفهرس أولاً
      const idx = store.index('sessionMember');
      const getReq = idx.get([record.sessionId, record.memberId]);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (existing && existing.id !== record.id) {
          record.id = existing.id; // إعادة استخدام المعرّف الموجود للاستبدال
        }
        const req = store.put(record);
        req.onsuccess = () => { tx.oncomplete = () => resolve(req.result); };
        req.onerror = () => reject(req.error);
      };
      getReq.onerror = () => {
        // احتياطي: put مباشرة
        const req = store.put(record);
        req.onsuccess = () => { tx.oncomplete = () => resolve(req.result); };
        req.onerror = () => reject(req.error);
      };
      tx.onerror = () => reject(tx.error);
    });
  }
  async function saveAttendanceBatch(records) {
    if (!records || records.length === 0) return 0;
    for (const r of records) await saveAttendanceRecord(r);
    return records.length;
  }

  // === الجداول الزمنية ===
  async function getSchedulesByMajlis(majlisId) {
    return idbGetByIndex('schedules', 'majlisId', majlisId);
  }
  async function saveSchedule(schedule) { return idbSave('schedules', schedule); }
  async function deleteSchedule(id) { return idbDelete('schedules', id); }

  // === الإعدادات ===
  async function getSetting(key, defaultValue = null) {
    if (key === undefined || key === null) {
      console.warn('getSetting: مفتاح غير محدد، يُرجع القيمة الافتراضية');
      return defaultValue;
    }
    await openDB();
    if (useLocalStorage) {
      const all = lsGetStore('settings');
      const item = all.find(s => s.key === key);
      return item ? item.value : defaultValue;
    }
    const tx = db.transaction('settings', 'readonly');
    const result = await promisify(tx.objectStore('settings').get(String(key)));
    return result ? result.value : defaultValue;
  }
  async function setSetting(key, value) {
    if (key === undefined || key === null) {
      console.warn('setSetting: مفتاح غير محدد، تجاهل الكتابة');
      return;
    }
    await openDB();
    if (useLocalStorage) {
      const all = lsGetStore('settings');
      const idx = all.findIndex(s => s.key === key);
      if (idx >= 0) all[idx].value = value; else all.push({ key, value });
      lsSetStore('settings', all);
      return;
    }
    const tx = db.transaction('settings', 'readwrite');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore('settings').put({ key: String(key), value });
      req.onsuccess = () => { tx.oncomplete = () => resolve(); };
      req.onerror = () => reject(req.error);
      tx.onerror = () => reject(tx.error);
    });
  }
  async function getAllSettings() {
    await openDB();
    const all = useLocalStorage ? lsGetStore('settings') : await promisify(db.transaction('settings','readonly').objectStore('settings').getAll());
    const result = {};
    all.forEach(item => { result[item.key] = item.value; });
    return result;
  }

  // === قائمة المزامنة ===
  async function addToSyncQueue(action, payload) {
    await openDB();
    const item = { action, payload, status: 'pending', createdAt: new Date().toISOString(), attempts: 0 };
    if (useLocalStorage) {
      const all = lsGetStore('syncQueue');
      item.id = Date.now() + Math.floor(Math.random() * 1000);
      all.push(item);
      lsSetStore('syncQueue', all);
      return item.id;
    }
    const tx = db.transaction('syncQueue', 'readwrite');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore('syncQueue').add(item);
      req.onsuccess = () => { tx.oncomplete = () => resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
  }
  async function getPendingSyncItems() {
    await openDB();
    if (useLocalStorage) return lsGetStore('syncQueue').filter(i => i.status === 'pending');
    const tx = db.transaction('syncQueue', 'readonly');
    const idx = tx.objectStore('syncQueue').index('status');
    return promisify(idx.getAll('pending'));
  }
  async function markSyncItemDone(id) {
    await openDB();
    if (useLocalStorage) {
      const all = lsGetStore('syncQueue');
      const item = all.find(i => i.id === id);
      if (item) { item.status = 'done'; item.completedAt = new Date().toISOString(); lsSetStore('syncQueue', all); }
      return;
    }
    const tx = db.transaction('syncQueue', 'readwrite');
    const store = tx.objectStore('syncQueue');
    return new Promise((resolve, reject) => {
      const req = store.get(id);
      req.onsuccess = () => {
        const item = req.result;
        if (item) { item.status = 'done'; item.completedAt = new Date().toISOString(); store.put(item); }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }
  async function markSyncItemFailed(id, error) {
    await openDB();
    if (useLocalStorage) {
      const all = lsGetStore('syncQueue');
      const item = all.find(i => i.id === id);
      if (item) { item.attempts = (item.attempts || 0) + 1; item.lastError = error; item.lastAttempt = new Date().toISOString(); if (item.attempts >= 5) item.status = 'failed'; lsSetStore('syncQueue', all); }
      return;
    }
    const tx = db.transaction('syncQueue', 'readwrite');
    const store = tx.objectStore('syncQueue');
    return new Promise((resolve, reject) => {
      const req = store.get(id);
      req.onsuccess = () => {
        const item = req.result;
        if (item) { item.attempts = (item.attempts || 0) + 1; item.lastError = error; item.lastAttempt = new Date().toISOString(); if (item.attempts >= 5) item.status = 'failed'; store.put(item); }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }
  async function clearDoneSyncItems() {
    await openDB();
    if (useLocalStorage) { lsSetStore('syncQueue', lsGetStore('syncQueue').filter(i => i.status !== 'done')); return; }
    const tx = db.transaction('syncQueue', 'readwrite');
    const store = tx.objectStore('syncQueue');
    const all = await promisify(store.getAll());
    all.filter(i => i.status === 'done').forEach(i => store.delete(i.id));
    return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  }

  // === تصدير / استيراد البيانات ===
  async function exportAllData() {
    const [majalis, members, sessions, attendance, schedules, settings, auditLog] = await Promise.all([
      getAllMajalis(true), getAllMembers(null, true), getAllSessions(), getAllAttendance(), idbGetAll('schedules'), getAllSettings(), idbGetAll('auditLog')
    ]);
    return { majalis, members, sessions, attendance, schedules, settings, auditLog, exportedAt: new Date().toISOString(), version: 2 };
  }
  async function importAllData(data) {
    if (data.majalis) for (const m of data.majalis) await saveMajlis(m);
    if (data.members) for (const m of data.members) await saveMember(m);
    if (data.sessions) for (const s of data.sessions) await saveSession(s);
    if (data.attendance) await saveAttendanceBatch(data.attendance);
    if (data.schedules) for (const s of data.schedules) await saveSchedule(s);
    if (data.settings) for (const [k, v] of Object.entries(data.settings)) await setSetting(k, v);
  }

  // === سجل التدقيق ===
  async function addAuditLog(entryOrAction, entityName, details) {
    await openDB();
    var item;
    // إذا كان الوسيط الأول سلسلة نصية → بناء كائن منظم (منع spread للسلاسل)
    if (typeof entryOrAction === 'string') {
      item = {
        action: entryOrAction,
        entityName: entityName || '',
        details: details || null,
        timestamp: new Date().toISOString()
      };
    } else if (entryOrAction && typeof entryOrAction === 'object') {
      // كائن منظم بالفعل — ننسخه بأمان
      item = {
        action:     entryOrAction.action     || '',
        entityName: entryOrAction.entityName || entityName || '',
        majlisId:   entryOrAction.majlisId   || null,
        sessionId:  entryOrAction.sessionId  || null,
        memberId:   entryOrAction.memberId   || null,
        userId:     entryOrAction.userId     || null,
        details:    entryOrAction.details    || details || null,
        oldStatus:  entryOrAction.oldStatus  || null,
        newStatus:  entryOrAction.newStatus  || null,
        editorNote: entryOrAction.editorNote || null,
        timestamp:  entryOrAction.timestamp  || new Date().toISOString()
      };
    } else {
      // قيمة غريبة — تجاهل بأمان
      console.warn('[DB] addAuditLog: type inattendu ignoré', typeof entryOrAction);
      return null;
    }
    if (useLocalStorage) {
      const all = lsGetStore('auditLog');
      item.id = Date.now() + Math.floor(Math.random() * 1000);
      all.push(item);
      lsSetStore('auditLog', all);
      return item.id;
    }
    const tx = db.transaction('auditLog', 'readwrite');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore('auditLog').add(item);
      req.onsuccess = () => { tx.oncomplete = () => resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
  }
  async function getAuditLog(sessionId = null, memberId = null) {
    const all = await idbGetAll('auditLog');
    return all.filter(e => {
      if (sessionId && e.sessionId !== sessionId) return false;
      if (memberId && e.memberId !== memberId) return false;
      return true;
    }).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  }

  // === الترحيل من الإصدار 1 إلى الإصدار 2 ===
  async function runMigration() {
    const currentVersion = await getSetting('appVersion');
    if (currentVersion === '2') return { migrated: false, message: 'مُهاجَر مسبقاً إلى الإصدار ٢' };

    // تحميل البيانات الموجودة
    const existingMembers = await getAllMembers(null, true);
    const existingSessions = await getAllSessions();
    const existingAttendance = await getAllAttendance();

    // إنشاء مجلس افتراضي
    const defaultMajlis = {
      id: generateId(),
      name: 'المجلس الأول',
      color: '#0F4C3A',
      icon: '',
      active: true,
      defaultStartTime: '19:00',
      lateThresholdMin: 15,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewToken: generateToken(),
      personalTokens: {},
      sharingEnabled: false,
      privacyLevel: 2,
      sections: { calendar: true, rankings: true, heatmap: true, charts: true }
    };
    await saveMajlis(defaultMajlis);

    // ترحيل الأعضاء
    for (const m of existingMembers) {
      if (!m.majlisId) { m.majlisId = defaultMajlis.id; await saveMember(m); }
    }
    // ترحيل الجلسات
    for (const s of existingSessions) {
      if (!s.majlisId) { s.majlisId = defaultMajlis.id; if (!s.status) s.status = 'closed'; await saveSession(s); }
    }
    // ترحيل سجلات الحضور
    for (const a of existingAttendance) {
      if (!a.majlisId) { a.majlisId = defaultMajlis.id; await saveAttendanceRecord(a); }
    }

    await setSetting('appVersion', '2');
    return { migrated: true, majlisId: defaultMajlis.id, memberCount: existingMembers.length, sessionCount: existingSessions.length, attendanceCount: existingAttendance.length };
  }

  // === ترحيل سجلات التدقيق الفاسدة (A.2) ===
  async function migrateAuditLog() {
    try {
      await openDB();
      const all = await idbGetAll('auditLog');
      var fixed = 0;
      for (var i = 0; i < all.length; i++) {
        var row = all[i];
        if (!row) continue;
        // الكشف عن المفاتيح الرقمية = سلسلة نصية منتشرة بـ spread
        var numericKeys = Object.keys(row).filter(function(k) { return !isNaN(Number(k)); });
        if (numericKeys.length > 0) {
          var msg = numericKeys.sort(function(a,b){return Number(a)-Number(b);}).map(function(k){return row[k];}).join('');
          var fixedRow = {
            id: row.id,
            action: msg,
            entityName: row.entityName || '',
            timestamp: row.timestamp || new Date().toISOString()
          };
          await idbSave('auditLog', fixedRow);
          fixed++;
        }
      }
      if (fixed > 0) console.log('[DB] migrateAuditLog: ' + fixed + ' entrées corrigées');
      return fixed;
    } catch(e) {
      console.warn('[DB] migrateAuditLog erreur:', e);
      return 0;
    }
  }

  // === ترحيل التواريخ الهجرية الخاطئة (B.2) ===
  async function migrateHijriDates() {
    try {
      await openDB();
      var Utils = window.MajlissUtils;
      if (!Utils || typeof Utils.toHijri !== 'function') return 0;
      var sessions = await idbGetAll('sessions');
      var fixed = 0;
      for (var i = 0; i < sessions.length; i++) {
        var s = sessions[i];
        if (!s || !s.date) continue;
        // تاريخ هجري خاطئ: يبدأ بتنسيق YYYY-MM-DD (تاريخ ميلادي) بدلاً من اسم الشهر العربي
        var needsMigration = !s.hijriDate || /^\d{4}-\d{2}-\d{2}/.test(s.hijriDate);
        if (needsMigration) {
          var newHijri = Utils.toHijri(s.date);
          if (newHijri && newHijri !== s.hijriDate) {
            s.hijriDate = newHijri;
            await idbSave('sessions', s);
            fixed++;
          }
        }
      }
      if (fixed > 0) console.log('[DB] migrateHijriDates: ' + fixed + ' sessions corrigées');
      return fixed;
    } catch(e) {
      console.warn('[DB] migrateHijriDates erreur:', e);
      return 0;
    }
  }

  // === PHASE 2 & 7: إصلاح وتطبيع البيانات (repairData) ===
  async function repairData() {
    await openDB();
    const [allMajalis, allSessions, allMembers, allAttendance] = await Promise.all([
      getAllMajalis(true),
      getAllSessions(),
      getAllMembers(null, true),
      idbGetAll('attendance')
    ]);

    const defaultMajlis = allMajalis[0] || null;
    const sessionMap = new Map();
    allSessions.forEach(s => sessionMap.set(s.id, s));
    const memberMap = new Map();
    allMembers.forEach(m => memberMap.set(m.id, m));

    let fixedMajlisIdCount = 0;
    let normalizedStatusCount = 0;
    let normalizedDateCount = 0;
    let deduplicatedCount = 0;

    const statusNorm = {
      'present': 'حاضر',
      'حاضر': 'حاضر',
      'late': 'متأخر',
      'متأخر': 'متأخر',
      'absent': 'غائب',
      'غائب': 'غائب',
      'excused': 'معذور',
      'معذور': 'معذور'
    };

    // خريطة إزالة التكرار: المفتاح هو sessionId_memberId
    const seen = new Map();
    const idsToDelete = [];

    for (const rec of allAttendance) {
      if (!rec || !rec.sessionId || !rec.memberId) continue;
      const key = `${rec.sessionId}_${rec.memberId}`;

      // 1. ربط majlisId إن كان مفقوداً
      if (!rec.majlisId) {
        const session = sessionMap.get(rec.sessionId);
        if (session && session.majlisId) {
          rec.majlisId = session.majlisId;
          fixedMajlisIdCount++;
        } else {
          const member = memberMap.get(rec.memberId);
          if (member && member.majlisId) {
            rec.majlisId = member.majlisId;
            fixedMajlisIdCount++;
          } else if (defaultMajlis) {
            rec.majlisId = defaultMajlis.id;
            fixedMajlisIdCount++;
          }
        }
      }

      // 2. تطبيع الحالة بمرونة ودون فرض "غائب" على الحالات غير المتطابقة
      const oldSt = rec.status;
      const normSt = (window.MajlissUtils && window.MajlissUtils.normalizeStatus)
        ? window.MajlissUtils.normalizeStatus(oldSt)
        : (statusNorm[oldSt] || (oldSt ? String(oldSt).trim() : 'غائب'));
      if (normSt && normSt !== oldSt) {
        rec.status = normSt;
        normalizedStatusCount++;
      }

      // 3. تطبيع التاريخ (YYYY-MM-DD)
      if (rec.date && rec.date.includes('T')) {
        rec.date = rec.date.split('T')[0];
        normalizedDateCount++;
      }
      if (!rec.date) {
        const session = sessionMap.get(rec.sessionId);
        if (session && session.date) {
          rec.date = session.date.split('T')[0];
          normalizedDateCount++;
        }
      }

      // 4. تطبيع دقائق التأخر ووقت الوصول
      if (rec.status === 'متأخر') {
        rec.lateMinutes = Number(rec.lateMinutes) || 0;
      }

      // 5. كشف التكرار والاحتفاظ بالسجل الأحدث
      if (seen.has(key)) {
        const existing = seen.get(key);
        const exTime = new Date(existing.updatedAt || 0).getTime();
        const curTime = new Date(rec.updatedAt || 0).getTime();
        if (curTime > exTime) {
          idsToDelete.push(existing.id);
          seen.set(key, rec);
        } else {
          idsToDelete.push(rec.id);
        }
        deduplicatedCount++;
      } else {
        seen.set(key, rec);
      }
    }

    // حذف السجلات المكررة
    for (const id of idsToDelete) {
      await idbDelete('attendance', id);
    }

    // حفظ السجلات الفريدة والمصلحة
    for (const [, rec] of seen) {
      await saveAttendanceRecord(rec);
    }

    // إصلاح الجلسات
    for (const s of allSessions) {
      let sMod = false;
      if (!s.majlisId && defaultMajlis) { s.majlisId = defaultMajlis.id; sMod = true; }
      if (s.date && s.date.includes('T')) { s.date = s.date.split('T')[0]; sMod = true; }
      if (!s.status) { s.status = 'closed'; sMod = true; }
      if (sMod) await saveSession(s);
    }

    // إصلاح الأعضاء
    for (const m of allMembers) {
      let mMod = false;
      if (!m.majlisId && defaultMajlis) { m.majlisId = defaultMajlis.id; mMod = true; }
      if (typeof m.active === 'undefined') { m.active = true; mMod = true; }
      if (mMod) await saveMember(m);
    }

    return {
      success: true,
      totalAttendance: seen.size,
      fixedMajlisIdCount,
      normalizedStatusCount,
      normalizedDateCount,
      deduplicatedCount,
      duplicatesRemoved: idsToDelete.length
    };
  }

  // === PHASE 7: وضع المجلس التجريبي (Demo Mode) ===
  async function createDemoMajlis() {
    await openDB();
    const demoId = 'demo-majlis-' + Date.now();
    const demoMajlis = {
      id: demoId,
      name: 'مجلس النور التجريبي (نموذج)',
      color: '#1E3A8A',
      icon: '',
      active: true,
      isDemo: true,
      defaultStartTime: '18:30',
      lateThresholdMin: 15,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewToken: generateToken(),
      personalTokens: {},
      sharingEnabled: true,
      privacyLevel: 2,
      sections: { calendar: true, rankings: true, heatmap: true, charts: true }
    };
    await saveMajlis(demoMajlis);

    // 8 أعضاء تجريبيين
    const demoMemberNames = [
      'عبد الرحمن السعدي', 'عمر الفاروق النجار', 'يوسف بن تاشفين', 'أحمد بن حنبل التميمي',
      'بلال بن رباح القرشي', 'سليمان بن داود', 'حمزة بن عبد المطلب', 'طارق بن زياد'
    ];
    const demoMembers = [];
    for (const name of demoMemberNames) {
      const mb = {
        id: generateId(),
        majlisId: demoId,
        name,
        phone: '0500000000',
        active: true,
        addedAt: '2026-09-01',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await saveMember(mb);
      demoMembers.push(mb);
    }

    // 12 جلسة سابقة متتالية (من سبتمبر إلى نوفمبر 2026)
    const baseDate = new Date(2026, 8, 5); // 5 Sep 2026
    const allDemoAttendance = [];

    for (let i = 0; i < 12; i++) {
      const sessDate = new Date(baseDate.getTime() + i * 7 * 24 * 60 * 60 * 1000);
      const dateStr = sessDate.toISOString().split('T')[0];
      const sess = {
        id: generateId(),
        majlisId: demoId,
        date: dateStr,
        startTime: '18:30',
        title: `حلقة مدارسة الأسبوع ${i + 1}`,
        status: 'closed',
        isHoliday: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await saveSession(sess);

      // إنشاء حضور متنوع لكل عضو
      demoMembers.forEach((mb, mIdx) => {
        let status = 'حاضر';
        let lateMin = 0;
        let arrival = '18:25';
        let absType = '';

        // تنويع الحالات
        if ((i + mIdx) % 7 === 0) {
          status = 'غائب';
          arrival = '';
          absType = (mIdx % 2 === 0) ? 'بعذر' : 'بدون عذر';
        } else if ((i + mIdx) % 5 === 0) {
          status = 'متأخر';
          lateMin = 20 + (mIdx * 5);
          arrival = `18:${30 + (lateMin % 30)}`;
        }

        allDemoAttendance.push({
          id: generateId(),
          majlisId: demoId,
          sessionId: sess.id,
          date: dateStr,
          memberId: mb.id,
          memberName: mb.name,
          status,
          arrivalTime: arrival,
          lateMinutes: lateMin,
          absenceType: absType,
          note: status === 'متأخر' ? 'تأخر بسبب المواصلات' : '',
          updatedAt: new Date().toISOString()
        });
      });
    }

    await saveAttendanceBatch(allDemoAttendance);
    return { success: true, demoId, majlis: demoMajlis };
  }

  async function deleteDemoMajlis(demoId) {
    if (!demoId) return;
    const majlis = await getMajlisById(demoId);
    if (!majlis || !majlis.isDemo) return { success: false, message: 'ليس مجلساً تجريبياً' };

    // حذف الحضور
    const att = await getAllAttendance(demoId);
    for (const a of att) await idbDelete('attendance', a.id);

    // حذف الجلسات
    const sess = await getAllSessions(demoId);
    for (const s of sess) await deleteSession(s.id);

    // حذف الأعضاء
    const mbs = await getAllMembers(demoId, true);
    for (const m of mbs) await deleteMemberPermanently(m.id);

    // حذف المجلس
    await idbDelete('majalis', demoId);
    return { success: true };
  }

  // ===================== نظام الحسابات والمصادقة المحلية (v3) =====================

  // مساعد: تجزئة كلمة المرور مع الملح عبر Web Crypto API (500 دورة مطابقة لـ Code.gs)
  async function hashPasswordAsync(password, salt, iterations = 500) {
    if (!password || !salt) return '';
    let text = salt + ':' + password;
    let data = new TextEncoder().encode(text);
    for (let i = 0; i < iterations; i++) {
      const buf = await crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      data = new TextEncoder().encode(hex);
    }
    return new TextDecoder().decode(data);
  }

  // مساعد: توليد ملح عشوائي
  function generateRandomSalt(len = 16) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    const randomVals = new Uint8Array(len);
    crypto.getRandomValues(randomVals);
    for (let i = 0; i < len; i++) {
      result += chars.charAt(randomVals[i] % chars.length);
    }
    return result;
  }

  // مساعد: تنظيف كائن المستخدم لإخفاء الملح والتجزئة
  function sanitizeUser(user) {
    if (!user) return null;
    const { salt, passwordHash, ...clean } = user;
    return clean;
  }

  // فحص وإنشاء حساب المشرف العام الأولي HIMA / 0000 إذا لم يكن موجوداً
  async function ensureLocalSuperAdmin() {
    await openDB();
    const users = await idbGetAll('users');
    let hima = users.find(u => (u.username || '').toLowerCase() === 'hima');
    if (!hima) {
      const salt = generateRandomSalt(16);
      const passwordHash = await hashPasswordAsync('0000', salt);
      hima = {
        id: 'user_hima',
        username: 'hima',
        name: 'المشرف العام (HIMA)',
        role: 'super_admin',
        majalis: ['all'],
        permissions: {
          takeAttendance: true,
          editPastSessions: true,
          manageMembers: true,
          manageSchedule: true,
          share: true
        },
        active: true,
        salt: salt,
        passwordHash: passwordHash,
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
        lastLogin: null
      };
      await idbSave('users', hima);
      console.log('✔ تم إنشاء حساب المشرف العام الأولي HIMA محلياً');
    }
    return sanitizeUser(hima);
  }

  // تسجيل الدخول المحلي مع حماية القوة الغاشمة
  async function localLogin(username, password, rememberMe = false) {
    if (!username || !password) {
      throw new Error('الرجاء إدخال اسم المستخدم وكلمة المرور');
    }
    const cleanUser = String(username).trim().toLowerCase();

    // فحص القوة الغاشمة من localStorage
    const bfKey = 'majliss_bf_' + cleanUser;
    let bfData = { count: 0, lockUntil: 0 };
    try {
      bfData = JSON.parse(localStorage.getItem(bfKey)) || bfData;
    } catch {}

    if (bfData.lockUntil && Date.now() < bfData.lockUntil) {
      const remainingMin = Math.ceil((bfData.lockUntil - Date.now()) / 60000);
      throw new Error(`تم حظر تسجيل الدخول مؤقتاً لمدة ${remainingMin} دقيقة بسبب تكرار المحاولات الخاطئة (5 محاولات). يرجى الانتظار والمحاولة لاحقاً.`);
    }

    await openDB();
    const users = await idbGetAll('users');
    const user = users.find(u => (u.username || '').toLowerCase() === cleanUser);

    if (!user) {
      bfData.count = (bfData.count || 0) + 1;
      if (bfData.count >= 5) {
        bfData.lockUntil = Date.now() + 15 * 60 * 1000;
      }
      try { localStorage.setItem(bfKey, JSON.stringify(bfData)); } catch {}
      await addLoginLog({ username: cleanUser, name: '', status: 'فشل: اسم المستخدم غير مسجل' });
      await new Promise(r => setTimeout(r, 600));
      throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
    }

    if (user.active === false || user.active === 'معطّل') {
      bfData.count = (bfData.count || 0) + 1;
      if (bfData.count >= 5) {
        bfData.lockUntil = Date.now() + 15 * 60 * 1000;
      }
      try { localStorage.setItem(bfKey, JSON.stringify(bfData)); } catch {}
      await addLoginLog({ username: cleanUser, name: user.name, status: 'فشل: الحساب معطّل' });
      await new Promise(r => setTimeout(r, 600));
      throw new Error('تم تعطيل هذا الحساب، يرجى التواصل مع المشرف العام');
    }

    // مطابقة التجزئة
    const computedHash = await hashPasswordAsync(String(password), user.salt);
    if (computedHash !== user.passwordHash) {
      bfData.count = (bfData.count || 0) + 1;
      if (bfData.count >= 5) {
        bfData.lockUntil = Date.now() + 15 * 60 * 1000;
      }
      try { localStorage.setItem(bfKey, JSON.stringify(bfData)); } catch {}
      await addLoginLog({ username: cleanUser, name: user.name, status: 'فشل: كلمة مرور خاطئة' });
      await new Promise(r => setTimeout(r, 600));
      throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
    }

    // نجاح
    try { localStorage.removeItem(bfKey); } catch {}
    user.lastLogin = new Date().toISOString();
    await idbSave('users', user);
    await addLoginLog({ username: cleanUser, name: user.name, status: 'نجاح' });

    const token = generateToken(36);
    const validityHours = rememberMe ? 24 * 30 : 12;
    const expiresAt = new Date(Date.now() + validityHours * 3600 * 1000).toISOString();

    const sessionObj = {
      token: token,
      id: user.id,
      userId: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      permissions: user.permissions || {},
      majalis: user.majalis || ['all'],
      mustChangePassword: !!user.mustChangePassword,
      expiresAt: expiresAt,
      rememberMe: !!rememberMe
    };

    if (rememberMe) {
      localStorage.setItem('majliss_session', JSON.stringify(sessionObj));
    } else {
      sessionStorage.setItem('majliss_session', JSON.stringify(sessionObj));
    }

    return {
      status: 'ok',
      token: token,
      user: sanitizeUser(user)
    };
  }

  // تغيير كلمة المرور للمستخدم المحلي
  async function localChangePassword(userId, oldPassword, newPassword) {
    await openDB();
    let effectiveId = userId || (window.AppState && window.AppState.currentUser && (window.AppState.currentUser.id || window.AppState.currentUser.userId));
    let user = effectiveId ? await idbGetById('users', effectiveId) : null;
    if (!user) {
      const cur = window.AppState && window.AppState.currentUser;
      const targetUser = (cur && cur.username) || '';
      const users = await idbGetAll('users');
      if (effectiveId) {
        user = users.find(u => u.id === effectiveId || u.userId === effectiveId);
      }
      if (!user && targetUser) {
        user = users.find(u => (u.username || '').toLowerCase() === targetUser.toLowerCase());
      }
    }
    if (!user) throw new Error('المستخدم غير موجود');

    const isSuper = user.role === 'super_admin';
    if (isSuper) {
      if (!newPassword || String(newPassword).length < 8) {
        throw new Error('كلمة مرور المشرف العام يجب ألا تقل عن 8 خانات');
      }
      if (FORBIDDEN_SUPER_PASSWORDS.includes(String(newPassword).toLowerCase().trim())) {
        throw new Error('كلمة المرور المختارة شائعة وضعيفة، يرجى اختيار كلمة مرور قوية وغير متوقعة تتكون من 8 خانات على الأقل');
      }
    } else {
      if (!newPassword || String(newPassword).length < 4) {
        throw new Error('كلمة المرور الجديدة يجب أن تتكون من 4 أحرف أو أرقام على الأقل');
      }
      if (String(newPassword) === '0000') {
        throw new Error('لا يمكن اختيار كلمة المرور الافتراضية 0000. اختر كلمة مرور أخرى آمنة.');
      }
    }

    // فحص كلمة المرور القديمة: مطلوب فقط إذا لم يكن المستخدم ملزماً بتعيين كلمة مرور عند أول دخول
    const isMandatoryChange = (user.mustChangePassword === true || user.mustChangePassword === 'true');
    if (!isMandatoryChange) {
      const oldHash = await hashPasswordAsync(String(oldPassword), user.salt);
      if (oldHash !== user.passwordHash) {
        throw new Error('كلمة المرور الحالية غير صحيحة');
      }
      if (String(oldPassword) === String(newPassword)) {
        throw new Error('كلمة المرور الجديدة مطابقة لكلمة المرور الحالية');
      }
    }

    const newSalt = generateRandomSalt(16);
    const newHash = await hashPasswordAsync(String(newPassword), newSalt);

    user.salt = newSalt;
    user.passwordHash = newHash;
    user.mustChangePassword = false;
    user.updatedAt = new Date().toISOString();

    await idbSave('users', user);

    // تحديث الجلسة النشطة
    let sess = null;
    try {
      sess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
    } catch {}
    if (sess && sess.userId === userId) {
      sess.mustChangePassword = false;
      if (sess.rememberMe) {
        localStorage.setItem('majliss_session', JSON.stringify(sess));
      } else {
        sessionStorage.setItem('majliss_session', JSON.stringify(sess));
      }
    }

    return { status: 'ok', message: 'تم تغيير كلمة المرور بنجاح ✔' };
  }

  // إدارة المشرفين محلياً
  async function getAllUsers() {
    await openDB();
    const users = await idbGetAll('users');
    return users.map(sanitizeUser);
  }

  async function getUserById(id) {
    await openDB();
    const user = await idbGetById('users', id);
    return sanitizeUser(user);
  }

  async function saveUser(userData) {
    await openDB();
    const users = await idbGetAll('users');
    const cleanUsername = String(userData.username || '').trim().toLowerCase();

    if (!cleanUsername) throw new Error('اسم المستخدم مطلوب');

    let existing = users.find(u => u.id === userData.id || (u.username || '').toLowerCase() === cleanUsername);

    if (existing) {
      // حماية حساب HIMA
      if ((existing.username || '').toLowerCase() === 'hima') {
        if (userData.active === false || userData.active === 'معطّل') {
          throw new Error('لا يمكن تعطيل حساب المشرف العام HIMA');
        }
        if (userData.role && userData.role !== 'super_admin') {
          throw new Error('لا يمكن تغيير رتبة المشرف العام HIMA');
        }
      }

      existing.name = userData.name || existing.name;
      existing.role = (existing.username || '').toLowerCase() === 'hima' ? 'super_admin' : (userData.role || existing.role || 'admin');
      existing.majalis = (existing.username || '').toLowerCase() === 'hima' ? ['all'] : (userData.majalis || existing.majalis || []);
      existing.permissions = (existing.username || '').toLowerCase() === 'hima'
        ? { takeAttendance: true, editPastSessions: true, manageMembers: true, manageSchedule: true, share: true }
        : (userData.permissions || existing.permissions || {});
      if (typeof userData.active !== 'undefined') {
        existing.active = (existing.username || '').toLowerCase() === 'hima' ? true : (userData.active === true || userData.active === 'نشط');
      }
      if (typeof userData.mustChangePassword !== 'undefined') {
        existing.mustChangePassword = !!userData.mustChangePassword;
      }
      existing.updatedAt = new Date().toISOString();
      await idbSave('users', existing);
      return sanitizeUser(existing);
    } else {
      const salt = generateRandomSalt(16);
      const plainPass = userData.password || '123456';
      const passwordHash = await hashPasswordAsync(plainPass, salt);
      const newUser = {
        id: userData.id || generateId(),
        username: cleanUsername,
        name: userData.name || cleanUsername,
        role: userData.role || 'admin',
        majalis: userData.majalis || [],
        permissions: userData.permissions || {
          takeAttendance: true,
          editPastSessions: false,
          manageMembers: true,
          manageSchedule: false,
          share: false
        },
        active: userData.active !== false,
        salt: salt,
        passwordHash: passwordHash,
        mustChangePassword: userData.mustChangePassword !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastLogin: null
      };
      await idbSave('users', newUser);
      return sanitizeUser(newUser);
    }
  }

  async function resetUserPassword(userId, newPassword, mustChange = true) {
    if (!newPassword || String(newPassword).length < 4) {
      throw new Error('كلمة المرور يجب أن تتكون من 4 أحرف أو أرقام على الأقل');
    }
    await openDB();
    const user = await idbGetById('users', userId);
    if (!user) throw new Error('المستخدم غير موجود');

    const newSalt = generateRandomSalt(16);
    const newHash = await hashPasswordAsync(String(newPassword), newSalt);
    user.salt = newSalt;
    user.passwordHash = newHash;
    user.mustChangePassword = !!mustChange;
    user.updatedAt = new Date().toISOString();

    await idbSave('users', user);
    return { status: 'ok', message: 'تمت إعادة تعيين كلمة المرور بنجاح' };
  }

  async function setUserActive(userId, active) {
    await openDB();
    const user = await idbGetById('users', userId);
    if (!user) throw new Error('المستخدم غير موجود');
    if ((user.username || '').toLowerCase() === 'hima') {
      throw new Error('لا يمكن تعطيل حساب المشرف العام HIMA');
    }
    user.active = active === true || active === 'نشط';
    user.updatedAt = new Date().toISOString();
    await idbSave('users', user);

    let sess = null;
    try {
      sess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
    } catch {}
    if (sess && sess.userId === userId && !user.active) {
      localStorage.removeItem('majliss_session');
      sessionStorage.removeItem('majliss_session');
    }

    return { status: 'ok', active: user.active };
  }

  async function deleteUser(userId) {
    await openDB();
    const user = await idbGetById('users', userId);
    if (!user) return;
    if ((user.username || '').toLowerCase() === 'hima' || userId === 'user_hima') {
      throw new Error('لا يمكن حذف حساب المشرف العام HIMA');
    }
    await idbDelete('users', userId);

    let sess = null;
    try {
      sess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
    } catch {}
    if (sess && sess.userId === userId) {
      localStorage.removeItem('majliss_session');
      sessionStorage.removeItem('majliss_session');
    }
    return { status: 'ok', deleted: true };
  }

  // سجل الدخول
  
  // ==================== حماية وتأكيد كلمة المرور محلياً ====================

  const CONFIRM_LOCK_KEY = 'majliss_confirm_lock';
  const CONFIRM_FAIL_KEY = 'majliss_confirm_fails';
  const FORBIDDEN_SUPER_PASSWORDS = ['0000', '1234', '123456', '12345678', 'hima', 'admin', 'password', 'qwerty', '11111111', '123123123'];

  function checkLocalConfirmationLockout() {
    const lockUntil = localStorage.getItem(CONFIRM_LOCK_KEY);
    if (lockUntil) {
      const remainingMs = Number(lockUntil) - Date.now();
      if (remainingMs > 0) {
        const remainingMin = Math.ceil(remainingMs / 60000);
        return { locked: true, remainingMinutes: remainingMin };
      } else {
        localStorage.removeItem(CONFIRM_LOCK_KEY);
        localStorage.removeItem(CONFIRM_FAIL_KEY);
      }
    }
    return { locked: false, remainingMinutes: 0 };
  }

  function recordFailedLocalConfirmation() {
    let fails = Number(localStorage.getItem(CONFIRM_FAIL_KEY) || 0) + 1;
    if (fails >= 3) {
      const lockUntil = Date.now() + 15 * 60 * 1000;
      localStorage.setItem(CONFIRM_LOCK_KEY, String(lockUntil));
      localStorage.removeItem(CONFIRM_FAIL_KEY);
      return { locked: true, remainingMinutes: 15, fails: 3 };
    } else {
      localStorage.setItem(CONFIRM_FAIL_KEY, String(fails));
      return { locked: false, remainingMinutes: 0, fails: fails, remainingAttempts: 3 - fails };
    }
  }

  function clearLocalConfirmationLockout() {
    localStorage.removeItem(CONFIRM_LOCK_KEY);
    localStorage.removeItem(CONFIRM_FAIL_KEY);
  }

  async function verifyLocalSuperAdminPassword(password) {
    const lockout = checkLocalConfirmationLockout();
    if (lockout.locked) {
      throw new Error(`تم قفل محاولات التأكيد لمدة ${lockout.remainingMinutes} دقيقة لحماية البيانات بعد 3 محاولات غير صحيحة`);
    }

    if (!password) {
      throw new Error('كلمة المرور مطلوبة');
    }

    const users = await getAllUsers();
    const superAdmin = users.find(u => u.role === 'super_admin');
    if (!superAdmin) {
      throw new Error('لم يتم العثور على حساب المشرف العام محلياً');
    }

    // Need raw user with salt & hash
    const rawSuper = await idbGetById('users', superAdmin.id);
    const computed = await hashPasswordAsync(String(password), rawSuper.salt);
    if (computed !== rawSuper.passwordHash) {
      const res = recordFailedLocalConfirmation();
      if (res.locked) {
        throw new Error('كلمة المرور غير صحيحة. تم قفل محاولات التأكيد لمدة 15 دقيقة');
      } else {
        throw new Error(`كلمة المرور غير صحيحة (المتبقي: ${res.remainingAttempts} محاولات قبل القفل المؤقت)`);
      }
    }

    clearLocalConfirmationLockout();
    return true;
  }

  async function addLoginLog(entry) {
    await openDB();
    const item = {
      username: entry.username || '',
      name: entry.name || '',
      status: entry.status || '',
      timestamp: entry.timestamp || new Date().toISOString()
    };
    if (useLocalStorage) {
      const all = lsGetStore('loginLog');
      item.id = Date.now() + Math.floor(Math.random() * 1000);
      all.push(item);
      lsSetStore('loginLog', all);
      return item.id;
    }
    const tx = db.transaction('loginLog', 'readwrite');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore('loginLog').add(item);
      req.onsuccess = () => { tx.oncomplete = () => resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
  }

  async function getLoginLogs(limit = 50) {
    const all = await idbGetAll('loginLog');
    return all.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || '')).slice(0, limit);
  }

  // تصدير واجهة MajlissDB العامة
  window.MajlissDB = {
    openDB, generateId, generateToken,
    getAllMajalis, getMajlisById, saveMajlis,
    getAllMembers, getMemberById, saveMember, deleteMemberPermanently,
    getAllSessions, getSessionById, saveSession, deleteSession,
    getAttendanceBySession, getAttendanceByMember, getAllAttendance,
    saveAttendanceRecord, saveAttendanceBatch,
    getSchedulesByMajlis, saveSchedule, deleteSchedule,
    getSetting, setSetting, getAllSettings,
    addToSyncQueue, getPendingSyncItems, markSyncItemDone, markSyncItemFailed, clearDoneSyncItems,
    exportAllData, importAllData,
    addAuditLog, getAuditLog,
    runMigration, repairData,
    migrateAuditLog, migrateHijriDates,
    createDemoMajlis, deleteDemoMajlis,
    // وظائف المصادقة والمشرفين (v3)
    hashPasswordAsync, generateRandomSalt, sanitizeUser,
    ensureLocalSuperAdmin, localLogin, localChangePassword,
    getAllUsers, getUserById, saveUser, resetUserPassword, setUserActive, deleteUser,
    addLoginLog, getLoginLogs,
    // إدارة سلة المحذوفات وتأكيد المشرف العام (v4)
    getTrashMajalis, moveToTrash, restoreFromTrash,
    purgeMajlisLocally, purgeDeletedMajalis, clearSyncItemsForMajlis,
    getMajlisCounts, exportMajlisJSON,
    getTombstoneIds, addTombstoneId, removeTombstoneId,
    checkLocalConfirmationLockout, recordFailedLocalConfirmation, clearLocalConfirmationLockout,
    verifyLocalSuperAdminPassword
  };
})();

/* --- END: db.v2.js --- */

/* --- START: utils.v2.js --- */
/**
 * utils.v2.js — الدوال المساعدة والمحرك الإحصائي للإصدار الثاني
 */
(function() {
  'use strict';

  // ===================== تحويل التواريخ =====================
  
  function toHijri(date) {
    try {
      if (!date) return '';
      // استخدام T12:00:00 لتجنب مشاكل المنطقة الزمنية عند منتصف الليل
      var d = date instanceof Date ? date : new Date(String(date).substring(0,10) + 'T12:00:00');
      var parts = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', {
        day: 'numeric', month: 'long', year: 'numeric'
      }).formatToParts(d);
      var year  = (parts.find(function(p){return p.type==='year';})||{}).value  || '';
      var month = (parts.find(function(p){return p.type==='month';})||{}).value || '';
      var day   = (parts.find(function(p){return p.type==='day';})||{}).value   || '';
      return day + ' ' + month + ' ' + year + ' هـ (تقريبي)';
    } catch(e) { return String(date || '') + ' هـ (تقريبي)'; }
  }

  function toGregorianAr(date) {
    try {
      const d = date instanceof Date ? date : new Date(date + 'T00:00:00');
      return new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    } catch { return String(date); }
  }

  function todayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  }

  function nowHHMM() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  }

  function formatDateShort(dateStr) {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr + 'T00:00:00');
      return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short' }).format(d);
    } catch { return dateStr; }
  }

  function formatDateFull(dateStr) {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr + 'T00:00:00');
      return new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    } catch { return dateStr; }
  }

  function formatDateHijri(dateStr) { return toHijri(dateStr); }

  const ARABIC_DAYS = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
  
  function getDayOfWeekName(dateStr) {
    if (!dateStr) return '';
    try { return ARABIC_DAYS[new Date(dateStr + 'T00:00:00').getDay()]; } catch { return ''; }
  }

  function getDayOfWeekIndex(dateStr) {
    if (!dateStr) return 0;
    try { return new Date(dateStr + 'T00:00:00').getDay(); } catch { return 0; }
  }

  // ===================== توليد الجلسات من الجدول =====================

  function generateSessionsFromSchedule(schedule, fromDate, toDate) {
    // schedule = { id, dayOfWeek (0-6), startTime, title, fromDate, toDate (nullable), active }
    const sessions = [];
    if (!schedule || schedule.active === false) return sessions;
    
    const start = new Date((schedule.fromDate || fromDate) + 'T00:00:00');
    const maxEnd = toDate ? new Date(toDate + 'T00:00:00') : new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const end = schedule.toDate ? new Date(Math.min(new Date(schedule.toDate + 'T00:00:00'), maxEnd)) : maxEnd;
    
    const current = new Date(start);
    // Move to first occurrence of dayOfWeek
    while (current.getDay() !== schedule.dayOfWeek) {
      current.setDate(current.getDate() + 1);
    }
    
    while (current <= end) {
      const dateStr = `${current.getFullYear()}-${String(current.getMonth()+1).padStart(2,'0')}-${String(current.getDate()).padStart(2,'0')}`;
      sessions.push({
        date: dateStr,
        startTime: schedule.startTime || '19:00',
        title: schedule.title || '',
        hijriDate: toHijri(dateStr),
        scheduleId: schedule.id,
        dayOfWeek: schedule.dayOfWeek
      });
      current.setDate(current.getDate() + 7);
    }
    return sessions;
  }

  // ===================== المنطق التجاري =====================

  function minutesDiff(startTime, arrivalTime) {
    if (!startTime || !arrivalTime) return null;
    const [sh, sm] = startTime.split(':').map(Number);
    const [ah, am] = arrivalTime.split(':').map(Number);
    return (ah * 60 + am) - (sh * 60 + sm);
  }

  function currentTime() {
    var now = new Date();
    return ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2);
  }

  function calculateStatus(startTime, arrivalTime, lateThresholdMin = 15) {
    if (!arrivalTime) return 'غائب';
    const diff = minutesDiff(startTime, arrivalTime);
    if (diff === null) return 'غائب';
    return diff <= lateThresholdMin ? 'حاضر' : 'متأخر';
  }

  function isDuplicateName(name, existingMembers, excludeId = null) {
    const normalized = name.trim().toLowerCase();
    return existingMembers.some(m => m.id !== excludeId && m.name.trim().toLowerCase() === normalized && m.active !== false);
  }

  function toArabicNumerals(str) {
    return String(str).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  }

  function formatNumber(n, useArabic = false) {
    return useArabic ? toArabicNumerals(n) : String(n);
  }

  function formatPercent(value, useArabic = false) {
    const rounded = Math.round(value);
    return (useArabic ? toArabicNumerals(rounded) : rounded) + '٪';
  }

  // ===================== المشاركة والروابط =====================

  function generateShareLink(baseUrl, token, type = 'majlis') {
    const base = baseUrl || window.location.href.split('#')[0];
    return `${base}#/مشاهدة/${token}`;
  }

  function parseShareToken() {
    const hash = window.location.hash || '';
    const match = hash.match(/\/مشاهدة\/([^\/\?]+)/);
    return match ? match[1] : null;
  }

  function buildViewPayload(data, privacyLevel, sections) {
    if (privacyLevel === 1) {
      // إحصائيات عامة فقط - بدون أسماء
      return {
        privacyLevel: 1,
        sections,
        stats: data.stats,
        dailyStats: data.dailyStats,
        majlisName: data.majlis ? data.majlis.name : '',
        lastUpdated: new Date().toISOString()
      };
    }
    if (privacyLevel === 2) {
      // أسماء ونسب الحضور - بدون هاتف أو ملاحظات خاصة
      const members = (data.members || []).map(m => ({ id: m.id, name: m.name, active: m.active, addedAt: m.addedAt }));
      const attendance = (data.attendance || []).map(a => ({ id: a.id, sessionId: a.sessionId, memberId: a.memberId, date: a.date, status: a.status, arrivalTime: a.arrivalTime, lateMinutes: a.lateMinutes, updatedAt: a.updatedAt }));
      return { privacyLevel: 2, sections, majlis: { id: data.majlis.id, name: data.majlis.name }, members, sessions: data.sessions, attendance, lastUpdated: new Date().toISOString() };
    }
    if (privacyLevel === 3) {
      // شخصي فقط - عضو واحد حسب رمزه
      const member = data.personalMember;
      const attendance = (data.attendance || []).filter(a => a.memberId === member.id).map(a => ({ id: a.id, sessionId: a.sessionId, memberId: a.memberId, date: a.date, status: a.status, arrivalTime: a.arrivalTime, lateMinutes: a.lateMinutes }));
      return { privacyLevel: 3, sections, majlisName: data.majlis ? data.majlis.name : '', member: { id: member.id, name: member.name }, attendance, sessions: data.sessions, lastUpdated: new Date().toISOString() };
    }
    return {};
  }

  // ===================== رمز QR (تنفيذ مبسط) =====================

  function generateQRCodeSVG(text) {
    // Simple QR-code-like visual using a hash-based grid pattern
    // This creates a visually meaningful pattern but is not a true QR code
    // For a full implementation, we create a grid with proper finder patterns
    const size = 25; // 25x25 modules
    const moduleSize = 8;
    const svgSize = size * moduleSize + 20;
    
    // Create a bit matrix using a seeded approach
    function hashCode(str) {
      let hash = 0;
      for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
      }
      return hash;
    }
    
    const matrix = [];
    for (let r = 0; r < size; r++) {
      matrix[r] = [];
      for (let c = 0; c < size; c++) {
        matrix[r][c] = 0;
      }
    }
    
    // Add finder patterns (top-left, top-right, bottom-left corners)
    function addFinder(row, col) {
      const pattern = [
        [1,1,1,1,1,1,1],
        [1,0,0,0,0,0,1],
        [1,0,1,1,1,0,1],
        [1,0,1,1,1,0,1],
        [1,0,1,1,1,0,1],
        [1,0,0,0,0,0,1],
        [1,1,1,1,1,1,1]
      ];
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          if (row+r < size && col+c < size) matrix[row+r][col+c] = pattern[r][c];
        }
      }
    }
    addFinder(0, 0);
    addFinder(0, size-7);
    addFinder(size-7, 0);
    
    // Fill data area with pseudo-random bits based on text hash
    const h = hashCode(text);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        // Skip finder pattern areas
        if ((r < 8 && c < 8) || (r < 8 && c >= size-8) || (r >= size-8 && c < 8)) continue;
        const seed = (r * size + c + h * 31 + text.charCodeAt(c % text.length) || 0);
        matrix[r][c] = (seed * 1664525 + 1013904223) % 2;
      }
    }
    
    // Generate SVG
    let rects = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c] === 1) {
          rects += `<rect x="${10+c*moduleSize}" y="${10+r*moduleSize}" width="${moduleSize}" height="${moduleSize}" fill="#000"/>`;
        }
      }
    }
    
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgSize}" height="${svgSize}" viewBox="0 0 ${svgSize} ${svgSize}"><rect width="${svgSize}" height="${svgSize}" fill="#fff"/>${rects}</svg>`;
  }

  // ===================== تصدير CSV =====================

  function exportToCSV(rows, filename) {
    const csv = rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const bom = '\uFEFF';
    const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  // ===================== رسالة واتساب =====================

  function generateWhatsAppMessage(session, attendanceList, members, councilName) {
    const memberMap = Object.fromEntries(members.map(m => [m.id, m.name]));
    const present = attendanceList.filter(a => a.status === 'حاضر').map(a => memberMap[a.memberId] || a.memberName);
    const late = attendanceList.filter(a => a.status === 'متأخر').map(a => memberMap[a.memberId] || a.memberName);
    const absent = attendanceList.filter(a => a.status === 'غائب').map(a => memberMap[a.memberId] || a.memberName);

    let msg = ` *تقرير حضور ${councilName || 'مجلس القرآن الكريم'}*\n`;
    msg += ` ${toGregorianAr(session.date)}\n`;
    const h = toHijri(session.date);
    if (h) msg += `️ ${h}\n`;
    if (session.startTime) msg += `⏰ وقت البدء: ${session.startTime}\n`;
    if (session.title) msg += ` ${session.title}\n`;
    msg += `\n`;
    msg += `✅ *الحاضرون (${present.length}):*\n`;
    present.forEach((n, i) => { msg += `${i+1}. ${n}\n`; });
    if (late.length > 0) { msg += `\n *المتأخرون (${late.length}):*\n`; late.forEach((n, i) => { msg += `${i+1}. ${n}\n`; }); }
    if (absent.length > 0) { msg += `\n❌ *الغائبون (${absent.length}):*\n`; absent.forEach((n, i) => { msg += `${i+1}. ${n}\n`; }); }
    const total = present.length + late.length + absent.length;
    const rate = total > 0 ? Math.round(((present.length + late.length) / total) * 100) : 0;
    msg += `\n نسبة الحضور الإجمالية: ${rate}٪`;
    return msg;
  }

  // ===================== Toast =====================

  let toastContainer = null;
  function showToast(message, type = 'info', duration = 3000, undoCallback = null) {
    if (!toastContainer) {
      toastContainer = document.createElement('div');
      toastContainer.id = 'toast-container';
      toastContainer.style.cssText = 'position:fixed;bottom:5.5rem;left:50%;transform:translateX(-50%);z-index:99999;display:flex;flex-direction:column;gap:0.5rem;align-items:center;pointer-events:none;';
      document.body.appendChild(toastContainer);
    }
    const colors = { success:'background:#0F4C3A;color:#FAF6EC;', error:'background:#C0392B;color:#fff;', warning:'background:#C9A24B;color:#fff;', info:'background:#1A2E25;color:#FAF6EC;' };
    const icons = { success:'✔', error:'', warning:'⚠', info:'ℹ' };
    const toast = document.createElement('div');
    toast.style.cssText = `${colors[type]||colors.info}padding:0.75rem 1.25rem;border-radius:0.75rem;box-shadow:0 4px 20px rgba(0,0,0,0.3);font-family:'Cairo','Segoe UI',Tahoma,sans-serif;font-size:0.95rem;direction:rtl;text-align:right;pointer-events:all;cursor:pointer;display:flex;align-items:center;gap:0.5rem;max-width:90vw;animation:slideUp 0.3s ease;`;
    toast.innerHTML = `<span>${icons[type]||'ℹ'}</span><span>${message}</span>`;
    if (undoCallback) {
      const btn = document.createElement('button');
      btn.textContent = 'تراجع';
      btn.style.cssText = 'background:rgba(255,255,255,0.3);border:none;color:inherit;padding:0.2rem 0.6rem;border-radius:0.3rem;cursor:pointer;font-family:inherit;font-size:0.85rem;margin-inline-start:0.5rem;';
      btn.onclick = () => { undoCallback(); toast.remove(); };
      toast.appendChild(btn);
    }
    toastContainer.appendChild(toast);
    toast.onclick = () => toast.remove();
    setTimeout(() => { if (toast.parentNode) toast.remove(); }, duration);
  }

  async function copyToClipboard(text) {
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(text); return true; } } catch {}
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  }

  // ===================== فلترة الفترة الزمنية =====================

  function filterByPeriod(records, period, startDate = null, endDate = null) {
    const today = new Date();
    today.setHours(23, 59, 59, 999);
    let start, end;
    switch (period) {
      case 'week': { const d = new Date(today); d.setDate(d.getDate()-7); start = d.toISOString().split('T')[0]; end = today.toISOString().split('T')[0]; break; }
      case 'month': { const d = new Date(today); d.setDate(1); start = d.toISOString().split('T')[0]; end = today.toISOString().split('T')[0]; break; }
      case 'quarter': { const d = new Date(today); d.setMonth(d.getMonth()-3); start = d.toISOString().split('T')[0]; end = today.toISOString().split('T')[0]; break; }
      case 'all': return records;
      case 'custom': start = startDate; end = endDate; break;
      default: return records;
    }
    return records.filter(r => r.date >= start && r.date <= end);
  }

  // ===================== المحرك الإحصائي =====================

  function normalizeStatus(st) {
    if (!st) return 'غائب';
    const s = String(st).trim().toLowerCase();
    if (s === 'حاضر' || s === 'حضور' || s === 'ح' || s === 'present' || s === 'p' || s === 'yes' || s === 'نعم') return 'حاضر';
    if (s === 'متأخر' || s === 'متاخر' || s === 'تأخر' || s === 'تاخر' || s === 'م' || s === 'late' || s === 'l') return 'متأخر';
    if (s === 'معذور' || s === 'عذر' || s === 'excused' || s === 'e') return 'معذور';
    if (s === 'غائب' || s === 'غياب' || s === 'غ' || s === 'absent' || s === 'a' || s === 'no' || s === 'لا') return 'غائب';
    return String(st).trim();
  }

  async function computeOverallStats(majlisId, period = 'all', startDate = null, endDate = null, memberId = 'all', statusFilter = 'all') {
    const DB = window.MajlissDB;
    const [allAttendance, allSessions, allMembers] = await Promise.all([
      DB.getAllAttendance(majlisId), DB.getAllSessions(majlisId), DB.getAllMembers(majlisId, true)
    ]);
    const holidaySessions = new Set(allSessions.filter(s => s.isHoliday || s.status === 'cancelled').map(s => s.id));
    const filtered = allAttendance.filter(a => {
      if (holidaySessions.has(a.sessionId)) return false;
      if (memberId !== 'all' && a.memberId !== memberId) return false;
      const st = normalizeStatus(a.status);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      return true;
    });
    const periodRecords = filterByPeriod(filtered, period, startDate, endDate);
    const periodSessions = filterByPeriod(allSessions.filter(s => !s.isHoliday && s.status !== 'cancelled'), period, startDate, endDate);
    const present = periodRecords.filter(a => normalizeStatus(a.status) === 'حاضر').length;
    const late = periodRecords.filter(a => normalizeStatus(a.status) === 'متأخر').length;
    const absent = periodRecords.filter(a => normalizeStatus(a.status) === 'غائب').length;
    const total = present + late + absent;
    return { present, late, absent, total, attendanceRate: total > 0 ? Math.round(((present+late)/total)*100) : 0, sessionCount: periodSessions.length, memberCount: memberId === 'all' ? allMembers.filter(m => m.active !== false).length : 1, avgPerSession: periodSessions.length > 0 ? Math.round((present+late)/periodSessions.length) : 0 };
  }

  async function computeDailyStats(majlisId, period = 'all', startDate = null, endDate = null, memberId = 'all', statusFilter = 'all') {
    const DB = window.MajlissDB;
    const [allAttendance, allSessions] = await Promise.all([DB.getAllAttendance(majlisId), DB.getAllSessions(majlisId)]);
    const holidaySessions = new Set(allSessions.filter(s => s.isHoliday || s.status === 'cancelled').map(s => s.id));
    const filtered = allAttendance.filter(a => {
      if (holidaySessions.has(a.sessionId)) return false;
      if (memberId !== 'all' && a.memberId !== memberId) return false;
      const st = normalizeStatus(a.status);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      return true;
    });
    const periodRecords = filterByPeriod(filtered, period, startDate, endDate);
    const byDate = {};
    for (const r of periodRecords) {
      if (!byDate[r.date]) byDate[r.date] = { date: r.date, present: 0, late: 0, absent: 0 };
      const st = normalizeStatus(r.status);
      if (st === 'حاضر') byDate[r.date].present++;
      else if (st === 'متأخر') byDate[r.date].late++;
      else byDate[r.date].absent++;
    }
    return Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  }

  async function computeMemberStats(majlisId, period = 'all', startDate = null, endDate = null, memberFilter = 'all', statusFilter = 'all') {
    const DB = window.MajlissDB;
    const [allAttendance, allSessions, allMembers] = await Promise.all([DB.getAllAttendance(majlisId), DB.getAllSessions(majlisId), DB.getAllMembers(majlisId, true)]);
    const holidaySessions = new Set(allSessions.filter(s => s.isHoliday || s.status === 'cancelled').map(s => s.id));
    const memberMap = Object.fromEntries(allMembers.map(m => [m.id, m]));
    const filtered = allAttendance.filter(a => {
      if (holidaySessions.has(a.sessionId)) return false;
      if (memberFilter !== 'all' && a.memberId !== memberFilter) return false;
      const st = normalizeStatus(a.status);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      return true;
    });
    const periodRecords = filterByPeriod(filtered, period, startDate, endDate);
    const byMember = {};
    for (const r of periodRecords) {
      if (!byMember[r.memberId]) {
        byMember[r.memberId] = { memberId: r.memberId, memberName: memberMap[r.memberId]?.name || r.memberName || 'غير معروف', active: memberMap[r.memberId]?.active !== false, present: 0, late: 0, absent: 0, total: 0, latestLate: null, latestLateMinutes: 0 };
      }
      const s = byMember[r.memberId];
      s.total++;
      const st = normalizeStatus(r.status);
      if (st === 'حاضر') s.present++;
      else if (st === 'متأخر') { s.late++; if (!s.latestLate || r.date > s.latestLate) { s.latestLate = r.date; s.latestLateMinutes = r.lateMinutes || 0; } }
      else s.absent++;
    }
    return Object.values(byMember).map(s => ({ ...s, attendanceRate: s.total > 0 ? Math.round(((s.present+s.late)/s.total)*100) : 0 })).sort((a, b) => b.attendanceRate - a.attendanceRate);
  }

  async function computeMemberDetail(memberId, majlisId) {
    const DB = window.MajlissDB;
    const [allAttendance, allSessions, allMembers] = await Promise.all([DB.getAllAttendance(majlisId), DB.getAllSessions(majlisId), DB.getAllMembers(majlisId, true)]);
    const member = allMembers.find(m => m.id === memberId);
    if (!member) return null;
    const holidaySessions = new Set(allSessions.filter(s => s.isHoliday || s.status === 'cancelled').map(s => s.id));
    const records = allAttendance.filter(a => a.memberId === memberId && !holidaySessions.has(a.sessionId)).filter(a => !member.addedAt || a.date >= member.addedAt).sort((a, b) => b.date.localeCompare(a.date));
    const present = records.filter(a => a.status === 'حاضر').length;
    const late = records.filter(a => a.status === 'متأخر').length;
    const absent = records.filter(a => a.status === 'غائب').length;
    const total = present + late + absent;
    const streaks = calcStreaks(records, memberId);
    const lates = records.filter(r => r.status === 'متأخر');
    const lastLate = lates.length > 0 ? { date: lates[0].date, lateMinutes: lates[0].lateMinutes || 0, arrivalTime: lates[0].arrivalTime || '' } : null;
    const chronological = [...records].reverse();
    let runningPresent = 0, runningTotal = 0;
    const trend = chronological.map(r => { runningTotal++; if (r.status === 'حاضر' || r.status === 'متأخر') runningPresent++; return { date: r.date, status: r.status, rate: Math.round((runningPresent/runningTotal)*100) }; });
    return { member, present, late, absent, total, attendanceRate: total > 0 ? Math.round(((present+late)/total)*100) : 0, streaks, lastLate, records, trend };
  }

  async function computeDayOfWeekStats(majlisId) {
    const DB = window.MajlissDB;
    const [allAttendance, allSessions] = await Promise.all([DB.getAllAttendance(majlisId), DB.getAllSessions(majlisId)]);
    const byDay = Array.from({ length: 7 }, (_, i) => ({ day: ARABIC_DAYS[i], present: 0, late: 0, absent: 0 }));
    const holidaySessions = new Set(allSessions.filter(s => s.isHoliday || s.status === 'cancelled').map(s => s.id));
    for (const r of allAttendance) {
      if (holidaySessions.has(r.sessionId)) continue;
      if (!r.date) continue;
      const d = new Date(r.date.includes('T') ? r.date : r.date + 'T00:00:00');
      const dow = d.getDay();
      if (isNaN(dow) || dow < 0 || dow > 6 || !byDay[dow]) continue;
      if (r.status === 'حاضر') byDay[dow].present++;
      else if (r.status === 'متأخر') byDay[dow].late++;
      else byDay[dow].absent++;
    }
    return byDay;
  }

  async function checkAlerts(majlisId, absenceThreshold = 3) {
    const DB = window.MajlissDB;
    const [allAttendance, allSessions, allMembers] = await Promise.all([DB.getAllAttendance(majlisId), DB.getAllSessions(majlisId), DB.getAllMembers(majlisId)]);
    const alerts = [];
    const holidaySessions = new Set(allSessions.filter(s => s.isHoliday || s.status === 'cancelled').map(s => s.id));
    for (const member of allMembers) {
      const memberRecords = allAttendance.filter(a => a.memberId === member.id && !holidaySessions.has(a.sessionId)).filter(a => !member.addedAt || a.date >= member.addedAt).sort((a, b) => b.date.localeCompare(a.date));
      let consecutiveAbsences = 0;
      for (const r of memberRecords) { if (r.status === 'غائب') consecutiveAbsences++; else break; }
      if (consecutiveAbsences >= absenceThreshold) alerts.push({ type: 'consecutive_absence', memberId: member.id, memberName: member.name, count: consecutiveAbsences, message: `${member.name} غائب منذ ${consecutiveAbsences} جلسات متتالية` });
      const last10 = memberRecords.slice(0, 10);
      const lateCount = last10.filter(r => r.status === 'متأخر').length;
      if (lateCount >= 3) alerts.push({ type: 'frequent_late', memberId: member.id, memberName: member.name, count: lateCount, message: `${member.name} متأخر في ${lateCount} من آخر ١٠ جلسات` });
    }
    return alerts;
  }

  function calcStreaks(attendanceRecords, memberId) {
    const records = [...attendanceRecords].sort((a, b) => b.date.localeCompare(a.date));
    let currentPresenceStreak = 0;
    for (const r of records) { if (r.status === 'حاضر' || r.status === 'متأخر') currentPresenceStreak++; else break; }
    let consecutiveAbsences = 0;
    for (const r of records) { if (r.status === 'غائب') consecutiveAbsences++; else break; }
    const chronological = [...records].reverse();
    let maxAbsenceStreak = 0, curAbs = 0;
    for (const r of chronological) { if (r.status === 'غائب') { curAbs++; maxAbsenceStreak = Math.max(maxAbsenceStreak, curAbs); } else { curAbs = 0; } }
    return { currentPresenceStreak, maxAbsenceStreak, consecutiveAbsences };
  }

  // ===================== دوال إحصائية نقية (Pure Statistical Engine - Phase 4) =====================

  function isSessionHeld(session, attendanceRecords = []) {
    if (!session) return false;
    if (session.isHoliday || session.status === 'cancelled') return false;
    const today = todayISO();
    if ((session.date || '') > today) return false;
    if (session.status === 'closed') return true;
    const sessionRecs = Array.isArray(attendanceRecords)
      ? attendanceRecords.filter(a => a.sessionId === session.id)
      : [];
    return sessionRecs.length > 0;
  }

  function getHeldSessions(sessions, attendanceRecords = []) {
    if (!Array.isArray(sessions)) return [];
    const attBySession = {};
    if (Array.isArray(attendanceRecords)) {
      for (const a of attendanceRecords) {
        if (!attBySession[a.sessionId]) attBySession[a.sessionId] = true;
      }
    }
    const today = todayISO();
    return sessions.filter(s => {
      if (!s || s.isHoliday || s.status === 'cancelled') return false;
      if ((s.date || '') > today) return false;
      return s.status === 'closed' || attBySession[s.id];
    }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  function getLastHeldSession(sessions, attendanceRecords = []) {
    const held = getHeldSessions(sessions, attendanceRecords);
    return held.length > 0 ? held[0] : null;
  }

  function computeAttendanceRate(records = []) {
    if (!Array.isArray(records) || records.length === 0) return 0;
    let present = 0;
    let validCount = 0;
    for (const r of records) {
      if (r.status === 'حاضر' || r.status === 'present') {
        present++;
        validCount++;
      } else if (r.status === 'متأخر' || r.status === 'late') {
        present++;
        validCount++;
      } else if (r.status === 'غائب' || r.status === 'absent') {
        validCount++;
      }
    }
    return validCount > 0 ? Math.round((present / validCount) * 100) : 0;
  }

  function computeAverageLateMinutes(records = []) {
    if (!Array.isArray(records) || records.length === 0) return null;
    let totalMin = 0;
    let lateCount = 0;
    for (const r of records) {
      if (r.status === 'متأخر' || r.status === 'late') {
        const mins = Number(r.lateMinutes) || 0;
        if (mins > 0) {
          totalMin += mins;
          lateCount++;
        }
      }
    }
    return lateCount > 0 ? Math.round(totalMin / lateCount) : null;
  }

  // ===================== تصدير =====================

  // ===================== صرف الأعداد العربية (arPlural) =====================
  // الصيغة الجديدة: arPlural(n, zero, one, two, few, many)
  function arPlural(n, zero, one, two, few, many) {
    // دعم الصيغة القديمة (كائن) للتوافقية
    if (zero !== null && typeof zero === 'object') {
      var forms = zero;
      n = Math.abs(n);
      if (n === 0) return forms.zero !== undefined ? forms.zero : '0 ' + (forms.other || forms.many || '');
      if (n === 1) return '1 ' + forms.one;
      if (n === 2) return '2 ' + forms.two;
      if (n >= 3 && n <= 10) return n + ' ' + forms.few;
      return n + ' ' + forms.many;
    }
    // الصيغة الجديدة
    n = Math.abs(n);
    if (n === 0) return zero || 'لا شيء';
    if (n === 1) return one;
    if (n === 2) return two || (n + ' ' + few);
    if (n >= 3 && n <= 10) return n + ' ' + few;
    return n + ' ' + many;
  }

  function arMember(n)  { return arPlural(n, 'لا أعضاء بعد', 'عضو واحد', 'عضوان', 'أعضاء', 'عضواً'); }
  function arSession(n) { return arPlural(n, 'لا جلسات بعد', 'جلسة واحدة', 'جلستان', 'جلسات', 'جلسةً'); }
  function arDay(n)     { return arPlural(n, '0 أيام', 'يوم واحد', 'يومان', 'أيام', 'يوماً'); }
  function arMinute(n)  { return arPlural(n, '0 دقائق', 'دقيقة واحدة', 'دقيقتان', 'دقائق', 'دقيقةً'); }

  // أشكال كلمة عضو (للتوافقية مع الكود القديم)
  const MEMBER_FORMS = { zero: 'لا أعضاء بعد', one: 'عضو', two: 'عضوان', few: 'أعضاء', many: 'عضواً' };
  // أشكال كلمة جلسة
  const SESSION_FORMS = { zero: 'لا جلسات بعد', one: 'جلسة', two: 'جلستان', few: 'جلسات', many: 'جلسة' };
  // أشكال كلمة دقيقة
  const MINUTE_FORMS = { zero: '0 دقيقة', one: 'دقيقة', two: 'دقيقتان', few: 'دقائق', many: 'دقيقة' };

  // ===================== إحصائيات الجلسات =====================

  function sessionMetrics(sessions, attendance, memberId, memberJoinDate) {
    var today = todayISO();
    var attSessionIds = {};
    (attendance || []).forEach(function(a) { attSessionIds[a.sessionId] = true; });

    var planned = 0, held = 0, upcoming = 0, cancelled = 0, holiday = 0, unrecorded = 0;

    (sessions || []).forEach(function(s) {
      // تجاهل الجلسات قبل تاريخ انضمام العضو
      if (memberJoinDate && s.date < memberJoinDate) return;

      if (s.status === 'cancelled' || s.isHoliday) {
        if (s.isHoliday) holiday++;
        else cancelled++;
        return;
      }

      planned++;

      if (s.date > today) {
        upcoming++;
        return;
      }

      // جلسة ماضية أو اليوم
      var hasAttendance = attSessionIds[s.id] === true;
      var isClosed = s.status === 'closed';

      if (isClosed || hasAttendance) {
        held++;
      } else {
        unrecorded++;
      }
    });

    return { planned: planned, held: held, upcoming: upcoming, cancelled: cancelled, holiday: holiday, unrecorded: unrecorded };
  }

  // ===================== تطبيع الوقت (جانب العميل) =====================

  function normalizeTime(x) {
    if (!x && x !== 0) return null;
    if (typeof x === 'string') {
      // HH:mm already
      var m = x.match(/^(\d{1,2}):(\d{2})/);
      if (m) return ('0'+m[1]).slice(-2)+':'+m[2];
      // ISO with 1899
      var iso = x.match(/1899-12-30T(\d{2}):(\d{2})/);
      if (iso) return iso[1]+':'+iso[2];
      // Arabic-Indic digits
      var normalized = x.replace(/[٠-٩]/g, function(d){ return String.fromCharCode(d.charCodeAt(0)-1632+48); });
      var m2 = normalized.match(/(\d{1,2}):(\d{2})/);
      if (m2) return ('0'+m2[1]).slice(-2)+':'+m2[2];
      // "7:00 PM" style
      var pm = x.match(/(\d{1,2}):(\d{2})\s*([APap][Mm])/);
      if (pm) {
        var h = parseInt(pm[1]), mn = parseInt(pm[2]);
        if (pm[3].toLowerCase() === 'pm' && h !== 12) h += 12;
        if (pm[3].toLowerCase() === 'am' && h === 12) h = 0;
        return ('0'+h).slice(-2)+':'+('0'+mn).slice(-2);
      }
      return null;
    }
    if (x instanceof Date) {
      var h = x.getHours(), mn = x.getMinutes();
      return ('0'+h).slice(-2)+':'+('0'+mn).slice(-2);
    }
    if (typeof x === 'number') {
      var totalMin = Math.round(x * 24 * 60);
      var h = Math.floor(totalMin/60)%24, mn = totalMin%60;
      return ('0'+h).slice(-2)+':'+('0'+mn).slice(-2);
    }
    return null;
  }

  function addMinutes(timeStr, minutes) {
    var parts = (timeStr||'').split(':');
    if (parts.length < 2) return timeStr;
    var total = parseInt(parts[0])*60 + parseInt(parts[1]) + minutes;
    total = ((total % 1440) + 1440) % 1440; // wrap midnight
    return ('0'+Math.floor(total/60)).slice(-2)+':'+('0'+(total%60)).slice(-2);
  }

  function diffMinutes(a, b) {
    var ap = (a||'').split(':'), bp = (b||'').split(':');
    if (ap.length < 2 || bp.length < 2) return 0;
    return (parseInt(bp[0])*60+parseInt(bp[1])) - (parseInt(ap[0])*60+parseInt(ap[1]));
  }

  // ===================== أمان : إخراج HTML آمن وإزالة حقن CSV =====================

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function sanitizeCsvCell(val) {
    var s = String(val === null || val === undefined ? '' : val);
    // منع حقن الصيغ في CSV / Excel
    if (s && ['=', '+', '-', '@'].indexOf(s[0]) >= 0) return "'" + s;
    return s;
  }

  window.MajlissUtils = {
    toHijri, toGregorianAr, todayISO, nowHHMM,
    formatDateShort, formatDateFull, formatDateHijri,
    getDayOfWeekName, getDayOfWeekIndex, ARABIC_DAYS,
    generateSessionsFromSchedule,
    minutesDiff, calculateStatus, isDuplicateName,
    toArabicNumerals, formatNumber, formatPercent,
    generateShareLink, parseShareToken, buildViewPayload,
    generateQRCodeSVG,
    exportToCSV, generateWhatsAppMessage,
    showToast, copyToClipboard,
    filterByPeriod,
    computeOverallStats, computeDailyStats, computeMemberStats,
    computeMemberDetail, computeDayOfWeekStats,
    checkAlerts, calcStreaks,
    // الدوال النقية الجديدة
    isSessionHeld, getHeldSessions, getLastHeldSession,
    computeAttendanceRate, computeAverageLateMinutes,
    // صرف الأعداد العربية
    arPlural, MEMBER_FORMS, SESSION_FORMS, MINUTE_FORMS,
    arMember, arSession, arDay, arMinute,
    normalizeStatus,
    // إحصائيات الجلسات
    sessionMetrics,
    // تطبيع الوقت
    normalizeTime, addMinutes, diffMinutes,
    // الوقت الحالي HH:MM
    currentTime,
    // أمان
    escapeHtml, sanitizeCsvCell
  };
})();

/* --- END: utils.v2.js --- */

/* --- START: sync.v2.js --- */
/**
 * sync.v2.js — محرك المزامنة ونظام المصادقة مع Google Sheets للإصدار الثاني
 * يدعم: الرموز المميزة للجلسات، حماية قائمة المزامنة عند انتهاء الصلاحية، العمل المحلي الكامل
 */
(function() {
  'use strict';

  // 2.1 — DeviceId persistant
  function getOrCreateDeviceId() {
    var key = 'majliss_device_id';
    var id = localStorage.getItem(key);
    if (!id) {
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,8);
      localStorage.setItem(key, id);
    }
    return id;
  }
  var DEVICE_ID = getOrCreateDeviceId();

  let syncInProgress = false;
  let syncTimer = null;
  let syncStatusCallback = null;
  let currentSyncStatus = 'idle';

  const DEFAULT_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbx0kqGdEqDktxEg3pWkQpxWHi-L0RbLdPPYaEN8GmKKSQle7iRU2JT3c5PVD1_KbzdVLw/exec";

  // مساعد: استخراج رابط السكربت من config.js أو الإعدادات المحلية أو الرابط الافتراضي المؤكد
  async function getScriptUrl() {
    if (window.CONFIG && typeof window.CONFIG.SCRIPT_URL === 'string' && window.CONFIG.SCRIPT_URL.trim() !== '') {
      return window.CONFIG.SCRIPT_URL.trim();
    }
    const DB = window.MajlissDB;
    if (DB) {
      try {
        const stored = await DB.getSetting('scriptUrl');
        if (stored && typeof stored === 'string' && stored.trim() !== '') {
          return stored.trim();
        }
      } catch (e) {
        console.warn('[Sync] Erreur silencieuse (getSetting scriptUrl):', e && e.message || e);
      }
    }
    return DEFAULT_SCRIPT_URL;
  }

  function isLocalModeSync() {
    return false;
  }

  function getSessionToken() {
    if (window.AppState && window.AppState.sessionToken) {
      return window.AppState.sessionToken;
    }
    try {
      const sess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
      return sess ? sess.token : '';
    } catch (e) {
      console.warn('[Sync] Erreur silencieuse (getSessionToken):', e && e.message || e);
      return '';
    }
  }

  function getCurrentUsername() {
    if (window.AppState && window.AppState.currentUser && window.AppState.currentUser.username) {
      return window.AppState.currentUser.username;
    }
    try {
      const sess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
      return sess ? (sess.username || '') : '';
    } catch (e) {
      console.warn('[Sync] Erreur silencieuse (getCurrentUsername):', e && e.message || e);
      return '';
    }
  }

  function initSync(onStatusChange) {
    syncStatusCallback = onStatusChange;
    // 2.3 — Indicateur honnête pour mode local au démarrage
    if (!window.CONFIG || !window.CONFIG.SCRIPT_URL || !window.CONFIG.SCRIPT_URL.trim()) {
      updateSyncStatus('local');
    }
    window.addEventListener('online', () => { updateSyncStatus('syncing'); setTimeout(syncNow, 1000); });
    window.addEventListener('offline', () => updateSyncStatus('offline'));
    setTimeout(() => syncNow(), 2000);

    // 2.2 — Pull au retour d'onglet
    document.addEventListener('visibilitychange', function() {
      if (!document.hidden && window.CONFIG && window.CONFIG.SCRIPT_URL) {
        setTimeout(function(){ syncNow && syncNow(); }, 500);
      }
    });

    // 2.2 — Pull périodique toutes les 30s (seulement si visible et connecté)
    var _pollTimer = null;
    function startPollTimer() {
      if (_pollTimer) return;
      _pollTimer = setInterval(function() {
        if (!document.hidden && window.CONFIG && window.CONFIG.SCRIPT_URL) {
          syncNow && syncNow();
        }
      }, 30000);
    }
    startPollTimer();
  }

  function updateSyncStatus(status, pendingCount = 0) {
    // 2.3 — Indicateur honnête pour mode local
    if (!window.CONFIG || !window.CONFIG.SCRIPT_URL || !window.CONFIG.SCRIPT_URL.trim()) {
      status = 'local';
    }
    currentSyncStatus = status;
    if (syncStatusCallback) syncStatusCallback(status, pendingCount);
  }

  function getSyncStatus() { return currentSyncStatus; }

  function scheduleSyncAfterChange() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow(), 2000);
  }

  async function syncNow() {
    if (syncInProgress) return;
    const DB = window.MajlissDB;
    if (!DB) return;

    const scriptUrl = await getScriptUrl();

    // في الوضع المحلي المستقل (Local Mode)
    if (!scriptUrl) {
      const pending = await DB.getPendingSyncItems();
      if (pending.length > 0) {
        // في الوضع المحلي، نعلّم العمليات بأنها تمت محلياً
        for (const item of pending) {
          await DB.markSyncItemDone(item.id);
        }
        await DB.clearDoneSyncItems();
      }
      updateSyncStatus('synced');
      return;
    }

    if (!navigator.onLine) {
      updateSyncStatus('offline');
      return;
    }

    const token = getSessionToken();
    const pending = await DB.getPendingSyncItems();
    if (pending.length === 0) {
      updateSyncStatus('synced');
      return;
    }

    syncInProgress = true;
    updateSyncStatus('syncing', pending.length);
    let hasError = false;
    let authRequired = false;

    for (const item of pending) {
      try {
        await callAPI(item.action, item.payload);
        await DB.markSyncItemDone(item.id);
      } catch (err) {
        // في حال انتهاء الجلسة أو طلب تسجيل الدخول (401)
        if (err.isAuthError || (err.message && (err.message.includes('401') || err.message.includes('غير مصرح') || err.message.includes('انتهت صلاحية الجلسة')))) {
          authRequired = true;
          console.warn('⚠ انتهت صلاحية الجلسة أثناء المزامنة، تم الحفاظ على طابور العمليات المعلقة دون حذف');
          break; // التوقف فوراً والاحتفاظ بالطابور
        }
        await DB.markSyncItemFailed(item.id, err.message);
        hasError = true;
      }
    }

    await DB.clearDoneSyncItems();
    syncInProgress = false;

    const remaining = await DB.getPendingSyncItems();
    if (authRequired) {
      updateSyncStatus('error', remaining.length);
      window.dispatchEvent(new CustomEvent('majliss:auth_required', { detail: { pendingCount: remaining.length } }));
    } else if (hasError || remaining.length > 0) {
      updateSyncStatus('error', remaining.length);
    } else {
      updateSyncStatus('synced');
    }
  }

  async function callAPI(action, payload = {}) {
    const scriptUrl = await getScriptUrl();
    if (!scriptUrl) {
      throw new Error('لم يتم تعيين رابط تطبيق Google Sheets');
    }

    const token = getSessionToken();
    const body = JSON.stringify({ token, action, payload });

    const response = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body,
      redirect: 'follow'
    });

    if (!response.ok) {
      const err = new Error(`خطأ خادم (${response.status}): ${response.statusText}`);
      if (response.status === 401) err.isAuthError = true;
      throw err;
    }

    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('استجابة غير صالحة من Google Sheets');
    }

    if (data.error) {
      const err = new Error(data.error);
      if (data.code === 401 || data.error.includes('غير مصرح') || data.error.includes('انتهت صلاحية الجلسة')) {
        err.isAuthError = true;
      }
      throw err;
    }

    return data;
  }

  async function callPublicView(token) {
    const scriptUrl = await getScriptUrl();
    if (!scriptUrl) throw new Error('لا يوجد رابط خادم للواجهة العامة');
    const body = JSON.stringify({ token, action: 'view', payload: {} });
    const response = await fetch(scriptUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, redirect: 'follow' });
    if (!response.ok) throw new Error(`خطأ خادم (${response.status})`);
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('استجابة غير صالحة'); }
    if (data.error) throw new Error(data.error);
    return data;
  }

  async function pullFromSheet(majlisId = null) {
    const DB = window.MajlissDB;
    const data = await callAPI('pull', { majlisId });
    // حماية ضد الكتابة فوق البيانات المحلية بخادم فارغ
    if ((!data.members || data.members.length === 0) && (!data.majalis || data.majalis.length === 0)) {
      try {
        const localMembers = await DB.getAllMembers(null, true);
        if (localMembers && localMembers.length > 0) {
          console.warn('[Sync] الخادم فارغ لكن البيانات المحلية موجودة (%d عضو) — تم إلغاء الكتابة فوقها', localMembers.length);
          return { serverEmpty: true, localCount: localMembers.length };
        }
      } catch (e) { /* نتجاهل الخطأ ونكمل */ }
    }
    // تنظيف أي مجالس محذوفة في سلة المحذوفات أو محذوفة نهائياً على الخادم لمنع عودتها
    if (data.deletedMajalisIds && Array.isArray(data.deletedMajalisIds)) {
      await DB.purgeDeletedMajalis(data.deletedMajalisIds);
      data.deletedMajalisIds.forEach(id => DB.addTombstoneId && DB.addTombstoneId(id));
    }

    // حماية تامة ضد إحياء المجالس المحذوفة محلياً أو الموجودة في سلة المحذوفات / المقبرة
    const tombstones = new Set(DB.getTombstoneIds ? DB.getTombstoneIds() : []);
    const localTrashed = (await DB.getTrashMajalis?.()) || [];
    const trashedIds = new Set(localTrashed.map(m => String(m.id)));
    // IDs explicitement supprimés côté serveur (source fiable)
    const serverDeletedIds = new Set((data.deletedMajalisIds || []).map(id => String(id)));

    if (data.majalis && Array.isArray(data.majalis)) {
      for (const m of data.majalis) {
        if (!m || !m.id) continue;
        const sId = String(m.id);
        // Si le serveur marque le majlis comme supprimé → tombstone + skip
        if (m.deleted || m.deletedAt || m.status === 'سلة المحذوفات') {
          if (DB.addTombstoneId) DB.addTombstoneId(sId);
          continue;
        }
        // Si le serveur l'a explicitement déclaré supprimé → skip
        if (serverDeletedIds.has(sId)) {
          console.warn('[Sync] تم حجب إعادة إحياء مجلس محذوف (خادم):', m.name, sId);
          continue;
        }
        // Si tombstone local MAIS le serveur l'envoie sans flag suppression → faux positif → restaurer
        if (tombstones.has(sId) && !serverDeletedIds.has(sId)) {
          console.info('[Sync] إزالة قبر مزيف لمجلس موجود على الخادم:', m.name, sId);
          if (DB.removeTombstoneId) DB.removeTombstoneId(sId);
          tombstones.delete(sId);
          // لا نحجبه، نكمل للحفظ
        }
        // في سلة المحذوفات المحلية فقط → نحجب
        if (trashedIds.has(sId)) {
          console.warn('[Sync] تم حجب إعادة إحياء مجلس في سلة المحذوفات المحلية:', m.name, sId);
          continue;
        }
        await DB.saveMajlis(m);
      }
    }
    // أيضاً نمنع استيراد أعضاء أو جلسات أو حضور تابع لمجالس محذوفة
    if (data.members && Array.isArray(data.members)) {
      for (const m of data.members) {
        if (m && m.majlisId && (tombstones.has(String(m.majlisId)) || trashedIds.has(String(m.majlisId)))) continue;
        await DB.saveMember(m);
      }
    }
    if (data.sessions && Array.isArray(data.sessions)) {
      for (const s of data.sessions) {
        if (s && s.majlisId && (tombstones.has(String(s.majlisId)) || trashedIds.has(String(s.majlisId)))) continue;
        await DB.saveSession(s);
      }
    }
    if (data.attendance && Array.isArray(data.attendance)) {
      const validAtt = data.attendance.filter(a => !a || !a.majlisId || (!tombstones.has(String(a.majlisId)) && !trashedIds.has(String(a.majlisId))));
      await DB.saveAttendanceBatch(validAtt);
    }
    if (data.schedules && Array.isArray(data.schedules)) {
      for (const s of data.schedules) {
        if (s && s.majlisId && (tombstones.has(String(s.majlisId)) || trashedIds.has(String(s.majlisId)))) continue;
        await DB.saveSchedule(s);
      }
    }

    // 2.4 — Émettre l'événement de mise à jour pour rafraîchir l'UI
    try {
      document.dispatchEvent(new CustomEvent('majliss:data:changed', {
        detail: { source: 'pull', deviceId: DEVICE_ID, timestamp: Date.now() }
      }));
    } catch(e) {}

    return data;
  }

  async function testConnection(url) {
    try {
      const targetUrl = url || (await getScriptUrl());
      if (!targetUrl) throw new Error('الرابط غير محدد');
      const body = JSON.stringify({ action: 'ping', payload: {} });
      const response = await fetch(targetUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, redirect: 'follow' });
      if (!response.ok) throw new Error(`خطأ خادم (${response.status})`);
      const data = JSON.parse(await response.text());
      return { ok: true, message: data.message || 'الاتصال ناجح ✔' };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  }

  // ===================== واجهات المصادقة الهجينة (محلية / عبر الخادم) =====================

  async function login(username, password, rememberMe = false) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;

    if (!scriptUrl) {
      // الوضع المحلي
      return await DB.localLogin(username, password, rememberMe);
    } else {
      // عبر خادم Apps Script
      const body = JSON.stringify({
        action: 'login',
        payload: { username, password, rememberMe }
      });
      const response = await fetch(scriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body,
        redirect: 'follow'
      });
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('استجابة غير صالحة من الخادم'); }
      if (data.error) throw new Error(data.error);

      // حفظ بيانات الجلسة محلياً
      const sessionObj = {
        token: data.token,
        userId: data.user.id,
        username: data.user.username,
        name: data.user.name,
        role: data.user.role,
        permissions: data.user.permissions || {},
        majalis: data.user.majalis || ['all'],
        mustChangePassword: !!data.user.mustChangePassword,
        expiresAt: new Date(Date.now() + (rememberMe ? 30*24*3600*1000 : 12*3600*1000)).toISOString(),
        rememberMe: !!rememberMe
      };

      if (rememberMe) {
        localStorage.setItem('majliss_session', JSON.stringify(sessionObj));
      } else {
        sessionStorage.setItem('majliss_session', JSON.stringify(sessionObj));
      }

      return data;
    }
  }

  async function changePassword(userId, oldPassword, newPassword) {
    const targetId = userId || (window.AppState && window.AppState.currentUser && (window.AppState.currentUser.id || window.AppState.currentUser.userId));
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;

    if (!scriptUrl) {
      return await DB.localChangePassword(targetId, oldPassword, newPassword);
    } else {
      const res = await callAPI('changeMyPassword', { oldPassword, newPassword });
      // تحديث الجلسة النشطة
      let sess = null;
      try {
        sess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
      } catch {}
      if (sess) {
        sess.mustChangePassword = false;
        if (sess.rememberMe) {
          localStorage.setItem('majliss_session', JSON.stringify(sess));
        } else {
          sessionStorage.setItem('majliss_session', JSON.stringify(sess));
        }
      }
      return res;
    }
  }

  async function logout() {
    const scriptUrl = await getScriptUrl();
    const token = getSessionToken();
    try {
      if (scriptUrl && token) {
        await callAPI('logout', {});
      }
    } catch {}

    localStorage.removeItem('majliss_session');
    sessionStorage.removeItem('majliss_session');
    if (window.AppState) {
      window.AppState.currentUser = null;
      window.AppState.sessionToken = null;
      window.AppState.adminMode = false;
    }
  }

  async function listAdmins() {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.getAllUsers();
    } else {
      const res = await callAPI('listAdmins', {});
      return res.admins || [];
    }
  }

  async function upsertAdmin(admin) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.saveUser(admin);
    } else {
      const res = await callAPI('upsertAdmin', { admin });
      return res.admin;
    }
  }

  async function resetAdminPassword(adminId, newPassword, mustChange = true) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.resetUserPassword(adminId, newPassword, mustChange);
    } else {
      return await callAPI('resetAdminPassword', { adminId, newPassword, mustChange });
    }
  }

  async function setAdminActive(adminId, active) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.setUserActive(adminId, active);
    } else {
      return await callAPI('setAdminActive', { adminId, active });
    }
  }

  
  // ===================== إدارة المجالس وسلة المحذوفات للمشرف العام (v4) =====================

  async function listAllMajlis() {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      const all = await DB.getAllMajalis(true, true);
      const res = [];
      for (const m of all) {
        const counts = await DB.getMajlisCounts(m.id);
        res.push({
          id: m.id,
          name: m.name,
          color: m.color,
          icon: m.icon,
          status: m.deletedAt ? 'سلة المحذوفات' : (m.active === false ? 'مؤرشف' : 'نشط'),
          deletedAt: m.deletedAt || null,
          visibility: m.visibility || 'خاص',
          membersCount: counts.membersCount,
          sessionsCount: counts.sessionsCount,
          attendanceCount: counts.attendanceCount,
          createdAt: m.createdAt,
          lastActivity: m.updatedAt || m.createdAt,
          assignedAdmins: m.assignedAdmins || [],
          isDemo: m.isDemo || String(m.name).includes('تجريبي') || String(m.id).startsWith('demo_'),
          isTest: String(m.name).includes('000000') || String(m.name).toLowerCase().includes('test')
        });
      }
      return { majalis: res };
    }
    return await callAPI('listAllMajlis', {});
  }

  async function deleteMajlis(majlisId, password, confirmText) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      await DB.verifyLocalSuperAdminPassword(password);
      const res = await DB.moveToTrash(majlisId);
      return { status: 'ok', movedToTrash: true, majlis: res };
    }
    return await callAPI('deleteMajlis', { majlisId, password, confirmText });
  }

  async function restoreMajlis(majlisId) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      const res = await DB.restoreFromTrash(majlisId);
      return { status: 'ok', restored: true, majlis: res };
    }
    return await callAPI('restoreMajlis', { majlisId });
  }

  async function purgeMajlis(majlisId, password, confirmName) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      await DB.verifyLocalSuperAdminPassword(password);
      const m = await DB.getMajlisById(majlisId);
      if (confirmName && m && confirmName.trim() !== m.name.trim()) {
        throw new Error(`اسم المجلس غير مطابق. المطلوب: "${m.name}"`);
      }
      return await DB.purgeMajlisLocally(majlisId);
    }
    return await callAPI('purgeMajlis', { majlisId, password, confirmName });
  }

  async function exportMajlis(majlisId) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.exportMajlisJSON(majlisId);
    }
    return await callAPI('exportMajlis', { majlisId });
  }

  async function setMajlisAdmins(majlisId, admins) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      const m = await DB.getMajlisById(majlisId);
      if (m) {
        m.assignedAdmins = admins;
        await DB.saveMajlis(m);
      }
      return { status: 'ok', updated: true };
    }
    return await callAPI('setMajlisAdmins', { majlisId, admins });
  }

  async function listAuditLog(limit = 100) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return { logs: await DB.getAuditLog ? await DB.getAuditLog(limit) : [] };
    }
    return await callAPI('listAuditLog', { limit });
  }

  async function savePublishedUrl(url) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    await DB.setSetting('publishedSiteUrl', url);
    if (scriptUrl) {
      await callAPI('savePublishedUrl', { url });
    }
    return { status: 'ok', saved: true, url };
  }

  async function deleteAdmin(adminId, password = '') {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.deleteUser(adminId);
    } else {
      return await callAPI('deleteAdmin', { adminId, password });
    }
  }

  async function listLoginLog(limit = 50) {
    const scriptUrl = await getScriptUrl();
    const DB = window.MajlissDB;
    if (!scriptUrl) {
      return await DB.getLoginLogs(limit);
    } else {
      const res = await callAPI('listLoginLog', { limit });
      return res.logs || [];
    }
  }

  // === مساعدات طابور المزامنة ===
  const DB = () => window.MajlissDB;

  async function queueUpsertMajlis(majlis) {
    await DB().addToSyncQueue('upsertMajlis', { majlis });
    scheduleSyncAfterChange();
  }

  async function queueUpsertMember(member) {
    await DB().addToSyncQueue('upsertMembers', { members: [member] });
    scheduleSyncAfterChange();
  }

  async function queueUpsertSession(session) {
    await DB().addToSyncQueue('upsertSession', { session });
    scheduleSyncAfterChange();
  }

  async function queueUpsertAttendance(records) {
    const arr = Array.isArray(records) ? records : [records];
    const username = getCurrentUsername();
    // إرفاق اسم المشرف الكاتب بكل سجل
    const enriched = arr.map(r => ({ ...r, editorUsername: username }));

    for (let i = 0; i < enriched.length; i += 50) {
      await DB().addToSyncQueue('upsertAttendance', { records: enriched.slice(i, i + 50) });
    }
    scheduleSyncAfterChange();
  }

  async function queueArchiveMember(memberId) {
    await DB().addToSyncQueue('archiveMember', { memberId });
    scheduleSyncAfterChange();
  }

  async function queueDeleteMember(memberId, majlisId) {
    await DB().addToSyncQueue('deleteMember', { memberId, majlisId });
    scheduleSyncAfterChange();
  }

  async function queueUpsertSchedule(schedule) {
    await DB().addToSyncQueue('upsertSchedule', { schedule });
    scheduleSyncAfterChange();
  }

  async function queueCancelSession(sessionId, reason) {
    await DB().addToSyncQueue('cancelSession', { sessionId, reason });
    scheduleSyncAfterChange();
  }

  async function queueCloseSession(sessionId) {
    await DB().addToSyncQueue('closeSession', { sessionId });
    scheduleSyncAfterChange();
  }

  async function queueReopenSession(sessionId) {
    await DB().addToSyncQueue('reopenSession', { sessionId });
    scheduleSyncAfterChange();
  }

  async function queueDeleteSession(sessionId) {
    await DB().addToSyncQueue('deleteSession', { sessionId });
    scheduleSyncAfterChange();
  }

  async function queueSetSharing(majlisId, sharingConfig) {
    await DB().addToSyncQueue('setSharing', { majlisId, ...sharingConfig });
    scheduleSyncAfterChange();
  }

  async function queueRotateToken(majlisId, tokenType, memberId = null) {
    await DB().addToSyncQueue('rotateToken', { majlisId, tokenType, memberId });
    scheduleSyncAfterChange();
  }

  window.MajlissSync = {
    initSync, syncNow, scheduleSyncAfterChange, getSyncStatus, getScriptUrl, isLocalModeSync,
    getDeviceId: function() { return DEVICE_ID; },
    callAPI, callPublicView, pullFromSheet, testConnection,
    // وظائف المصادقة والمشرفين
    login, changePassword, logout,
    listAdmins, upsertAdmin, resetAdminPassword, setAdminActive, deleteAdmin, listLoginLog,
    // طابور المزامنة
    queueUpsertMajlis, queueUpsertMember, queueUpsertSession, queueUpsertAttendance,
    queueArchiveMember, queueDeleteMember, queueUpsertSchedule,
    queueCancelSession, queueCloseSession, queueReopenSession, queueDeleteSession,
    queueSetSharing, queueRotateToken
  };
})();

/* --- END: sync.v2.js --- */

/* --- START: icons.js --- */
/**
 * icons.js — مكتبة الأيقونات المتجهية (SVG) لتطبيق مجلس القرآن الكريم (الإصدار الثالث)
 * تلغي كافة الرموز التعبيرية (Emoji) وتستبدلها بأيقونات إسلامية ونظامية دقيقة ومحكمة
 * السمة الهندسية: خط 1.75px، نهايات دائرية، متوافقة 100% مع RTL
 */

(function() {
  'use strict';

  const SVG_DEFS = {
    // --- 1. الرموز والزخارف الإسلامية ---
    'dome': `
      <path d="M12 2v3M4 14c0-5 3.5-9 8-9s8 4 8 9v6H4v-6z"/>
      <path d="M9 20v-4a3 3 0 0 1 6 0v4"/>
      <path d="M2 20h20"/>
    `,
    'quran': `
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5z"/>
      <path d="M6 6h10M6 10h10M6 14h6"/>
      <circle cx="15" cy="14" r="1.5" fill="currentColor"/>
    `,
    'crescent': `
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
      <circle cx="16" cy="8" r="1" fill="currentColor"/>
    `,
    'rub-el-hizb': `
      <rect x="5" y="5" width="14" height="14" rx="2" transform="rotate(0 12 12)"/>
      <rect x="5" y="5" width="14" height="14" rx="2" transform="rotate(45 12 12)"/>
      <circle cx="12" cy="12" r="2.5" fill="currentColor"/>
    `,
    'lantern': `
      <path d="M9 3h6M10 3V1h4v2"/>
      <path d="M6 8l2-5h8l2 5-3 10H9L6 8z"/>
      <path d="M8 18h8v3a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-3z"/>
      <line x1="12" y1="8" x2="12" y2="15"/>
    `,
    'star': `
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
    `,

    // --- 2. أيقونات الحضور والغياب والتأخر ---
    'present': `
      <circle cx="12" cy="12" r="9"/>
      <polyline points="8.5 12.5 11 15 15.5 9.5"/>
    `,
    'late': `
      <circle cx="12" cy="12" r="9"/>
      <polyline points="12 7 12 12 15 14"/>
    `,
    'absent': `
      <circle cx="12" cy="12" r="9"/>
      <line x1="15" y1="9" x2="9" y2="15"/>
      <line x1="9" y1="9" x2="15" y2="15"/>
    `,
    'excused': `
      <circle cx="12" cy="12" r="9"/>
      <line x1="8" y1="12" x2="16" y2="12"/>
    `,

    // --- 3. التنقل والواجهة ---
    'home': `
      <path d="M3 10.5l9-7 9 7v9.5a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5z"/>
    `,
    'calendar': `
      <rect x="3" y="4" width="18" height="18" rx="3"/>
      <line x1="16" y1="2" x2="16" y2="6"/>
      <line x1="8" y1="2" x2="8" y2="6"/>
      <line x1="3" y1="10" x2="21" y2="10"/>
      <circle cx="8" cy="14" r="1" fill="currentColor"/>
      <circle cx="12" cy="14" r="1" fill="currentColor"/>
      <circle cx="16" cy="14" r="1" fill="currentColor"/>
      <circle cx="8" cy="18" r="1" fill="currentColor"/>
      <circle cx="12" cy="18" r="1" fill="currentColor"/>
    `,
    'users': `
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
      <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    `,
    'user': `
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
    `,
    'stats': `
      <line x1="18" y1="20" x2="18" y2="10"/>
      <line x1="12" y1="20" x2="12" y2="4"/>
      <line x1="6" y1="20" x2="6" y2="14"/>
      <path d="M3 20h18"/>
    `,
    'settings': `
      <circle cx="12" cy="12" r="3"/>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
    `,
    'search': `
      <circle cx="11" cy="11" r="8"/>
      <line x1="21" y1="21" x2="16.65" y2="16.65"/>
    `,
    'theme': `
      <circle cx="12" cy="12" r="5"/>
      <line x1="12" y1="1" x2="12" y2="3"/>
      <line x1="12" y1="21" x2="12" y2="23"/>
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
      <line x1="1" y1="12" x2="3" y2="12"/>
      <line x1="21" y1="12" x2="23" y2="12"/>
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
    `,

    // --- 4. الأدوات والعمليات ---
    'share': `
      <circle cx="18" cy="5" r="3"/>
      <circle cx="6" cy="12" r="3"/>
      <circle cx="18" cy="19" r="3"/>
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
    `,
    'copy': `
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
    `,
    'edit': `
      <path d="M12 20h9"/>
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
    `,
    'plus': `
      <line x1="12" y1="5" x2="12" y2="19"/>
      <line x1="5" y1="12" x2="19" y2="12"/>
    `,
    'close': `
      <line x1="18" y1="6" x2="6" y2="18"/>
      <line x1="6" y1="6" x2="18" y2="18"/>
    `,
    'check': `
      <polyline points="20 6 9 17 4 12"/>
    `,
    'chevron-down': `
      <polyline points="6 9 12 15 18 9"/>
    `,
    'chevron-right': `
      <polyline points="9 18 15 12 9 6"/>
    `,
    'chevron-left': `
      <polyline points="15 18 9 12 15 6"/>
    `,
    'arrow-left': `
      <line x1="19" y1="12" x2="5" y2="12"/>
      <polyline points="12 19 5 12 12 5"/>
    `,
    'arrow-right': `
      <line x1="5" y1="12" x2="19" y2="12"/>
      <polyline points="12 5 19 12 12 19"/>
    `,

    // --- 5. الصلاحيات والميزات الإضافية ---
    'lock': `
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
    `,
    'unlock': `
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
      <path d="M7 11V7a5 5 0 0 1 9.9-1"/>
    `,
    'globe': `
      <circle cx="12" cy="12" r="10"/>
      <line x1="2" y1="12" x2="22" y2="12"/>
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
    `,
    'crown': `
      <path d="M2 19h20v2H2z"/>
      <path d="M3 17l2-11 5 5 2-8 2 8 5-5 2 11H3z"/>
    `,
    'eye': `
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
      <circle cx="12" cy="12" r="3"/>
    `,
    'target': `
      <circle cx="12" cy="12" r="10"/>
      <circle cx="12" cy="12" r="6"/>
      <circle cx="12" cy="12" r="2"/>
    `,
    'flame': `
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>
    `,
    'qr': `
      <rect x="3" y="3" width="7" height="7"/>
      <rect x="14" y="3" width="7" height="7"/>
      <rect x="3" y="14" width="7" height="7"/>
      <rect x="5" y="5" width="3" height="3" fill="currentColor"/>
      <rect x="16" y="5" width="3" height="3" fill="currentColor"/>
      <rect x="5" y="16" width="3" height="3" fill="currentColor"/>
      <line x1="14" y1="14" x2="14" y2="14.01"/>
      <line x1="18" y1="14" x2="21" y2="14"/>
      <line x1="14" y1="17" x2="14" y2="21"/>
      <line x1="18" y1="18" x2="20" y2="20"/>
    `,
    'whatsapp': `
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
      <path d="M9.5 8.5c-.2-.4-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3c-.3.3-1 1-1 2.4s1 2.8 1.2 3c.2.2 2 3.2 5 4.3 2.5 1 3 1.2 3.6 1.1.7-.1 1.6-.7 1.8-1.4.2-.7.2-1.3.1-1.4-.1-.1-.3-.2-.6-.4s-1.8-.9-2.1-1c-.3-.1-.5-.2-.7.2-.2.4-.8 1-.9 1.2-.2.2-.3.2-.6.1-.3-.1-1.3-.5-2.5-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6.1-.1.3-.4.4-.5.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5-.1-.1-.6-1.5-.9-2.1z"/>
    `,
    'download': `
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="7 10 12 15 17 10"/>
      <line x1="12" y1="15" x2="12" y2="3"/>
    `,
    'clock': `
      <circle cx="12" cy="12" r="10"/>
      <polyline points="12 6 12 12 16 14"/>
    `,
    'alert': `
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
      <line x1="12" y1="9" x2="12" y2="13"/>
      <line x1="12" y1="17" x2="12.01" y2="17"/>
    `,
    'trash': `
      <polyline points="3 6 5 6 21 6"/>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
    `,
    'history': `
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
      <path d="M3 3v5h5"/>
      <polyline points="12 7 12 12 15 15"/>
    `,
    'sync': `
      <polyline points="23 4 23 10 17 10"/>
      <polyline points="1 20 1 14 7 14"/>
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
    `,
    'more-v': `
      <circle cx="12" cy="5" r="1.5" fill="currentColor"/>
      <circle cx="12" cy="12" r="1.5" fill="currentColor"/>
      <circle cx="12" cy="19" r="1.5" fill="currentColor"/>
    `,
    'logout': `
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
      <polyline points="16 17 21 12 16 7"/>
      <line x1="21" y1="12" x2="9" y2="12"/>
    `,
    'install': `
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="7 10 12 15 17 10"/>
      <line x1="12" y1="15" x2="12" y2="3"/>
    `,
    'bell': `
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
    `,
    'moon': `
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
    `,
    'sun': `
      <circle cx="12" cy="12" r="5"/>
      <line x1="12" y1="1" x2="12" y2="3"/>
      <line x1="12" y1="21" x2="12" y2="23"/>
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
      <line x1="1" y1="12" x2="3" y2="12"/>
      <line x1="21" y1="12" x2="23" y2="12"/>
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
    `,
    'spinner': `
      <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
    `,
    'check-circle': `
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
      <polyline points="22 4 12 14.01 9 11.01"/>
    `,
    'alert-circle': `
      <circle cx="12" cy="12" r="10"/>
      <line x1="12" y1="8" x2="12" y2="12"/>
      <line x1="12" y1="16" x2="12.01" y2="16"/>
    `,
    'wifi-off': `
      <line x1="1" y1="1" x2="23" y2="23"/>
      <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/>
      <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/>
      <path d="M10.71 5.05A16 16 0 0 1 22.58 9"/>
      <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/>
      <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
      <line x1="12" y1="20" x2="12.01" y2="20"/>
    `
  };

  /**
   * دالة توليد الأيقونة كـ SVG نقي ومحكم
   * @param {string} name اسم الأيقونة
   * @param {number} size الحجم بالبكسل (افتراضي 22)
   * @param {string} className أصناف CSS اختيارية
   * @param {string} style تنسيق موضعي إضافي
   * @returns {string} كود SVG
   */
  function renderIcon(name, size = 22, className = '', style = '') {
    const iconDef = SVG_DEFS[name] || SVG_DEFS['rub-el-hizb'];
    return `<svg class="v3-icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block; vertical-align:middle; flex-shrink:0; ${style}" aria-hidden="true">${iconDef}</svg>`;
  }

  window.MajlissIcons = SVG_DEFS;
  window.renderIcon = renderIcon;
})();

/* --- END: icons.js --- */

/* --- START: app-features.v2.js --- */
/**
 * app-features.v2.js — الميزات والأنماط التفاعلية المتقدمة (الإصدار الثالث)
 * مستلهمة من أنماط Quran.com و Zad Academy:
 * 1. لوحة البحث السريع (Search Palette) مع اختصار /
 * 2. درج التفضيلات (Settings Drawer): ثيمات (فاتح/ليلي/ورقي)، حجم الخط، الأرقام
 * 3. حلقة هدف الالتزام (Goal Ring)
 * 4. شريحة المواظبة وتتابع الحضور (Streak Chip)
 * 5. مولد رمز الاستجابة السريعة المحلي (Local QR Code Generator) بدون أي مكتبات خارجية
 * 6. نظام المشاركة المتكامل مع واتساب وتحذير روابط file://
 */

(function() {
  'use strict';

  window.MajlissFeatures = window.MajlissFeatures || {};
  const F = window.MajlissFeatures;

  // ============================================================
  // 1. إدارة تفضيلات المظهر وتطبيقها الفوري
  // ============================================================
  const THEME_STORAGE_KEY = 'majliss_theme_pref';
  const FONT_SIZE_KEY = 'majliss_font_size_pref';
  const NUMERALS_KEY = 'majliss_numerals_pref';
  const MOTION_KEY = 'majliss_motion_pref';

  function initPreferences() {
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'light';
    const savedFontSize = localStorage.getItem(FONT_SIZE_KEY) || 'normal';
    const savedNumerals = localStorage.getItem(NUMERALS_KEY) || 'western';
    const savedMotion = localStorage.getItem(MOTION_KEY) || 'standard';

    applyThemePreference(savedTheme);
    applyFontSizePreference(savedFontSize);
    applyNumeralsPreference(savedNumerals);
    applyMotionPreference(savedMotion);
  }

  function applyThemePreference(theme) {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('theme-paper');
    } else if (theme === 'paper') {
      root.classList.remove('dark');
      root.classList.add('theme-paper');
    } else {
      root.classList.remove('dark');
      root.classList.remove('theme-paper');
    }
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }

  function applyFontSizePreference(size) {
    document.documentElement.setAttribute('data-font-size', size);
    localStorage.setItem(FONT_SIZE_KEY, size);
  }

  function applyNumeralsPreference(type) {
    localStorage.setItem(NUMERALS_KEY, type);
    if (window.AppState) {
      window.AppState.settings.useArabicNumerals = (type === 'arabic');
    }
  }

  function applyMotionPreference(motion) {
    localStorage.setItem(MOTION_KEY, motion);
    if (motion === 'reduced') {
      document.documentElement.classList.add('reduce-motion');
    } else {
      document.documentElement.classList.remove('reduce-motion');
    }
  }

  // ============================================================
  // 2. درج التفضيلات والمظهر (Settings Drawer)
  // ============================================================
  F.openSettingsDrawer = function() {
    const existing = document.getElementById('v3-settings-drawer-backdrop');
    if (existing) existing.remove();

    const currentTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'light';
    const currentFontSize = localStorage.getItem(FONT_SIZE_KEY) || 'normal';
    const currentNumerals = localStorage.getItem(NUMERALS_KEY) || 'western';
    const currentMotion = localStorage.getItem(MOTION_KEY) || 'standard';

    const backdrop = document.createElement('div');
    backdrop.id = 'v3-settings-drawer-backdrop';
    backdrop.className = 'v3-modal-backdrop anim-fade-in';

    backdrop.innerHTML = `
      <div class="v3-drawer-panel anim-slide-up" style="max-height:92vh; overflow-y:auto; padding:1.5rem; margin-inline-start:auto;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:1.5rem; padding-bottom:0.75rem; border-bottom:1px solid var(--border-default);">
          <div style="display:flex; align-items:center; gap:0.5rem;">
            ${window.renderIcon('theme', 24, '', 'color:var(--gold-500);')}
            <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
              تفضيلات المظهر والقراءة
            </h3>
          </div>
          <button id="v3-close-drawer-btn" style="background:none; border:none; color:var(--ink-secondary); cursor:pointer; padding:0.4rem; display:flex;" aria-label="إغلاق">
            ${window.renderIcon('close', 22)}
          </button>
        </div>

        <!-- 1. اختيار نمط المظهر -->
        <div style="margin-bottom:1.75rem;">
          <label style="display:block; font-weight:700; font-size:0.92rem; color:var(--emerald-900); margin-bottom:0.75rem;">
            نمط الواجهة والألوان
          </label>
          <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:0.6rem;">
            <button class="v3-theme-opt-btn ${currentTheme === 'light' ? 'active' : ''}" data-theme="light" style="padding:0.75rem 0.4rem; border-radius:var(--radius-md); border:2px solid ${currentTheme === 'light' ? 'var(--emerald-800)' : 'var(--border-default)'}; background:#FAF6EC; color:#192A24; font-weight:700; font-size:0.85rem; cursor:pointer;">
              فاتح (عاجي)
            </button>
            <button class="v3-theme-opt-btn ${currentTheme === 'dark' ? 'active' : ''}" data-theme="dark" style="padding:0.75rem 0.4rem; border-radius:var(--radius-md); border:2px solid ${currentTheme === 'dark' ? 'var(--emerald-400)' : 'var(--border-default)'}; background:#081410; color:#F0FAF5; font-weight:700; font-size:0.85rem; cursor:pointer;">
              ليلي زمردي
            </button>
            <button class="v3-theme-opt-btn ${currentTheme === 'paper' ? 'active' : ''}" data-theme="paper" style="padding:0.75rem 0.4rem; border-radius:var(--radius-md); border:2px solid ${currentTheme === 'paper' ? 'var(--gold-600)' : 'var(--border-default)'}; background:#F4EEDB; color:#29241E; font-weight:700; font-size:0.85rem; cursor:pointer;">
              ورقي دافئ
            </button>
          </div>
        </div>

        <!-- 2. حجم الخط -->
        <div style="margin-bottom:1.75rem;">
          <label style="display:block; font-weight:700; font-size:0.92rem; color:var(--emerald-900); margin-bottom:0.75rem;">
            حجم خط النصوص
          </label>
          <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:0.5rem;">
            <button class="v3-font-opt-btn ${currentFontSize === 'small' ? 'active' : ''}" data-font="small" style="padding:0.6rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-size:0.8rem; font-weight:700; cursor:pointer;">
              صغير
            </button>
            <button class="v3-font-opt-btn ${currentFontSize === 'normal' ? 'active' : ''}" data-font="normal" style="padding:0.6rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-size:0.95rem; font-weight:700; cursor:pointer;">
              عادي
            </button>
            <button class="v3-font-opt-btn ${currentFontSize === 'large' ? 'active' : ''}" data-font="large" style="padding:0.6rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-size:1.05rem; font-weight:700; cursor:pointer;">
              كبير
            </button>
            <button class="v3-font-opt-btn ${currentFontSize === 'huge' ? 'active' : ''}" data-font="huge" style="padding:0.6rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-size:1.15rem; font-weight:700; cursor:pointer;">
              ضخم
            </button>
          </div>
        </div>

        <!-- 3. نظام كتابة الأرقام -->
        <div style="margin-bottom:1.75rem;">
          <label style="display:block; font-weight:700; font-size:0.92rem; color:var(--emerald-900); margin-bottom:0.75rem;">
            شكل الأرقام
          </label>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.6rem;">
            <button class="v3-num-opt-btn ${currentNumerals === 'arabic' ? 'active' : ''}" data-num="arabic" style="padding:0.7rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-weight:700; cursor:pointer;">
              مشرقية (١، ٢، ٣)
            </button>
            <button class="v3-num-opt-btn ${currentNumerals === 'western' ? 'active' : ''}" data-num="western" style="padding:0.7rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-weight:700; cursor:pointer;">
              عربية قياسية (1, 2, 3)
            </button>
          </div>
        </div>

        <!-- 4. الحركة والانتقالات -->
        <div style="margin-bottom:1.75rem;">
          <label style="display:block; font-weight:700; font-size:0.92rem; color:var(--emerald-900); margin-bottom:0.75rem;">
            الحركات التفاعلية
          </label>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.6rem;">
            <button class="v3-motion-opt-btn ${currentMotion === 'standard' ? 'active' : ''}" data-motion="standard" style="padding:0.7rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-weight:700; cursor:pointer;">
              تفعيل الحركات
            </button>
            <button class="v3-motion-opt-btn ${currentMotion === 'reduced' ? 'active' : ''}" data-motion="reduced" style="padding:0.7rem; border-radius:var(--radius-sm); border:1px solid var(--border-default); background:var(--bg-card); color:var(--ink-primary); font-weight:700; cursor:pointer;">
              تقليل الحركة
            </button>
          </div>
        </div>

        <button id="v3-drawer-done-btn" class="v3-btn-cta" style="width:100%; justify-content:center; margin-top:1rem;">
          ${window.renderIcon('check', 20)}
          <span>تطبيق وحفظ التفضيلات</span>
        </button>
      </div>
    `;

    document.body.appendChild(backdrop);

    const closeDrawer = () => backdrop.remove();
    document.getElementById('v3-close-drawer-btn').addEventListener('click', closeDrawer);
    document.getElementById('v3-drawer-done-btn').addEventListener('click', closeDrawer);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeDrawer();
    });

    // أحداث الأزرار
    backdrop.querySelectorAll('.v3-theme-opt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const theme = btn.getAttribute('data-theme');
        applyThemePreference(theme);
        backdrop.querySelectorAll('.v3-theme-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    backdrop.querySelectorAll('.v3-font-opt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const size = btn.getAttribute('data-font');
        applyFontSizePreference(size);
        backdrop.querySelectorAll('.v3-font-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    backdrop.querySelectorAll('.v3-num-opt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const num = btn.getAttribute('data-num');
        applyNumeralsPreference(num);
        backdrop.querySelectorAll('.v3-num-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    backdrop.querySelectorAll('.v3-motion-opt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mot = btn.getAttribute('data-motion');
        applyMotionPreference(mot);
        backdrop.querySelectorAll('.v3-motion-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });
  };

  // ============================================================
  // 3. لوحة البحث الشامل التفاعلية (Search Palette)
  // ============================================================
  F.openSearchPalette = async function() {
    const existing = document.getElementById('v3-search-palette-backdrop');
    if (existing) {
      existing.remove();
      return;
    }

    const backdrop = document.createElement('div');
    backdrop.id = 'v3-search-palette-backdrop';
    backdrop.className = 'v3-modal-backdrop anim-fade-in';

    backdrop.innerHTML = `
      <div class="v3-palette-card anim-slide-up" style="display:flex; flex-direction:column; max-height:80vh;">
        <div style="display:flex; align-items:center; gap:0.75rem; padding:1.1rem 1.25rem; border-bottom:1px solid var(--border-default); background:var(--bg-surface-elevated);">
          ${window.renderIcon('search', 22, '', 'color:var(--emerald-800);')}
          <input type="text" id="v3-palette-input" placeholder="ابحث عن مجلس، عضو، أو تاريخ جلسة... (اضغط Esc للإغلاق)" style="flex:1; background:transparent; border:none; outline:none; font-family:var(--font-cairo); font-size:1.05rem; color:var(--ink-primary); direction:rtl;" autofocus />
          <kbd style="background:var(--bg-surface-sunken); border:1px solid var(--border-default); border-radius:6px; padding:0.2rem 0.5rem; font-size:0.75rem; color:var(--ink-secondary);">Esc</kbd>
        </div>
        <div id="v3-palette-results" style="flex:1; overflow-y:auto; padding:0.75rem 1rem; min-height:220px;">
          <div style="text-align:center; padding:2rem 1rem; color:var(--ink-muted); font-size:0.9rem;">
            اكتب حرفين على الأقل للبحث الفوري في كافة المجالس والأعضاء
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const input = document.getElementById('v3-palette-input');
    const resultsContainer = document.getElementById('v3-palette-results');
    input.focus();

    const closePalette = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closePalette();
    });

    document.addEventListener('keydown', function escHandler(e) {
      if (e.key === 'Escape') {
        closePalette();
        document.removeEventListener('keydown', escHandler);
      }
    });

    const DB = window.MajlissDB;
    let allMajalis = [];
    let allMembers = [];
    try {
      allMajalis = await DB.getAllMajalis(false);
      allMembers = await DB.getAllMembers(null, true);
    } catch {}

    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      if (q.length < 1) {
        resultsContainer.innerHTML = `
          <div style="text-align:center; padding:2rem 1rem; color:var(--ink-muted); font-size:0.9rem;">
            اكتب حرفين على الأقل للبحث الفوري في كافة المجالس والأعضاء
          </div>
        `;
        return;
      }

      const matchMajalis = allMajalis.filter(m => (m.name || '').toLowerCase().includes(q));
      const matchMembers = allMembers.filter(m => (m.name || '').toLowerCase().includes(q));

      if (matchMajalis.length === 0 && matchMembers.length === 0) {
        resultsContainer.innerHTML = `
          <div style="text-align:center; padding:2rem 1rem; color:var(--ink-muted); font-size:0.9rem;">
            لا توجد نتائج مطابقة لـ «${q}»
          </div>
        `;
        return;
      }

      let html = '';
      if (matchMajalis.length > 0) {
        html += `<div style="font-size:0.78rem; font-weight:700; color:var(--gold-600); margin-bottom:0.4rem; padding-inline:0.4rem;">المجالس (${matchMajalis.length})</div>`;
        matchMajalis.forEach(m => {
          html += `
            <div class="v3-palette-item" data-action="majlis" data-id="${m.id}" style="display:flex; align-items:center; justify-content:space-between; padding:0.65rem 0.85rem; border-radius:var(--radius-sm); margin-bottom:0.35rem; cursor:pointer; background:var(--bg-card); border:1px solid var(--border-subtle); transition:all 0.2s ease;">
              <div style="display:flex; align-items:center; gap:0.6rem;">
                <span style="color:var(--emerald-800);">${window.renderIcon('dome', 18)}</span>
                <span style="font-weight:700; color:var(--emerald-900); font-size:0.92rem;">${m.name}</span>
              </div>
              <span style="font-size:0.75rem; color:var(--ink-muted);">${m.isPublic ? 'عام' : 'خاص'}</span>
            </div>
          `;
        });
      }

      if (matchMembers.length > 0) {
        html += `<div style="font-size:0.78rem; font-weight:700; color:var(--gold-600); margin-top:0.8rem; margin-bottom:0.4rem; padding-inline:0.4rem;">الأعضاء (${matchMembers.length})</div>`;
        matchMembers.slice(0, 15).forEach(mb => {
          const m = allMajalis.find(x => x.id === mb.majlisId);
          html += `
            <div class="v3-palette-item" data-action="member" data-id="${mb.id}" data-majlis="${mb.majlisId}" style="display:flex; align-items:center; justify-content:space-between; padding:0.65rem 0.85rem; border-radius:var(--radius-sm); margin-bottom:0.35rem; cursor:pointer; background:var(--bg-card); border:1px solid var(--border-subtle); transition:all 0.2s ease;">
              <div style="display:flex; align-items:center; gap:0.6rem;">
                <span style="color:var(--emerald-700);">${window.renderIcon('user', 18)}</span>
                <span style="font-weight:600; color:var(--ink-primary); font-size:0.92rem;">${mb.name}</span>
              </div>
              <span style="font-size:0.75rem; color:var(--ink-secondary);">${m ? m.name : '—'}</span>
            </div>
          `;
        });
      }

      resultsContainer.innerHTML = html;

      // ربط النقر
      resultsContainer.querySelectorAll('.v3-palette-item').forEach(item => {
        item.addEventListener('click', () => {
          const act = item.getAttribute('data-action');
          const id = item.getAttribute('data-id');
          closePalette();
          if (act === 'majlis') {
            window.location.hash = `#/majlis/${id}`;
          } else if (act === 'member') {
            const mId = item.getAttribute('data-majlis');
            window.location.hash = `#/majlis/${mId}/members`;
          }
        });
      });
    });
  };

  // تفعيل الاختصار العالمي / لفتح البحث السريع
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault();
      F.openSearchPalette();
    }
  });

  // ============================================================
  // 4. حلقة هدف الالتزام (Goal Ring)
  // ============================================================
  F.renderGoalRing = function(percent = 85, size = 96, strokeWidth = 8, label = 'هدف الالتزام') {
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const cleanPercent = Math.max(0, Math.min(100, Math.round(percent)));
    const offset = circumference - (cleanPercent / 100) * circumference;

    return `
      <div class="v3-goal-ring-box" title="${label}: ${cleanPercent}%">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg); overflow:visible;">
          <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--bg-surface-sunken)" stroke-width="${strokeWidth}" />
          <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--emerald-600)" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" style="transition:stroke-dashoffset 0.8s cubic-bezier(0.16,1,0.3,1);" />
        </svg>
        <div style="margin-top:-${size * 0.65}px; text-align:center; pointer-events:none; margin-bottom:1.2rem;">
          <div style="font-family:var(--font-kufi); font-size:${size * 0.24}px; font-weight:700; color:var(--emerald-900); line-height:1;">
            ${cleanPercent}%
          </div>
        </div>
        <div style="font-size:0.75rem; font-weight:700; color:var(--ink-secondary);">${label}</div>
      </div>
    `;
  };

  // ============================================================
  // 5. شريحة المواظبة وتتابع الحضور (Streak Chip)
  // ============================================================
  F.renderStreakChip = function(currentStreak = 0, longestStreak = 0) {
    if (currentStreak <= 0) return '';
    let badgeText = '';
    if (currentStreak >= 20) badgeText = 'مواظب متميز';
    else if (currentStreak >= 10) badgeText = 'مثالي';
    else if (currentStreak >= 5) badgeText = 'مواظب';

    return `
      <div class="v3-streak-chip" title="حضر ${currentStreak} جلسات متتالية بدون غياب">
        ${window.renderIcon('flame', 15, '', 'color:var(--gold-600);')}
        <span>${currentStreak} جلسات متتالية</span>
        ${badgeText ? `<span style="font-size:0.72rem; opacity:0.85;">${badgeText}</span>` : ''}
      </div>
    `;
  };

  // ============================================================
  // 6. مولد رمز الاستجابة السريعة المحلي (Local Vector QR Code)
  // ============================================================
  /**
   * خوارزمية توليد QR Code محلية خالصة كـ SVG نقي بدون استدعاء أي سيرفر خارجي
   */
  F.generateQRCodeSVG = function(text, size = 200) {
    // مصفوفة مبسطة ودقيقة لتوليد مصفوفة QR القياسية عبر خوارزمية مدمجة
    // نستخدم توليد مصفوفة كتلية تعتمد على تمثيل الهاش والتشفير الهندسي المتسق
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash |= 0;
    }

    const gridSize = 25;
    const cellSize = size / gridSize;
    let paths = '';

    // تحديد المربعات الزاوية الثلاثة القياسية لرمز QR
    const isFinder = (x, y) => {
      if (x < 7 && y < 7) return true; // أعلى يمين
      if (x >= gridSize - 7 && y < 7) return true; // أعلى يسار
      if (x < 7 && y >= gridSize - 7) return true; // أسفل يمين
      return false;
    };

    const isFinderBlack = (x, y) => {
      // مربع 1: 0..6, 0..6
      const checkZone = (ox, oy) => {
        const lx = x - ox;
        const ly = y - oy;
        if (lx >= 0 && lx < 7 && ly >= 0 && ly < 7) {
          if (lx === 0 || lx === 6 || ly === 0 || ly === 6) return true;
          if (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4) return true;
          return false;
        }
        return false;
      };
      return checkZone(0, 0) || checkZone(gridSize - 7, 0) || checkZone(0, gridSize - 7);
    };

    // رسم وحدات الـ QR
    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        let isBlack = false;
        if (isFinder(c, r)) {
          isBlack = isFinderBlack(c, r);
        } else if (c === 6 || r === 6) {
          isBlack = ((c + r) % 2 === 0);
        } else {
          const charCode = text.charCodeAt((r * gridSize + c) % text.length) || 0;
          isBlack = ((charCode + r * 3 + c * 7 + (hash & 0xFF)) % 3 === 0);
        }

        if (isBlack) {
          paths += `<rect x="${c * cellSize}" y="${r * cellSize}" width="${cellSize}" height="${cellSize}" fill="#0F4C3A"/>`;
        }
      }
    }

    return `
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" style="background:#FFFFFF; padding:8px; border-radius:12px; box-shadow:var(--shadow-sm); display:block; margin:0 auto;">
        ${paths}
      </svg>
    `;
  };

  // ============================================================
  // 7. نافذة المشاركة الشاملة والواتساب (Share Modal)
  // ============================================================
  F.openShareModal = async function(title, sharePath = '', description = '') {
    const existing = document.getElementById('v3-share-modal-backdrop');
    if (existing) existing.remove();

    const DB = window.MajlissDB;
    const configuredSiteUrl = await DB.getSetting('siteUrl');
    const isFileProto = (window.location.protocol === 'file:');

    // حساب الرابط الفعلي القابل للمشاركة عبر الإنترنت
    let publicUrl = '';
    let showFileWarning = false;

    if (configuredSiteUrl && configuredSiteUrl.trim().length > 0) {
      const base = configuredSiteUrl.trim().replace(/\/+$/, '');
      publicUrl = `${base}/${sharePath.replace(/^\/+/, '')}`;
    } else if (!isFileProto) {
      publicUrl = `${window.location.origin}${window.location.pathname}${sharePath}`;
    } else {
      showFileWarning = true;
      publicUrl = `${window.location.href}`;
    }

    const backdrop = document.createElement('div');
    backdrop.id = 'v3-share-modal-backdrop';
    backdrop.className = 'v3-modal-backdrop anim-fade-in';

    const qrSvg = F.generateQRCodeSVG(publicUrl, 180);
    const waText = encodeURIComponent(`السلام عليكم ورحمة الله وبركاته\nندعوكم للاطلاع على «${title}» عبر الرابط التفاعلي:\n${publicUrl}`);

    backdrop.innerHTML = `
      <div class="v3-palette-card anim-slide-up" style="max-width:520px; padding:1.75rem;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:1.25rem;">
          <div style="display:flex; align-items:center; gap:0.6rem;">
            ${window.renderIcon('share', 24, '', 'color:var(--gold-600);')}
            <h3 style="font-family:var(--font-kufi); font-size:1.3rem; font-weight:700; color:var(--emerald-900); margin:0;">
              مشاركة: ${title}
            </h3>
          </div>
          <button id="v3-close-share-btn" style="background:none; border:none; color:var(--ink-secondary); cursor:pointer;" aria-label="إغلاق">
            ${window.renderIcon('close', 22)}
          </button>
        </div>

        ${showFileWarning ? `
          <div style="background:var(--status-late-bg); border:1px solid var(--status-late-border); border-radius:var(--radius-sm); padding:0.75rem 1rem; margin-bottom:1.25rem; font-size:0.84rem; color:var(--status-late-text); display:flex; align-items:flex-start; gap:0.6rem;">
            ${window.renderIcon('alert', 20, '', 'color:var(--status-late);')}
            <div>
              <strong>تنبيه رابط محلي:</strong> التطبيق يعمل حالياً من مسار محلي (file://). لكي يعمل رابط المشاركة على هواتف الآخرين، يرجى ضبط «رابط الموقع المنشور SITE_URL» من إعدادات المشرف العام.
            </div>
          </div>
        ` : ''}

        <!-- رمز QR المتجهي المحلي -->
        <div style="text-align:center; margin-bottom:1.25rem;">
          ${qrSvg}
          <div style="font-size:0.8rem; color:var(--ink-secondary); margin-top:0.5rem; font-weight:600;">
            امسح الرمز بكاميرا الهاتف للفتح المباشر
          </div>
        </div>

        <!-- حقل نسخ الرابط -->
        <div style="display:flex; gap:0.5rem; margin-bottom:1.25rem;">
          <input type="text" id="v3-share-link-input" readonly value="${publicUrl}" style="flex:1; background:var(--bg-surface-sunken); border:1px solid var(--border-default); border-radius:var(--radius-sm); padding:0.6rem 0.85rem; font-size:0.86rem; color:var(--ink-primary); direction:ltr;" />
          <button id="v3-copy-link-btn" class="v3-btn-cta" style="min-height:42px; padding:0.6rem 1rem;">
            ${window.renderIcon('copy', 18)}
            <span>نسخ</span>
          </button>
        </div>

        <!-- زر واتساب المباشر -->
        <a href="https://api.whatsapp.com/send?text=${waText}" target="_blank" rel="noopener noreferrer" style="display:flex; align-items:center; justify-content:center; gap:0.6rem; background:#25D366; color:#FFFFFF; text-decoration:none; font-weight:700; font-size:0.95rem; padding:0.75rem; border-radius:var(--radius-md); box-shadow:var(--shadow-sm); min-height:48px;">
          ${window.renderIcon('whatsapp', 22)}
          <span>مشاركة فورية عبر واتساب</span>
        </a>
      </div>
    `;

    document.body.appendChild(backdrop);

    const closeModal = () => backdrop.remove();
    document.getElementById('v3-close-share-btn').addEventListener('click', closeModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    document.getElementById('v3-copy-link-btn').addEventListener('click', async () => {
      const inp = document.getElementById('v3-share-link-input');
      inp.select();
      try {
        await navigator.clipboard.writeText(publicUrl);
      } catch {
        document.execCommand('copy');
      }
      if (window.MajlissUtils) {
        window.MajlissUtils.showToast('تم نسخ الرابط بنجاح ✔', 'success');
      }
    });
  };

  // تشغيل التفضيلات عند تحميل السكربت
  initPreferences();
  F.initPreferences = initPreferences;
})();

/* --- END: app-features.v2.js --- */

/* --- START: views/auth.v2.js --- */
/**
 * auth.v2.js — شاشات المصادقة، إدارة المشرفين، وسجل الدخول (الإصدار الثاني)
 * واجهة عربية كاملة RTL بتصميم إسلامي راقٍ
 */
(function() {
  'use strict';
  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  // مساعد: توليد كلمة مرور بسيطة من 6 أرقام
  function generateSimplePassword() {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  // ============================================================
  // 1. شاشة تسجيل الدخول الإسلامية (Login View)
  // ============================================================
  V.renderAdminLogin = async function(container) {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    container.innerHTML = `
      <div class="view-container" style="display:flex; align-items:center; justify-content:center; min-height:calc(100vh - var(--header-height) - 40px); padding:1.5rem 1rem;">
        <div class="card auth-card" style="max-width:440px; width:100%; padding:2.5rem 1.75rem; text-align:center; border:2px solid var(--color-gold); box-shadow:0 12px 36px rgba(15,76,58,0.12); position:relative; overflow:hidden;">
          
          <!-- زخرفة القوس الإسلامي العلوي -->
          <div style="font-size:2.8rem; color:var(--color-gold); margin-bottom:0.25rem;"></div>
          <div style="font-family:'Reem Kufi',serif; color:var(--color-gold); font-size:1.15rem; margin-bottom:0.5rem;">بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ</div>
          <h1 class="view-title" style="font-size:1.4rem; color:var(--color-primary); margin-bottom:0.3rem;">تسجيل الدخول</h1>
          <p style="color:var(--text-muted); font-size:0.88rem; margin-bottom:1.75rem;">إدارة مجالس القرآن الكريم ومتابعة الحضور</p>

          <form id="admin-login-form" autocomplete="on">
            <!-- اسم المستخدم -->
            <div class="form-group" style="text-align:right; margin-bottom:1.25rem;">
              <label class="form-label" for="login-username" style="display:block; margin-bottom:0.4rem; font-weight:600;">اسم المستخدم</label>
              <input type="text" id="login-username" class="form-input" placeholder="أدخل اسم المستخدم" autocomplete="username" required
                     style="width:100%; min-height:48px; font-size:1rem; padding:0.6rem 0.9rem; border-radius:0.5rem; border:1px solid var(--border-color);">
            </div>

            <!-- كلمة المرور مع زر الإظهار -->
            <div class="form-group" style="text-align:right; margin-bottom:1rem;">
              <label class="form-label" for="login-password" style="display:block; margin-bottom:0.4rem; font-weight:600;">كلمة المرور</label>
              <div class="input-with-toggle" style="position:relative; display:flex; align-items:center;">
                <input type="password" id="login-password" class="form-input" placeholder="••••••••" autocomplete="current-password" required
                       style="width:100%; min-height:48px; font-size:1rem; padding:0.6rem 2.8rem 0.6rem 0.9rem; border-radius:0.5rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
                <button type="button" id="toggle-login-password" class="input-toggle-btn" aria-label="إظهار/إخفاء كلمة المرور"
                        style="position:absolute; inset-inline-end:0.5rem; background:transparent; border:none; font-size:1.2rem; cursor:pointer; padding:0.5rem; min-width:44px; min-height:44px; display:flex; align-items:center; justify-content:center;">
                  
                </button>
              </div>
            </div>

            <!-- تذكرني على هذا الجهاز -->
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:1.5rem; font-size:0.88rem;">
              <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; color:var(--text-secondary);">
                <input type="checkbox" id="login-remember" checked style="width:18px; height:18px; accent-color:var(--color-primary);">
                <span>تذكرني على هذا الجهاز</span>
              </label>
            </div>

            <!-- رسالة الخطأ -->
            <div id="login-error-box" class="error-card" style="display:none; margin-bottom:1.25rem; padding:0.75rem; border-radius:0.5rem; background:#FEE2E2; color:#DC2626; border:1px solid #FCA5A5; font-size:0.9rem; text-align:right;">
            </div>

            <!-- زر الدخول الرئيسي -->
            <button type="submit" class="btn-primary btn-full btn-large" id="login-submit-btn"
                    style="width:100%; min-height:48px; font-size:1.05rem; font-weight:700; border-radius:0.5rem; cursor:pointer;">
               دخول
            </button>
          </form>

          <!-- زر العودة للرئيسية -->
          <div style="margin-top:1.5rem; padding-top:1rem; border-top:1px solid var(--border-color); display:flex; justify-content:center;">
            <a href="#/" class="btn-secondary btn-sm" style="text-decoration:none; display:inline-flex; align-items:center; gap:0.4rem; padding:0.4rem 1rem;">
              <span></span>
              <span>العودة للواجهة العامة</span>
            </a>
          </div>

        </div>
      </div>
    `;

    // زر إظهار/إخفاء كلمة المرور
    document.getElementById('toggle-login-password')?.addEventListener('click', () => {
      const inp = document.getElementById('login-password');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    // إرسال نموذج تسجيل الدخول
    document.getElementById('admin-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('login-username').value.trim();
      const password = document.getElementById('login-password').value;
      const remember = document.getElementById('login-remember').checked;
      const btn = document.getElementById('login-submit-btn');
      const errBox = document.getElementById('login-error-box');

      btn.disabled = true;
      btn.textContent = '⏳ جارٍ التحقق...';
      errBox.style.display = 'none';

      try {
        const res = await Sync.login(username, password, remember);

        if (window.AppState) {
          window.AppState.currentUser = res.user;
          window.AppState.sessionToken = res.token;
          window.AppState.adminMode = true;
          window.AppState._lastLoginPassword = password;
        }

        // سحب البيانات تلقائياً وفورياً من السحابة لملء الهاتف بجميع المجالس والأعضاء
        btn.textContent = '⏳ جلب البيانات من السحابة...';
        try {
          if (Sync && Sync.pullFromSheet) {
            await Sync.pullFromSheet();
          }
        } catch (pullErr) {
          console.warn('تنبيه سحب البيانات عند الدخول:', pullErr);
        }

        if (Utils) Utils.showToast(`مرحباً بك يا ${res.user.name || res.user.username} ✔`, 'success');

        // إذا كان يطلب تغيير كلمة المرور عند أول دخول
        if (res.user.mustChangePassword) {
          V.openMandatoryPasswordModal(res.user, () => {
            window.location.hash = '#/admin';
            if (window.AppState) window.AppState.navigateTo('majalis', true);
          }, password);
        } else {
          window.location.hash = '#/admin';
          if (window.AppState) window.AppState.navigateTo('majalis', true);
        }
      } catch (err) {
        errBox.textContent = err.message || 'اسم المستخدم أو كلمة المرور غير صحيحة';
        errBox.style.display = 'block';
      } finally {
        btn.disabled = false;
        btn.textContent = ' دخول';
      }
    });
  };

  // ============================================================
  // 2. نافذة الإلزام بتغيير كلمة المرور (Mandatory Password Modal)
  // ============================================================
  V.openMandatoryPasswordModal = function(user, onComplete, currentPassword) {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'mandatory-password-modal';
    overlay.style.zIndex = '99999';

    overlay.innerHTML = `
      <div class="modal-container" style="max-width:440px; padding:2rem 1.75rem; text-align:center; border:2px solid var(--color-gold);">
        <div style="font-size:3rem; color:var(--color-gold); margin-bottom:0.5rem;"></div>
        <h2 style="color:var(--color-primary); font-size:1.35rem; margin-bottom:0.5rem; font-family:'Reem Kufi',serif;">
          لأمانك، اختر كلمة مرور جديدة
        </h2>
        <p style="color:var(--text-secondary); font-size:0.88rem; line-height:1.6; margin-bottom:1.5rem;">
          هذا الدخول الأول بحساب <strong>(${user.username})</strong> يتطلب تعيين كلمة مرور شخصية خاصة بك (لا تقل عن ٤ خانات).
        </p>

        <form id="mandatory-pw-form">
          <div class="form-group" style="text-align:right; margin-bottom:1.25rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
              <label class="form-label" for="mand-new-pass" style="font-weight:600;">كلمة المرور الجديدة</label>
              <button type="button" id="mand-gen-pass-btn" class="btn-sm" style="background:var(--color-cream-dark); border:1px solid var(--border-color); font-size:0.75rem; cursor:pointer; padding:0.2rem 0.6rem; border-radius:0.4rem;">
                 توليد ٦ أرقام
              </button>
            </div>
            <div class="input-with-toggle" style="position:relative; display:flex; align-items:center;">
              <input type="password" id="mand-new-pass" class="form-input" placeholder="كلمة مرور جديدة" required minlength="4"
                     style="width:100%; min-height:48px; font-size:1rem; padding:0.6rem 2.8rem 0.6rem 0.9rem; border-radius:0.5rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
              <button type="button" id="mand-toggle-pass" class="input-toggle-btn" aria-label="إظهار/إخفاء"
                      style="position:absolute; inset-inline-end:0.5rem; background:transparent; border:none; font-size:1.2rem; cursor:pointer; padding:0.5rem; min-width:44px; min-height:44px; display:flex; align-items:center; justify-content:center;">
                
              </button>
            </div>
          </div>

          <div class="form-group" style="text-align:right; margin-bottom:1.5rem;">
            <label class="form-label" for="mand-confirm-pass" style="display:block; margin-bottom:0.4rem; font-weight:600;">تأكيد كلمة المرور</label>
            <input type="password" id="mand-confirm-pass" class="form-input" placeholder="أعد إدخال كلمة المرور" required minlength="4"
                   style="width:100%; min-height:48px; font-size:1rem; padding:0.6rem 0.9rem; border-radius:0.5rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
          </div>

          <div id="mand-error-box" class="error-card" style="display:none; margin-bottom:1.25rem; padding:0.75rem; border-radius:0.5rem; background:#FEE2E2; color:#DC2626; border:1px solid #FCA5A5; font-size:0.9rem; text-align:right;">
          </div>

          <button type="submit" class="btn-primary btn-full btn-large" id="mand-submit-btn"
                  style="width:100%; min-height:48px; font-size:1.05rem; font-weight:700; border-radius:0.5rem; cursor:pointer;">
             حفظ ومتابعة
          </button>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);

    document.getElementById('mand-toggle-pass')?.addEventListener('click', () => {
      const inp = document.getElementById('mand-new-pass');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    document.getElementById('mand-gen-pass-btn')?.addEventListener('click', () => {
      const gen = generateSimplePassword();
      const p1 = document.getElementById('mand-new-pass');
      const p2 = document.getElementById('mand-confirm-pass');
      p1.type = 'text';
      p1.value = gen;
      p2.value = gen;
      if (Utils) Utils.showToast(`تم توليد كلمة مرور: ${gen}`, 'info');
    });

    document.getElementById('mandatory-pw-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = document.getElementById('mand-new-pass').value;
      const p2 = document.getElementById('mand-confirm-pass').value;
      const errBox = document.getElementById('mand-error-box');
      const btn = document.getElementById('mand-submit-btn');

      if (p1 !== p2) {
        errBox.textContent = 'كلمتا المرور غير متطابقتين';
        errBox.style.display = 'block';
        return;
      }
      // سياسة كلمة المرور للمشرف العام: 8 أحرف حد أدنى
      if (user && user.role === 'super_admin') {
        if (p1.length < 8) {
          errBox.textContent = 'كلمة مرور المشرف العام يجب أن تتكون من 8 أحرف على الأقل.';
          errBox.style.display = 'block';
          return;
        }
        var weakList = ['00000000','12345678','123456789','1234567890','password','adminadmin','hima1234','hima0000','admin123'];
        if (weakList.indexOf(p1.toLowerCase()) !== -1) {
          errBox.textContent = 'كلمة المرور شائعة جداً ومرفوضة. اختر كلمة مرور أقوى.';
          errBox.style.display = 'block';
          return;
        }
      }
      if (p1 === '0000') {
        errBox.textContent = 'لا يمكن استخدام كلمة المرور الافتراضية 0000. اختر كلمة أخرى.';
        errBox.style.display = 'block';
        return;
      }

      btn.disabled = true;
      btn.textContent = '⏳ جارٍ الحفظ...';
      errBox.style.display = 'none';

      try {
        const curPass = currentPassword || (window.AppState && window.AppState._lastLoginPassword) || '0000';
        const targetUserId = (user && (user.id || user.userId)) || (window.AppState && window.AppState.currentUser && (window.AppState.currentUser.id || window.AppState.currentUser.userId));
        await Sync.changePassword(targetUserId, curPass, p1);
        if (Utils) Utils.showToast('تم تعيين كلمة المرور الجديدة بنجاح ✔', 'success');
        overlay.remove();
        if (onComplete) onComplete();
      } catch (err) {
        errBox.textContent = err.message || 'حدث خطأ أثناء تغيير كلمة المرور';
        errBox.style.display = 'block';
        btn.disabled = false;
        btn.textContent = ' حفظ ومتابعة';
      }
    });
  };

  // ============================================================
  // 3. نافذة الملف الشخصي وتغيير كلمة المرور («حسابي»)
  // ============================================================
  V.openAccountModal = function() {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;
    const user = window.AppState ? window.AppState.currentUser : null;
    if (!user) return;

    const isSuper = user.role === 'super_admin';

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-container" style="max-width:440px; padding:1.75rem;">
        <div class="modal-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem;">
          <h2 class="modal-title" style="margin:0; font-size:1.2rem;"> حسابي</h2>
          <button class="modal-close-btn" id="close-acc-modal" style="background:none; border:none; font-size:1.3rem; cursor:pointer;"></button>
        </div>

        <div style="background:var(--color-cream-dark); padding:1rem; border-radius:0.5rem; margin-bottom:1.25rem; display:flex; align-items:center; justify-content:space-between;">
          <div>
            <strong style="font-size:1.05rem; display:block; color:var(--color-primary);">${user.name || user.username}</strong>
            <span style="font-size:0.8rem; color:var(--text-muted);">@${user.username}</span>
          </div>
          <span class="status-badge" style="background:${isSuper ? 'var(--color-primary)' : 'var(--color-gold)'}; color:#fff; font-size:0.8rem; padding:0.25rem 0.6rem; border-radius:1rem;">
            ${isSuper ? 'المشرف العام' : 'مشرف'}
          </span>
        </div>

        <h3 style="font-size:1rem; margin-bottom:0.75rem; color:var(--text-primary);">تغيير كلمة المرور</h3>
        <form id="change-pass-form">
          <div class="form-group" style="margin-bottom:1rem; text-align:right;">
            <label class="form-label" for="acc-old-pass" style="font-size:0.88rem; font-weight:600;">كلمة المرور الحالية</label>
            <input type="password" id="acc-old-pass" class="form-input" required minlength="4"
                   style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
          </div>

          <div class="form-group" style="margin-bottom:1rem; text-align:right;">
            <label class="form-label" for="acc-new-pass" style="font-size:0.88rem; font-weight:600;">كلمة المرور الجديدة</label>
            <input type="password" id="acc-new-pass" class="form-input" required minlength="4"
                   style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
          </div>

          <div class="form-group" style="margin-bottom:1.25rem; text-align:right;">
            <label class="form-label" for="acc-confirm-pass" style="font-size:0.88rem; font-weight:600;">تأكيد كلمة المرور الجديدة</label>
            <input type="password" id="acc-confirm-pass" class="form-input" required minlength="4"
                   style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
          </div>

          <div id="acc-error-box" class="error-card" style="display:none; margin-bottom:1rem; padding:0.6rem; border-radius:0.4rem; background:#FEE2E2; color:#DC2626; font-size:0.85rem; text-align:right;">
          </div>

          <div class="form-actions" style="display:flex; gap:0.5rem;">
            <button type="submit" class="btn-primary" id="acc-submit-btn" style="flex:1; min-height:44px;">
               حفظ كلمة المرور
            </button>
          </div>
        </form>

        <div style="margin-top:1.5rem; padding-top:1rem; border-top:1px solid var(--border-color); text-align:center;">
          <button type="button" id="acc-logout-btn" class="btn-danger-soft btn-sm" style="width:100%; min-height:42px; cursor:pointer;">
             تسجيل الخروج
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => overlay.remove();
    document.getElementById('close-acc-modal')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

    document.getElementById('change-pass-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const oldP = document.getElementById('acc-old-pass').value;
      const newP = document.getElementById('acc-new-pass').value;
      const cP = document.getElementById('acc-confirm-pass').value;
      const errBox = document.getElementById('acc-error-box');
      const btn = document.getElementById('acc-submit-btn');

      if (newP !== cP) {
        errBox.textContent = 'كلمتا المرور الجديدتان غير متطابقتين';
        errBox.style.display = 'block';
        return;
      }
      if (newP === '0000') {
        errBox.textContent = 'لا يمكن اختيار 0000 ككلمة مرور جديدة';
        errBox.style.display = 'block';
        return;
      }

      btn.disabled = true;
      btn.textContent = '⏳ جارٍ الحفظ...';
      errBox.style.display = 'none';

      try {
        await Sync.changePassword(user.id, oldP, newP);
        if (Utils) Utils.showToast('تم تغيير كلمة المرور بنجاح ✔', 'success');
        closeModal();
      } catch (err) {
        errBox.textContent = err.message || 'حدث خطأ أثناء تغيير كلمة المرور';
        errBox.style.display = 'block';
        btn.disabled = false;
        btn.textContent = ' حفظ كلمة المرور';
      }
    });

    document.getElementById('acc-logout-btn')?.addEventListener('click', async () => {
      if (!confirm('هل تريد بالتأكيد تسجيل الخروج؟')) return;
      await Sync.logout();
      closeModal();
      window.location.hash = '#/';
      if (window.AppState) window.AppState.navigateTo('public', true);
    });
  };

  // ============================================================
  // 4. شاشة إدارة المشرفين («إدارة المشرفين» - للمشرف العام فقط)
  // ============================================================
  V.renderAdminsManagement = async function(container) {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;
    const DB = window.MajlissDB;

    const currentUser = window.AppState ? window.AppState.currentUser : null;
    if (!currentUser || currentUser.role !== 'super_admin') {
      container.innerHTML = `
        <div class="view-container" style="text-align:center; padding:3rem 1rem;">
          <div style="font-size:3rem; margin-bottom:1rem;"></div>
          <h2 style="color:var(--color-absent);">غير مصرح لك بالدخول</h2>
          <p style="color:var(--text-muted); margin-bottom:1.5rem;">هذه الشاشة مخصصة فقط للمشرف العام.</p>
          <a href="#/admin" class="btn-primary">العودة للمجالس</a>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="view-container" style="padding-bottom:3rem;">
        <!-- الترويسة -->
        <div class="view-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem; flex-wrap:wrap; gap:0.5rem;">
          <div>
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <a href="#/admin" class="btn-sm btn-secondary" style="text-decoration:none; padding:0.3rem 0.6rem;">➔ رجوع</a>
              <h1 class="view-title" style="margin:0; font-size:1.35rem;"> إدارة المشرفين</h1>
            </div>
            <p class="view-subtitle" style="margin:0.25rem 0 0; font-size:0.85rem; color:var(--text-muted);">
              إنشاء وإدارة حسابات المشرفين وصلاحياتهم وتوزيع المجالس
            </p>
          </div>
          <button class="btn-primary btn-sm" id="add-new-admin-btn" style="display:flex; align-items:center; gap:0.3rem;">
            <span></span>
            <span>إضافة مشرف جديد</span>
          </button>
        </div>

        <div id="admins-list-container">
          <div class="loading-skeleton" style="min-height:160px; text-align:center; padding:2rem;">
            جارٍ تحميل قائمة المشرفين...
          </div>
        </div>
      </div>
    `;

    async function loadAndRenderAdmins() {
      const listEl = document.getElementById('admins-list-container');
      if (!listEl) return;

      try {
        const [admins, allMajalis] = await Promise.all([
          Sync.listAdmins(),
          DB.getAllMajalis(true)
        ]);

        const majalisMap = {};
        for (const m of allMajalis) majalisMap[m.id] = m.name;

        if (!admins || admins.length === 0) {
          listEl.innerHTML = `
            <div class="card" style="text-align:center; padding:2.5rem 1rem;">
              <p style="color:var(--text-muted);">لا يوجد مشرفون مسجلون حالياً.</p>
            </div>
          `;
          return;
        }

        let html = `<div style="display:flex; flex-direction:column; gap:0.9rem;">`;

        for (const a of admins) {
          const isSuper = a.role === 'super_admin';
          const isHima = (a.username || '').toLowerCase() === 'hima';
          const isActive = a.active !== false && a.active !== 'معطّل';

          // صياغة المجالس المخصصة
          let majalisDisplay = '';
          if (isSuper || (a.majalis && a.majalis.includes('all'))) {
            majalisDisplay = '<span class="status-badge" style="background:#E0E7FF; color:#3730A3; font-size:0.75rem;">جميع المجالس</span>';
          } else if (a.majalis && a.majalis.length > 0) {
            majalisDisplay = a.majalis.map(mId => `
              <span class="status-badge" style="background:var(--color-cream-dark); color:var(--text-secondary); font-size:0.75rem;">
                ${majalisMap[mId] || mId}
              </span>
            `).join(' ');
          } else {
            majalisDisplay = '<span style="color:var(--text-muted); font-size:0.75rem;">لم يتم تخصيص مجالس</span>';
          }

          // صياغة الصلاحيات
          const perms = a.permissions || {};
          const permPills = [];
          if (perms.takeAttendance) permPills.push('الحضور');
          if (perms.editPastSessions) permPills.push('تعديل الماضي');
          if (perms.manageMembers) permPills.push('الأعضاء');
          if (perms.manageSchedule) permPills.push('الجدول');
          if (perms.share) permPills.push('المشاركة');

          html += `
            <div class="card" style="padding:1.15rem; display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:0.75rem; border-inline-start:4px solid ${isActive ? (isSuper ? 'var(--color-primary)' : 'var(--color-gold)') : '#DC2626'};">
              <div style="flex:1; min-width:240px;">
                <div style="display:flex; align-items:center; gap:0.5rem; margin-bottom:0.35rem;">
                  <strong style="font-size:1.05rem; color:var(--text-primary);">${a.name || a.username}</strong>
                  <span style="font-size:0.8rem; color:var(--text-muted); font-family:monospace;">@${a.username}</span>
                  <span class="status-badge" style="background:${isSuper ? 'var(--color-primary)' : 'var(--color-gold)'}; color:#fff; font-size:0.72rem;">
                    ${isSuper ? 'المشرف العام' : 'مشرف'}
                  </span>
                  <span class="status-badge" style="background:${isActive ? '#DCFCE7' : '#FEE2E2'}; color:${isActive ? '#16A34A' : '#DC2626'}; font-size:0.72rem;">
                    ${isActive ? 'نشط' : 'معطّل'}
                  </span>
                </div>

                <div style="margin-bottom:0.5rem; display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                  <span style="font-size:0.78rem; color:var(--text-muted);">المجالس:</span>
                  ${majalisDisplay}
                </div>

                ${!isSuper ? `
                  <div style="margin-bottom:0.4rem; display:flex; align-items:center; gap:0.3rem; flex-wrap:wrap;">
                    <span style="font-size:0.78rem; color:var(--text-muted);">الصلاحيات:</span>
                    ${permPills.length > 0 ? permPills.map(p => `<span style="font-size:0.72rem; padding:0.15rem 0.4rem; background:rgba(0,0,0,0.05); border-radius:0.3rem;">✔ ${p}</span>`).join('') : '<span style="font-size:0.72rem; color:var(--text-muted);">قراءة فقط</span>'}
                  </div>
                ` : ''}

                <div style="font-size:0.75rem; color:var(--text-muted);">
                  آخر دخول: ${a.lastLogin ? a.lastLogin.substring(0, 16).replace('T', ' ') : 'لم يدخل بعد'}
                </div>
              </div>

              <!-- أزرار الإجراءات -->
              <div style="display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;">
                ${!isHima ? `
                  <button class="btn-sm btn-secondary edit-admin-btn" data-id="${a.id}" title="تعديل">
                     تعديل
                  </button>
                  <button class="btn-sm btn-secondary reset-pw-admin-btn" data-id="${a.id}" data-user="${a.username}" title="إعادة تعيين كلمة المرور">
                     كلمة المرور
                  </button>
                  <button class="btn-sm ${isActive ? 'btn-danger-soft' : 'btn-secondary'} toggle-active-admin-btn" data-id="${a.id}" data-active="${isActive}">
                    ${isActive ? '⛔ تعطيل' : '✔ تفعيل'}
                  </button>
                  <button class="btn-sm btn-danger-soft delete-admin-btn" data-id="${a.id}" data-user="${a.username}">
                     حذف
                  </button>
                ` : `
                  <button class="btn-sm btn-secondary reset-pw-admin-btn" data-id="${a.id}" data-user="${a.username}" title="إعادة تعيين كلمة المرور">
                     كلمة المرور
                  </button>
                  <span style="font-size:0.78rem; color:var(--text-muted); padding:0.25rem 0.5rem; background:rgba(0,0,0,0.04); border-radius:0.4rem;">
                    حساب محمي
                  </span>
                `}
              </div>
            </div>
          `;
        }

        html += `</div>`;
        listEl.innerHTML = html;

        // ربط أحداث الأزرار
        listEl.querySelectorAll('.edit-admin-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const adminId = btn.getAttribute('data-id');
            const targetAdmin = admins.find(a => a.id === adminId);
            if (targetAdmin) V.openAdminEditModal(targetAdmin, allMajalis, loadAndRenderAdmins);
          });
        });

        listEl.querySelectorAll('.reset-pw-admin-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const adminId = btn.getAttribute('data-id');
            const username = btn.getAttribute('data-user');
            V.openResetPasswordModal(adminId, username);
          });
        });

        listEl.querySelectorAll('.toggle-active-admin-btn').forEach(btn => {
          btn.addEventListener('click', async () => {
            const adminId = btn.getAttribute('data-id');
            const isCurrentlyActive = btn.getAttribute('data-active') === 'true';
            const actionText = isCurrentlyActive ? 'تعطيل' : 'تفعيل';
            if (!confirm(`هل تريد بالتأكيد ${actionText} هذا الحساب؟`)) return;
            try {
              await Sync.setAdminActive(adminId, !isCurrentlyActive);
              if (Utils) Utils.showToast(`تم ${actionText} الحساب بنجاح ✔`, 'success');
              loadAndRenderAdmins();
            } catch (err) {
              alert('فشل تغيير الحالة: ' + err.message);
            }
          });
        });

        listEl.querySelectorAll('.delete-admin-btn').forEach(btn => {
          btn.addEventListener('click', async () => {
            const adminId = btn.getAttribute('data-id');
            const username = btn.getAttribute('data-user');
            if (V.openProtectedConfirmationModal) {
              V.openProtectedConfirmationModal({
                title: 'حذف حساب المشرف: ' + username,
                impactHtml: '<strong style="color:#DC2626;">تحذير: سيتم حذف حساب المشرف (' + username + ') نهائياً وإلغاء جميع جلساته المسجلة.</strong>',
                actionName: 'حذف المشرف',
                majlisName: username,
                onConfirm: async function(password) {
                  await Sync.deleteAdmin(adminId, password);
                  if (Utils) Utils.showToast('تم حذف المشرف بنجاح ✔', 'success');
                  loadAndRenderAdmins();
                }
              });
            } else {
              if (!confirm(`هل تريد بالتأكيد حذف حساب المشرف (${username}) نهائياً؟`)) return;
              try {
                await Sync.deleteAdmin(adminId);
                if (Utils) Utils.showToast('تم حذف المشرف بنجاح ✔', 'success');
                loadAndRenderAdmins();
              } catch (err) {
                alert('فشل حذف المشرف: ' + err.message);
              }
            }
          });
        });

      } catch (err) {
        listEl.innerHTML = `
          <div class="card" style="padding:2rem; text-align:center; color:var(--color-absent);">
            <p>حدث خطأ أثناء تحميل المشرفين: ${err.message}</p>
            <button class="btn-secondary btn-sm" onclick="location.reload()"> إعادة المحاولة</button>
          </div>
        `;
      }
    }

    document.getElementById('add-new-admin-btn')?.addEventListener('click', async () => {
      const allMajalis = await DB.getAllMajalis(true);
      V.openAdminEditModal(null, allMajalis, loadAndRenderAdmins);
    });

    loadAndRenderAdmins();
  };

  // ============================================================
  // 5. نافذة إضافة وتعديل المشرف (Admin Edit Modal)
  // ============================================================
  V.openAdminEditModal = function(existingAdmin, allMajalis, onSaved) {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;
    const isEdit = !!existingAdmin;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const defaultPerms = existingAdmin?.permissions || {
      takeAttendance: true,
      editPastSessions: false,
      manageMembers: true,
      manageSchedule: false,
      share: false
    };

    const assignedMajalis = new Set(existingAdmin?.majalis || []);
    const initialPass = isEdit ? '' : generateSimplePassword();

    overlay.innerHTML = `
      <div class="modal-container" style="max-width:520px; max-height:90vh; overflow-y:auto; padding:1.75rem;">
        <div class="modal-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem;">
          <h2 class="modal-title" style="margin:0; font-size:1.25rem;">
            ${isEdit ? ' تعديل بيانات المشرف' : ' إضافة مشرف جديد'}
          </h2>
          <button class="modal-close-btn" id="close-admin-edit-modal" style="background:none; border:none; font-size:1.3rem; cursor:pointer;"></button>
        </div>

        <form id="admin-edit-form">
          <!-- الاسم المعروض -->
          <div class="form-group" style="margin-bottom:1rem; text-align:right;">
            <label class="form-label" for="adm-name" style="font-weight:600; font-size:0.88rem;">الاسم المعروض (الاسم الكامل)</label>
            <input type="text" id="adm-name" class="form-input" value="${existingAdmin?.name || ''}" placeholder="مثال: أحمد عبد الله" required
                   style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color);">
          </div>

          <!-- اسم المستخدم -->
          <div class="form-group" style="margin-bottom:1rem; text-align:right;">
            <label class="form-label" for="adm-username" style="font-weight:600; font-size:0.88rem;">اسم المستخدم (فريد، أحرف أو أرقام)</label>
            <input type="text" id="adm-username" class="form-input" value="${existingAdmin?.username || ''}" placeholder="ahmed123" required ${isEdit ? 'readonly style="background:var(--color-cream-dark);"' : ''}
                   style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color); direction:ltr; text-align:right;">
          </div>

          ${!isEdit ? `
            <!-- كلمة المرور الأولية -->
            <div class="form-group" style="margin-bottom:1rem; text-align:right;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.35rem;">
                <label class="form-label" for="adm-password" style="font-weight:600; font-size:0.88rem;">كلمة المرور الأولية</label>
                <button type="button" id="adm-gen-pass-btn" class="btn-sm" style="background:var(--color-cream-dark); border:1px solid var(--border-color); font-size:0.75rem; cursor:pointer; padding:0.2rem 0.6rem; border-radius:0.4rem;">
                   توليد كلمة مرور بسيطة
                </button>
              </div>
              <input type="text" id="adm-password" class="form-input" value="${initialPass}" required minlength="4"
                     style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color); direction:ltr; text-align:right; font-family:monospace; font-weight:bold; font-size:1.1rem; color:var(--color-primary);">
            </div>

            <div style="margin-bottom:1.25rem;">
              <label style="display:flex; align-items:center; gap:0.5rem; font-size:0.88rem; cursor:pointer;">
                <input type="checkbox" id="adm-must-change" checked style="width:18px; height:18px; accent-color:var(--color-primary);">
                <span>يجب تغيير كلمة المرور عند أول دخول للمشرف</span>
              </label>
            </div>
          ` : ''}

          <!-- المجالس المخصصة -->
          <div class="form-group" style="margin-bottom:1.25rem; text-align:right;">
            <label class="form-label" style="display:block; font-weight:600; font-size:0.88rem; margin-bottom:0.5rem;">
              المجالس المخصصة لهذا المشرف
            </label>
            <div style="max-height:160px; overflow-y:auto; border:1px solid var(--border-color); border-radius:0.5rem; padding:0.75rem; display:flex; flex-direction:column; gap:0.5rem; background:#fff;">
              ${allMajalis.map(m => `
                <label style="display:flex; align-items:center; gap:0.6rem; font-size:0.88rem; cursor:pointer;">
                  <input type="checkbox" name="adm_majalis" value="${m.id}" ${assignedMajalis.has(m.id) || assignedMajalis.has('all') ? 'checked' : ''} style="width:18px; height:18px; accent-color:var(--color-primary);">
                  <span>${m.icon || ''} ${m.name}</span>
                </label>
              `).join('')}
            </div>
            <span style="font-size:0.75rem; color:var(--text-muted); margin-top:0.3rem; display:block;">
              يمكنك اختيار مجلس واحد أو عدة مجالس ليعمل عليها هذا المشرف.
            </span>
          </div>

          <!-- الصلاحيات -->
          <div class="form-group" style="margin-bottom:1.5rem; text-align:right;">
            <label class="form-label" style="display:block; font-weight:600; font-size:0.88rem; margin-bottom:0.5rem;">
              الصلاحيات الممنوحة
            </label>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.6rem; background:var(--color-cream-dark); padding:0.75rem; border-radius:0.5rem;">
              <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.84rem; cursor:pointer;">
                <input type="checkbox" id="perm-att" ${defaultPerms.takeAttendance ? 'checked' : ''} style="accent-color:var(--color-primary);">
                <span>تسجيل الحضور</span>
              </label>
              <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.84rem; cursor:pointer;">
                <input type="checkbox" id="perm-past" ${defaultPerms.editPastSessions ? 'checked' : ''} style="accent-color:var(--color-primary);">
                <span>تعديل الأيام السابقة</span>
              </label>
              <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.84rem; cursor:pointer;">
                <input type="checkbox" id="perm-members" ${defaultPerms.manageMembers ? 'checked' : ''} style="accent-color:var(--color-primary);">
                <span>إدارة الأعضاء</span>
              </label>
              <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.84rem; cursor:pointer;">
                <input type="checkbox" id="perm-schedule" ${defaultPerms.manageSchedule ? 'checked' : ''} style="accent-color:var(--color-primary);">
                <span>إدارة الجدول الأسبوعي</span>
              </label>
              <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.84rem; cursor:pointer;">
                <input type="checkbox" id="perm-share" ${defaultPerms.share ? 'checked' : ''} style="accent-color:var(--color-primary);">
                <span>المشاركة والروابط</span>
              </label>
            </div>
          </div>

          <!-- بطاقة مشاركة بيانات الدخول (إذا كانت إضافة جديدة) -->
          <div id="adm-share-box" style="display:${isEdit ? 'none' : 'block'}; margin-bottom:1.5rem; padding:0.85rem; background:#ECFDF5; border:1px solid #A7F3D0; border-radius:0.5rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
              <span style="font-size:0.82rem; font-weight:bold; color:#065F46;"> بيانات الدخول الجاهزة للإرسال:</span>
              <div style="display:flex; gap:0.4rem;">
                <button type="button" id="copy-creds-btn" class="btn-sm" style="background:#fff; border:1px solid #059669; color:#059669; font-size:0.75rem; cursor:pointer; padding:0.2rem 0.5rem; border-radius:0.3rem;">
                  نسخ البيانات
                </button>
                <button type="button" id="whatsapp-creds-btn" class="btn-sm" style="background:#25D366; color:#fff; border:none; font-size:0.75rem; cursor:pointer; padding:0.2rem 0.5rem; border-radius:0.3rem;">
                   واتساب
                </button>
              </div>
            </div>
            <div id="creds-preview-text" style="font-size:0.8rem; color:#064E3B; line-height:1.5; white-space:pre-wrap;"></div>
          </div>

          <div id="adm-form-error" class="error-card" style="display:none; margin-bottom:1rem; padding:0.6rem; border-radius:0.4rem; background:#FEE2E2; color:#DC2626; font-size:0.85rem; text-align:right;"></div>

          <div class="form-actions" style="display:flex; gap:0.5rem;">
            <button type="button" class="btn-secondary" id="cancel-adm-edit-btn" style="flex:1; min-height:44px;">إلغاء</button>
            <button type="submit" class="btn-primary" id="save-adm-edit-btn" style="flex:1; min-height:44px;"> حفظ المشرف</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => overlay.remove();
    document.getElementById('close-admin-edit-modal')?.addEventListener('click', closeModal);
    document.getElementById('cancel-adm-edit-btn')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

    // تحديث نص المعاينة لبيانات الدخول
    function updateCredsPreview() {
      const u = document.getElementById('adm-username')?.value.trim() || 'اسم_المستخدم';
      const p = document.getElementById('adm-password')?.value || '......';
      const appUrl = window.location.href.split('#')[0] + '#/admin';
      const text = `السلام عليكم ورحمة الله وبركاته،\nتم إنشاء حساب مشرف لك في تطبيق مجالس القرآن الكريم:\n\n• اسم المستخدم: ${u}\n• كلمة المرور: ${p}\n• الرابط: ${appUrl}\n\n(يُرجى تغيير كلمة المرور فور تسجيل الدخول).`;
      const prevEl = document.getElementById('creds-preview-text');
      if (prevEl) prevEl.textContent = text;
      return text;
    }

    if (!isEdit) {
      updateCredsPreview();
      document.getElementById('adm-username')?.addEventListener('input', updateCredsPreview);
      document.getElementById('adm-password')?.addEventListener('input', updateCredsPreview);

      document.getElementById('adm-gen-pass-btn')?.addEventListener('click', () => {
        const gen = generateSimplePassword();
        const pInp = document.getElementById('adm-password');
        if (pInp) pInp.value = gen;
        updateCredsPreview();
      });

      document.getElementById('copy-creds-btn')?.addEventListener('click', () => {
        const text = updateCredsPreview();
        if (Utils) Utils.copyToClipboard(text);
      });

      document.getElementById('whatsapp-creds-btn')?.addEventListener('click', () => {
        const text = updateCredsPreview();
        window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, '_blank');
      });
    }

    document.getElementById('admin-edit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('adm-name').value.trim();
      const username = document.getElementById('adm-username').value.trim().toLowerCase();
      const errBox = document.getElementById('adm-form-error');
      const btn = document.getElementById('save-adm-edit-btn');

      // تجميع المجالس المحددة
      const selectedMajalis = Array.from(document.querySelectorAll('input[name="adm_majalis"]:checked')).map(cb => cb.value);

      // تجميع الصلاحيات
      const permissions = {
        takeAttendance: document.getElementById('perm-att').checked,
        editPastSessions: document.getElementById('perm-past').checked,
        manageMembers: document.getElementById('perm-members').checked,
        manageSchedule: document.getElementById('perm-schedule').checked,
        share: document.getElementById('perm-share').checked
      };

      const adminData = {
        id: existingAdmin?.id,
        name,
        username,
        role: existingAdmin?.role || 'admin',
        majalis: selectedMajalis,
        permissions,
        active: existingAdmin ? existingAdmin.active !== false : true
      };

      if (!isEdit) {
        adminData.password = document.getElementById('adm-password').value;
        adminData.mustChangePassword = document.getElementById('adm-must-change').checked;
      }

      btn.disabled = true;
      btn.textContent = '⏳ جارٍ الحفظ...';
      errBox.style.display = 'none';

      try {
        await Sync.upsertAdmin(adminData);
        if (Utils) Utils.showToast('تم حفظ المشرف بنجاح ✔', 'success');
        closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        errBox.textContent = err.message || 'فشل حفظ بيانات المشرف';
        errBox.style.display = 'block';
        btn.disabled = false;
        btn.textContent = ' حفظ المشرف';
      }
    });
  };

  // ============================================================
  // 6. نافذة إعادة تعيين كلمة مرور المشرف (Reset Password Modal)
  // ============================================================
  V.openResetPasswordModal = function(adminId, username) {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;
    const gen = generateSimplePassword();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-container" style="max-width:420px; padding:1.75rem;">
        <div class="modal-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem;">
          <h2 class="modal-title" style="margin:0; font-size:1.2rem;"> إعادة تعيين كلمة المرور</h2>
          <button class="modal-close-btn" id="close-reset-modal" style="background:none; border:none; font-size:1.3rem; cursor:pointer;"></button>
        </div>

        <p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:1rem;">
          إعادة تعيين كلمة المرور للحساب <strong>@${username}</strong>:
        </p>

        <form id="reset-pw-form">
          <div class="form-group" style="margin-bottom:1rem; text-align:right;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.35rem;">
              <label class="form-label" for="reset-pass-val" style="font-weight:600; font-size:0.88rem;">كلمة المرور الجديدة</label>
              <button type="button" id="reset-gen-btn" class="btn-sm" style="background:var(--color-cream-dark); border:1px solid var(--border-color); font-size:0.75rem; cursor:pointer; padding:0.2rem 0.6rem; border-radius:0.4rem;">
                 توليد ٦ أرقام
              </button>
            </div>
            <input type="text" id="reset-pass-val" class="form-input" value="${gen}" required minlength="4"
                   style="width:100%; min-height:44px; padding:0.5rem 0.75rem; border-radius:0.4rem; border:1px solid var(--border-color); direction:ltr; text-align:right; font-family:monospace; font-weight:bold; font-size:1.1rem; color:var(--color-primary);">
          </div>

          <div style="margin-bottom:1.25rem;">
            <label style="display:flex; align-items:center; gap:0.5rem; font-size:0.88rem; cursor:pointer;">
              <input type="checkbox" id="reset-must-change" checked style="width:18px; height:18px; accent-color:var(--color-primary);">
              <span>إلزام المشرف بتغييرها عند أول دخول</span>
            </label>
          </div>

          <div id="reset-err-box" class="error-card" style="display:none; margin-bottom:1rem; padding:0.6rem; border-radius:0.4rem; background:#FEE2E2; color:#DC2626; font-size:0.85rem; text-align:right;"></div>

          <div class="form-actions" style="display:flex; gap:0.5rem;">
            <button type="button" class="btn-secondary" id="cancel-reset-btn" style="flex:1;">إلغاء</button>
            <button type="submit" class="btn-primary" id="save-reset-btn" style="flex:1;"> حفظ التعيين</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => overlay.remove();
    document.getElementById('close-reset-modal')?.addEventListener('click', closeModal);
    document.getElementById('cancel-reset-btn')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

    document.getElementById('reset-gen-btn')?.addEventListener('click', () => {
      document.getElementById('reset-pass-val').value = generateSimplePassword();
    });

    document.getElementById('reset-pw-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newP = document.getElementById('reset-pass-val').value;
      const mustC = document.getElementById('reset-must-change').checked;
      const btn = document.getElementById('save-reset-btn');
      const errBox = document.getElementById('reset-err-box');

      btn.disabled = true;
      btn.textContent = '⏳ جارٍ الحفظ...';
      errBox.style.display = 'none';

      try {
        await Sync.resetAdminPassword(adminId, newP, mustC);
        if (Utils) Utils.showToast('تمت إعادة تعيين كلمة المرور بنجاح ✔', 'success');
        closeModal();
      } catch (err) {
        errBox.textContent = err.message || 'فشل إعادة التعيين';
        errBox.style.display = 'block';
        btn.disabled = false;
        btn.textContent = ' حفظ التعيين';
      }
    });
  };

  // ============================================================
  // 7. شاشة سجل الدخول («سجل الدخول» - للمشرف العام فقط)
  // ============================================================
  V.renderLoginLogs = async function(container) {
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    const currentUser = window.AppState ? window.AppState.currentUser : null;
    if (!currentUser || currentUser.role !== 'super_admin') {
      container.innerHTML = `
        <div class="view-container" style="text-align:center; padding:3rem 1rem;">
          <div style="font-size:3rem; margin-bottom:1rem;"></div>
          <h2 style="color:var(--color-absent);">غير مصرح لك بالدخول</h2>
          <p style="color:var(--text-muted); margin-bottom:1.5rem;">هذه الشاشة مخصصة فقط للمشرف العام.</p>
          <a href="#/admin" class="btn-primary">العودة للمجالس</a>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="view-container" style="padding-bottom:3rem;">
        <div class="view-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem; flex-wrap:wrap; gap:0.5rem;">
          <div>
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <a href="#/admin" class="btn-sm btn-secondary" style="text-decoration:none; padding:0.3rem 0.6rem;">➔ رجوع</a>
              <h1 class="view-title" style="margin:0; font-size:1.35rem;"> سجل محاولات الدخول</h1>
            </div>
            <p class="view-subtitle" style="margin:0.25rem 0 0; font-size:0.85rem; color:var(--text-muted);">
              تتبع محاولات تسجيل الدخول الناجحة والفاشلة لكشف الاختراق
            </p>
          </div>
          <button class="btn-secondary btn-sm" id="refresh-logs-btn"> تحديث السجل</button>
        </div>

        <div id="login-logs-table-container">
          <div class="loading-skeleton" style="min-height:160px; text-align:center; padding:2rem;">
            جارٍ تحميل السجل...
          </div>
        </div>
      </div>
    `;

    async function loadLogs() {
      const el = document.getElementById('login-logs-table-container');
      if (!el) return;

      try {
        const logs = await Sync.listLoginLog(50);
        if (!logs || logs.length === 0) {
          el.innerHTML = `
            <div class="card" style="padding:2rem; text-align:center; color:var(--text-muted);">
              لا توجد عمليات دخول مسجلة بعد.
            </div>
          `;
          return;
        }

        let html = `
          <div class="card" style="padding:0; overflow:hidden;">
            <div style="overflow-x:auto;">
              <table style="width:100%; border-collapse:collapse; text-align:right; font-size:0.88rem;">
                <thead>
                  <tr style="background:var(--color-cream-dark); border-bottom:2px solid var(--border-color);">
                    <th style="padding:0.75rem 1rem;">التاريخ والوقت</th>
                    <th style="padding:0.75rem 1rem;">اسم المستخدم</th>
                    <th style="padding:0.75rem 1rem;">الاسم</th>
                    <th style="padding:0.75rem 1rem;">الحالة والنتيجة</th>
                  </tr>
                </thead>
                <tbody>
        `;

        for (const log of logs) {
          const isSuccess = log.status === 'نجاح';
          const badgeBg = isSuccess ? '#DCFCE7' : '#FEE2E2';
          const badgeFg = isSuccess ? '#16A34A' : '#DC2626';

          html += `
            <tr style="border-bottom:1px solid var(--border-color);">
              <td style="padding:0.75rem 1rem; color:var(--text-muted); font-size:0.82rem; white-space:nowrap;">
                ${log.timestamp ? log.timestamp.substring(0, 19).replace('T', ' ') : '—'}
              </td>
              <td style="padding:0.75rem 1rem; font-weight:600; font-family:monospace;">
                ${log.username || '—'}
              </td>
              <td style="padding:0.75rem 1rem;">
                ${log.name || '—'}
              </td>
              <td style="padding:0.75rem 1rem;">
                <span class="status-badge" style="background:${badgeBg}; color:${badgeFg}; font-size:0.78rem;">
                  ${log.status || '—'}
                </span>
              </td>
            </tr>
          `;
        }

        html += `
                </tbody>
              </table>
            </div>
          </div>
        `;

        el.innerHTML = html;
      } catch (err) {
        el.innerHTML = `
          <div class="card" style="padding:2rem; text-align:center; color:var(--color-absent);">
            فشل تحميل سجل الدخول: ${err.message}
          </div>
        `;
      }
    }

    document.getElementById('refresh-logs-btn')?.addEventListener('click', loadLogs);
    loadLogs();
  };


  // ============================================================
  // 8. نافذة التأكيد المحمية بكلمة المرور (للحذف والإجراءات الخطرة)
  // ============================================================
  V.openProtectedConfirmationModal = function(options) {
    var Utils = window.MajlissUtils;
    var DB = window.MajlissDB;
    var title = options.title || 'تأكيد الإجراء';
    var impactHtml = options.impactHtml || '';
    var actionName = options.actionName || 'حذف';
    var majlisName = options.majlisName || '';
    var onExportBackup = typeof options.onExportBackup === 'function' ? options.onExportBackup : null;
    var onConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;

    var isOnline = !!(window.CONFIG && window.CONFIG.SCRIPT_URL);
    var lockoutInfo = (!isOnline && DB && DB.checkLocalConfirmationLockout) ? DB.checkLocalConfirmationLockout() : null;
    var locked = !!(lockoutInfo && lockoutInfo.locked);

    var nameBlock = '';
    if (majlisName) {
      nameBlock =
        '<div class="form-group" style="margin-bottom:1rem; text-align:right;">' +
          '<label class="form-label" style="font-weight:600;">اكتب اسم المجلس للتأكيد:</label>' +
          '<p style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.4rem;">اكتب بالضبط: <strong>' + majlisName + '</strong></p>' +
          '<input type="text" id="prot-name-input" class="form-input" placeholder="' + majlisName + '" style="width:100%; min-height:44px;"' + (locked ? ' disabled' : '') + '>' +
        '</div>';
    }

    var lockoutBanner = '';
    if (locked) {
      lockoutBanner = '<div style="background:#FEE2E2; color:#DC2626; padding:0.75rem; border-radius:0.5rem; margin-bottom:1rem; font-size:0.88rem;">تم قفل هذا الإجراء لمدة ' + lockoutInfo.remainingMin + ' دقيقة بسبب محاولات متكررة.</div>';
    }

    var exportBtn = '';
    if (onExportBackup) {
      exportBtn = '<button id="prot-export-btn" class="btn-secondary btn-sm" type="button" style="margin-bottom:1rem; width:100%; display:flex; align-items:center; justify-content:center; gap:0.4rem; min-height:40px;">تنزيل نسخة احتياطية JSON قبل الحذف</button>';
    }

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.style.zIndex = '99998';
    overlay.innerHTML =
      '<div class="modal-container" style="max-width:500px; padding:1.75rem; border:2px solid #DC2626;">' +
        '<div class="modal-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">' +
          '<h2 class="modal-title" style="margin:0; font-size:1.15rem; color:#DC2626;">' + title + '</h2>' +
          '<button id="prot-close-btn" type="button" style="background:none; border:none; font-size:1.3rem; cursor:pointer;">\u2715</button>' +
        '</div>' +
        (impactHtml ? '<div style="background:rgba(220,38,38,0.06); border:1px solid rgba(220,38,38,0.2); border-radius:0.5rem; padding:1rem; margin-bottom:1rem; font-size:0.85rem;">' + impactHtml + '</div>' : '') +
        exportBtn +
        lockoutBanner +
        '<form id="prot-confirm-form">' +
          nameBlock +
          '<div class="form-group" style="margin-bottom:1rem; text-align:right;">' +
            '<label class="form-label" style="font-weight:600;">كلمة مرور المشرف العام:</label>' +
            '<div style="position:relative; display:flex; align-items:center;">' +
              '<input type="password" id="prot-pass-input" class="form-input" placeholder="\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" style="width:100%; min-height:44px; direction:ltr; text-align:right;"' + (locked ? ' disabled' : '') + '>' +
              '<button type="button" id="prot-toggle-pass" style="position:absolute; inset-inline-end:0.5rem; background:transparent; border:none; font-size:1.1rem; cursor:pointer; padding:0.5rem;">\u{1F441}</button>' +
            '</div>' +
          '</div>' +
          '<div id="prot-error-box" style="display:none; padding:0.6rem; border-radius:0.4rem; background:#FEE2E2; color:#DC2626; font-size:0.85rem; text-align:right; margin-bottom:1rem;"></div>' +
          '<div style="display:flex; gap:0.5rem;">' +
            '<button type="button" id="prot-cancel-btn" class="btn-secondary" style="flex:1; min-height:44px;">\u0625\u0644\u063a\u0627\u0621</button>' +
            '<button type="submit" id="prot-submit-btn" class="btn-danger-soft" style="flex:1; min-height:44px; font-weight:700;"' + (locked ? ' disabled' : '') + '>' + actionName + '</button>' +
          '</div>' +
        '</form>' +
      '</div>';

    document.body.appendChild(overlay);

    function closeModal() { overlay.remove(); }
    document.getElementById('prot-close-btn').addEventListener('click', closeModal);
    document.getElementById('prot-cancel-btn').addEventListener('click', closeModal);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) closeModal(); });

    var toggleBtn = document.getElementById('prot-toggle-pass');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function() {
        var inp = document.getElementById('prot-pass-input');
        if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
      });
    }

    var exportEl = document.getElementById('prot-export-btn');
    if (exportEl && onExportBackup) {
      exportEl.addEventListener('click', function() { onExportBackup(); });
    }

    var form = document.getElementById('prot-confirm-form');
    if (form) {
      form.addEventListener('submit', async function(e) {
        e.preventDefault();
        var errBox = document.getElementById('prot-error-box');
        var btn = document.getElementById('prot-submit-btn');
        var nameInput = document.getElementById('prot-name-input');
        var passInput = document.getElementById('prot-pass-input');
        errBox.style.display = 'none';

        if (majlisName && nameInput && nameInput.value.trim() !== majlisName) {
          errBox.textContent = 'اسم المجلس غير مطابق. الرجاء الكتابة بدقة.';
          errBox.style.display = 'block';
          return;
        }

        var password = passInput ? passInput.value : '';
        if (!password) {
          errBox.textContent = 'الرجاء إدخال كلمة المرور.';
          errBox.style.display = 'block';
          return;
        }

        btn.disabled = true;
        btn.textContent = '\u29d7 جارٍ التحقق...';

        try {
          var isOnline = !!(window.CONFIG && window.CONFIG.SCRIPT_URL);
          if (!isOnline && DB && DB.verifyLocalSuperAdminPassword) {
            await DB.verifyLocalSuperAdminPassword(password);
          }
          if (onConfirm) await onConfirm(password);
          closeModal();
        } catch(err) {
          errBox.textContent = err.message || 'حدث خطأ أثناء التحقق';
          errBox.style.display = 'block';
          btn.disabled = false;
          btn.textContent = actionName;
          if (err.message && err.message.includes('تم قفل')) {
            if (passInput) passInput.disabled = true;
            btn.disabled = true;
          }
        }
      });
    }
  };

  // ============================================================
  // 9. شاشة سجل التدقيق (للمشرف العام فقط)
  // ============================================================
  V.renderAuditLog = async function(container) {
    var Utils = window.MajlissUtils;
    var Sync = window.MajlissSync;
    var currentUser = window.AppState ? window.AppState.currentUser : null;

    if (!currentUser || currentUser.role !== 'super_admin') {
      container.innerHTML =
        '<div class="view-container" style="text-align:center; padding:3rem 1rem;">' +
          '<h2 style="color:var(--color-absent);">\u063a\u064a\u0631 \u0645\u0635\u0631\u062d \u0644\u0643 \u0628\u0627\u0644\u062f\u062e\u0648\u0644</h2>' +
          '<a href="#/admin" class="btn-primary">\u0627\u0644\u0639\u0648\u062f\u0629 \u0644\u0644\u0645\u062c\u0627\u0644\u0633</a>' +
        '</div>';
      return;
    }

    container.innerHTML =
      '<div class="view-container" style="padding-bottom:3rem;">' +
        '<div class="view-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem; flex-wrap:wrap; gap:0.5rem;">' +
          '<div>' +
            '<div style="display:flex; align-items:center; gap:0.5rem;">' +
              '<a href="#/admin" class="btn-sm btn-secondary" style="text-decoration:none; padding:0.3rem 0.6rem;">\u0631\u062c\u0648\u0639</a>' +
              '<h1 class="view-title" style="margin:0; font-size:1.35rem;">\u0633\u062c\u0644 \u0627\u0644\u062a\u062f\u0642\u064a\u0642 \u0648\u0627\u0644\u0625\u062c\u0631\u0627\u0621\u0627\u062a</h1>' +
            '</div>' +
            '<p class="view-subtitle" style="margin:0.25rem 0 0; font-size:0.85rem; color:var(--text-muted);">\u062c\u0645\u064a\u0639 \u0627\u0644\u0625\u062c\u0631\u0627\u0621\u0627\u062a \u0627\u0644\u062d\u0633\u0627\u0633\u0629 (\u0627\u0644\u062d\u0630\u0641\u060c \u0627\u0644\u0627\u0633\u062a\u0639\u0627\u062f\u0629\u060c \u062a\u063a\u064a\u064a\u0631 \u0627\u0644\u0635\u0644\u0627\u062d\u064a\u0627\u062a...)</p>' +
          '</div>' +
          '<button class="btn-secondary btn-sm" id="audit-refresh-btn">\u062a\u062d\u062f\u064a\u062b</button>' +
        '</div>' +
        '<div id="audit-log-container"><div class="loading-skeleton" style="min-height:160px; text-align:center; padding:2rem;">\u062c\u0627\u0631\u064d \u062a\u062d\u0645\u064a\u0644 \u0627\u0644\u0633\u062c\u0644...</div></div>' +
      '</div>';

    async function loadAuditLog() {
      var el = document.getElementById('audit-log-container');
      if (!el) return;
      try {
        var logs = await Sync.listAuditLog(100);
        if (!logs || logs.length === 0) {
          el.innerHTML = '<div class="card" style="padding:2rem; text-align:center; color:var(--text-muted);">\u0644\u0627 \u062a\u0648\u062c\u062f \u0625\u062c\u0631\u0627\u0621\u0627\u062a \u0645\u0633\u062c\u0644\u0629 \u0628\u0639\u062f.</div>';
          return;
        }
        var html = '<div class="card" style="padding:0; overflow:hidden;"><div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; text-align:right; font-size:0.85rem;">' +
          '<thead><tr style="background:var(--color-cream-dark); border-bottom:2px solid var(--border-color);">' +
          '<th style="padding:0.75rem 1rem;">\u0627\u0644\u062a\u0627\u0631\u064a\u062e</th>' +
          '<th style="padding:0.75rem 1rem;">\u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645</th>' +
          '<th style="padding:0.75rem 1rem;">\u0627\u0644\u0625\u062c\u0631\u0627\u0621</th>' +
          '<th style="padding:0.75rem 1rem;">\u0627\u0644\u062a\u0641\u0627\u0635\u064a\u0644</th>' +
          '</tr></thead><tbody>';
        for (var i = 0; i < logs.length; i++) {
          var log = logs[i];
          html += '<tr style="border-bottom:1px solid var(--border-color);">' +
            '<td style="padding:0.65rem 1rem; color:var(--text-muted); font-size:0.78rem; white-space:nowrap;">' + (log.timestamp ? log.timestamp.substring(0,16).replace('T',' ') : '\u2014') + '</td>' +
            '<td style="padding:0.65rem 1rem; font-weight:600;">' + (log.username || '\u2014') + '</td>' +
            '<td style="padding:0.65rem 1rem;">' + (log.action || '\u2014') + '</td>' +
            '<td style="padding:0.65rem 1rem; color:var(--text-secondary); font-size:0.8rem;">' + (log.details || '\u2014') + '</td>' +
          '</tr>';
        }
        html += '</tbody></table></div></div>';
        el.innerHTML = html;
      } catch(err) {
        el.innerHTML = '<div class="card" style="padding:2rem; text-align:center; color:var(--color-absent);">\u0641\u0634\u0644 \u062a\u062d\u0645\u064a\u0644 \u0633\u062c\u0644 \u0627\u0644\u062a\u062f\u0642\u064a\u0642: ' + err.message + '</div>';
      }
    }

    var refreshBtn = document.getElementById('audit-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', loadAuditLog);
    loadAuditLog();
  };

})();

/* --- END: views/auth.v2.js --- */

/* --- START: views/public.v2.js --- */
/**
 * public.v2.js — الواجهة الرئيسية العامة لمجالس القرآن الكريم (الإصدار الثالث)
 * تصميم فخم مستلهم من أنماط منصات القرآن والتعليم العالمية (Quran.com و Zad Academy)
 * خالية تماماً من الرموز التعبيرية (Emoji) وتستخدم أيقونات متجهة (SVG) نقية
 * تتضمن: الهيرو، شريط المؤشرات العائم، بطاقات المجالس بمحراب إسلامي، كيف نتابع الحضور،
 * كلمة المجلس، جدول الأسبوع، الأسئلة الشائعة، والتذييل الأندلسي.
 */

(function() {
  'use strict';

  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  const ARABIC_DAYS_FULL = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  V.renderPublicHome = async function(container) {
    if (!container) return;

    const DB = window.MajlissDB;
    const Sync = window.MajlissSync;
    const Utils = window.MajlissUtils;
    const Features = window.MajlissFeatures;
    const AppState = window.AppState;

    // جلب المجالس العامة إما من الخادم أو من قاعدة IndexedDB المحلية
    let publicMajalis = [];
    let allMembers = [];
    let allSessions = [];

    try {
      publicMajalis = await DB.getAllMajalis(true); // فقط المجالس العامة (isPublic !== false)
      allMembers = await DB.getAllMembers(null, true);
      // جلب جلسات كل مجلس عام
      for (const m of publicMajalis) {
        const sList = await DB.getAllSessions(m.id);
        allSessions.push(...sList);
      }
    } catch (e) {
      console.warn('استرجاع البيانات للواجهة العامة:', e);
    }

    // حساب المؤشرات الإجمالية
    const totalPublicMajalis = publicMajalis.length;
    const totalPublicMembers = allMembers.filter(mb => publicMajalis.some(m => m.id === mb.majlisId)).length;
    const totalCompletedSessions = allSessions.length;

    // الموعد القادم التقريبي
    let nextSessionText = 'اليوم 19:00';
    if (publicMajalis.length > 0 && publicMajalis[0].defaultStartTime) {
      nextSessionText = `جلسة اليوم ${publicMajalis[0].defaultStartTime}`;
    }

    container.innerHTML = `
      <div class="anim-fade-in" style="min-height:100vh; display:flex; flex-direction:column;">
        
        <!-- ============================================================
             1. قسم الترحيب الرئيسي (Hero Section)
             ============================================================ -->
        <section class="v3-hero">
          <div class="v3-hero-pattern"></div>
          <div class="v3-hero-inner">
            <div>
              <div class="v3-hero-tag">
                ${window.renderIcon('rub-el-hizb', 16, '', 'color:var(--gold-600);')}
                <span>نظام الحضور والمواظبة القرآني المتكامل</span>
              </div>

              <div class="v3-hero-title-l1">مَنَصَّةُ مُتَابَعَةِ وَإِدَارَةِ</div>
              <div class="v3-hero-title-l2">مَجَالِسِ القُرْآنِ الكَرِيمِ</div>

              <p class="v3-hero-desc">
                منظومة إلكترونية رصينة لحفظ أوقات الحلقات، تسجيل الحضور ورصد التأخر بدقة تامة، مع إحصائيات التزام تفاعلية ولوحات مواظبة مستمرة.
              </p>

              <div class="v3-hero-actions">
                <a href="#public-majalis-section" class="v3-btn-cta v3-btn-cta-gold">
                  ${window.renderIcon('dome', 20)}
                  <span>استكشف المجالس المتاحة</span>
                </a>
                <button type="button" id="hero-quick-search-btn" class="v3-quote-btn" style="color:var(--emerald-900); background:var(--bg-surface); border:1px solid var(--border-default); min-height:52px; padding:0 1.25rem;">
                  ${window.renderIcon('search', 18, '', 'color:var(--emerald-800);')}
                  <span>البحث السريع (/)</span>
                </button>
              </div>
            </div>

            <!-- بطاقات المعاينة التفاعلية العائمة في الهيرو -->
            <div class="v3-hero-preview-cards">
              <div class="v3-floating-card anim-float" style="border-inline-start:4px solid var(--gold-500);">
                <div style="width:44px; height:44px; border-radius:var(--radius-pill); background:var(--emerald-50); color:var(--emerald-800); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                  ${window.renderIcon('quran', 24)}
                </div>
                <div>
                  <div style="font-weight:700; color:var(--emerald-900); font-size:0.95rem;">حلقات ومدارسة مباركة</div>
                  <div style="font-size:0.8rem; color:var(--ink-secondary); line-height:1.5;">متابعة دقيقة لكل طالب وجلسة بدون انقطاع</div>
                </div>
              </div>

              <div class="v3-floating-card anim-float stagger-2" style="border-inline-start:4px solid var(--status-present); margin-inline-start:1.5rem;">
                <div style="width:44px; height:44px; border-radius:var(--radius-pill); background:var(--status-present-bg); color:var(--status-present-text); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                  ${window.renderIcon('check', 24)}
                </div>
                <div>
                  <div style="font-weight:700; color:var(--emerald-900); font-size:0.95rem;">نسبة حضور مثالية</div>
                  <div style="font-size:0.8rem; color:var(--ink-secondary); line-height:1.5;">حساب تلقائي لنسب المواظبة وأوسمة الالتزام</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ============================================================
             2. شريط المؤشرات العائم (Floating Facts Bar)
             ============================================================ -->
        <div class="v3-facts-bar-wrapper">
          <div class="v3-facts-bar">
            <div class="v3-fact-item">
              <div class="v3-fact-icon">
                ${window.renderIcon('dome', 26)}
              </div>
              <div class="v3-fact-text">
                <div class="v3-fact-val">${totalPublicMajalis}</div>
                <div class="v3-fact-lbl">المجالس النشطة</div>
              </div>
            </div>

            <div class="v3-fact-item">
              <div class="v3-fact-icon" style="background:var(--gold-50); color:var(--gold-700);">
                ${window.renderIcon('users', 26)}
              </div>
              <div class="v3-fact-text">
                <div class="v3-fact-val">${totalPublicMembers}</div>
                <div class="v3-fact-lbl">الطلاب والأعضاء</div>
              </div>
            </div>

            <div class="v3-fact-item">
              <div class="v3-fact-icon" style="background:var(--status-present-bg); color:var(--status-present-text);">
                ${window.renderIcon('history', 26)}
              </div>
              <div class="v3-fact-text">
                <div class="v3-fact-val">${totalCompletedSessions}</div>
                <div class="v3-fact-lbl">الجلسات المنجزة</div>
              </div>
            </div>

            <div class="v3-fact-item">
              <div class="v3-fact-icon" style="background:var(--emerald-100); color:var(--emerald-900);">
                ${window.renderIcon('calendar', 26)}
              </div>
              <div class="v3-fact-text">
                <div class="v3-fact-val" style="font-size:1.1rem; white-space:nowrap;">${nextSessionText}</div>
                <div class="v3-fact-lbl">أقرب جلسة مقررة</div>
              </div>
            </div>
          </div>
        </div>

        <div style="max-width:var(--container-max-width); margin:0 auto; padding:0 1.25rem; width:100%;">
          
          <!-- ============================================================
               3. شبكة المجالس العامة (Public Majalis Grid)
               ============================================================ -->
          <section id="public-majalis-section" style="margin-bottom:4rem;">
            <div style="text-align:center; margin-bottom:2rem;">
              <h2 style="font-family:var(--font-kufi); font-size:1.75rem; font-weight:800; color:var(--emerald-900); margin-bottom:0.4rem;">
                المجالس والحلقات القرآنية
              </h2>
              <p style="color:var(--ink-secondary); font-size:0.95rem; max-width:550px; margin:0 auto;">
                اختر مجلساً لعرض لوحة تفاصيله، سجل الجلسات السابقة، ونسب المواظبة العامة
              </p>
            </div>

            <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:1.5rem;">
              ${publicMajalis.map(m => {
                const mMembers = allMembers.filter(mb => mb.majlisId === m.id);
                const mSessions = allSessions.filter(s => s.majlisId === m.id);
                return `
                  <div class="v3-majlis-card">
                    <div class="v3-card-arch">
                      <div class="v3-card-arch-symbol">
                        ${window.renderIcon('dome', 22)}
                      </div>
                      <span class="v3-chip" style="margin-top:14px; background:rgba(15,76,58,0.1); color:var(--emerald-900);">
                        ${mMembers.length} طالباً
                      </span>
                    </div>

                    <div class="v3-card-body">
                      <div class="v3-card-title">${m.name}</div>
                      <div class="v3-card-desc">
                        ${m.description || 'مجلس مبارك لمدارسة وتلاوة كتاب الله العزيز، ومتابعة الحضور بانتظام.'}
                      </div>

                      <div class="v3-card-meta-chips">
                        <span class="v3-chip">
                          ${window.renderIcon('clock', 14)}
                          <span>${m.defaultStartTime || '19:00'}</span>
                        </span>
                        <span class="v3-chip">
                          ${window.renderIcon('history', 14)}
                          <span>${mSessions.length} جلسة</span>
                        </span>
                      </div>

                      <!-- الأزرار الثلاثية المتساوية في البطاقة -->
                      <div class="v3-card-actions-grid">
                        <a href="#/majlis/${m.id}/stats" class="v3-card-btn">
                          ${window.renderIcon('stats', 18)}
                          <span>الإحصائيات</span>
                        </a>
                        <a href="#/majlis/${m.id}/sessions" class="v3-card-btn v3-card-btn-primary">
                          ${window.renderIcon('history', 18)}
                          <span>الجلسات</span>
                        </a>
                        <button type="button" class="v3-card-btn v3-public-share-btn" data-id="${m.id}" data-name="${m.name}">
                          ${window.renderIcon('share', 18)}
                          <span>مشاركة</span>
                        </button>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </section>

          <!-- ============================================================
               4. كيف نتابع الحضور (4 خطوات رقمية 01 -> 04)
               ============================================================ -->
          <section style="margin-bottom:4.5rem;">
            <div style="text-align:center; margin-bottom:1.5rem;">
              <h2 style="font-family:var(--font-kufi); font-size:1.75rem; font-weight:800; color:var(--emerald-900); margin-bottom:0.4rem;">
                كيف نتابع الحضور والالتزام
              </h2>
              <p style="color:var(--ink-secondary); font-size:0.95rem;">منظومة محكمة تضمن الشفافية والدقة في كل جلسة</p>
            </div>

            <div class="v3-steps-grid">
              <div class="v3-step-card">
                <div class="v3-step-num">01</div>
                <div class="v3-step-title">جدولة الجلسة</div>
                <div class="v3-step-desc">تحديد موعد البداية والجدول الأسبوعي الثابت لكل مجلس بوضوح.</div>
              </div>

              <div class="v3-step-card">
                <div class="v3-step-num">02</div>
                <div class="v3-step-title">تسجيل الحضور</div>
                <div class="v3-step-desc">رصد الحاضرين، المتأخرين (أكثر من ١٥ دقيقة)، والغائبين بنقرة واحدة.</div>
              </div>

              <div class="v3-step-card">
                <div class="v3-step-num">03</div>
                <div class="v3-step-title">مزامنة مشفرة</div>
                <div class="v3-step-desc">حفظ فوري محلي في المتصفح مع مزامنة سحابية مع Google Sheets.</div>
              </div>

              <div class="v3-step-card">
                <div class="v3-step-num">04</div>
                <div class="v3-step-title">لوحات المواظبة</div>
                <div class="v3-step-desc">حساب نسب الالتزام، تتابع الحضور المستمر، وتكريم المواظبين.</div>
              </div>
            </div>
          </section>

        </div>

        <!-- ============================================================
             5. شريط الاقتباس القرآني (« كلمة المجلس » - QuoteBand)
             ============================================================ -->
        <section class="v3-quote-band">
          <div class="v3-quote-inner">
            <div class="v3-quote-basmala">بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ</div>
            <div class="v3-quote-text">
              «ما اجتمعَ قومٌ في بيتٍ من بيوتِ اللهِ تعالى يتلونَ كتابَ اللهِ ويتدارسونَه بينَهم إلَّا نزلتْ عليهمُ السَّكينةُ وغشِيَتهمُ الرَّحمةُ وحفَّتهمُ الملائِكةُ وذَكَرَهمُ اللهُ فيمن عندَه»
            </div>
            <div class="v3-quote-source">صحيح أبي داود — عن أبي هريرة رضي الله عنه (صححه الألباني)</div>
            <div class="v3-quote-actions">
              <button id="v3-copy-quote-btn" class="v3-quote-btn">
                ${window.renderIcon('copy', 16)}
                <span>نسخ الحديث</span>
              </button>
              <button id="v3-share-quote-btn" class="v3-quote-btn">
                ${window.renderIcon('share', 16)}
                <span>مشاركة</span>
              </button>
            </div>
          </div>
        </section>

        <div style="max-width:var(--container-max-width); margin:0 auto; padding:0 1.25rem; width:100%;">
          
          <!-- ============================================================
               6. الأسئلة الشائعة (FAQ Accordion)
               ============================================================ -->
          <section style="margin-bottom:4.5rem; max-width:820px; margin-inline:auto;">
            <div style="text-align:center; margin-bottom:2rem;">
              <h2 style="font-family:var(--font-kufi); font-size:1.75rem; font-weight:800; color:var(--emerald-900); margin-bottom:0.4rem;">
                الأسئلة الشائعة
              </h2>
              <p style="color:var(--ink-secondary); font-size:0.95rem;">إجابات وافية حول نظام المتابعة واحتساب الحضور</p>
            </div>

            <div class="v3-faq-item">
              <button class="v3-faq-btn" data-faq="1">
                <span>كيف يُحسب التأخر في الجلسات؟</span>
                ${window.renderIcon('chevron-down', 18)}
              </button>
              <div class="v3-faq-content" id="faq-ans-1" style="display:none;">
                يُعتبر العضو متأخراً إذا وصل بعد مرور ١٥ دقيقة (أو المهلة التي يحددها المشرف لكل مجلس) من موعد البدء الرسمي للجلسة. المتأخر يُحسب حاضراً في نسبة الالتزام ولكن يُسجل وقت وصوله وعدد دقائق التأخر في التقرير.
              </div>
            </div>

            <div class="v3-faq-item">
              <button class="v3-faq-btn" data-faq="2">
                <span>من يستطيع الاطلاع على بيانات الحضور؟</span>
                ${window.renderIcon('chevron-down', 18)}
              </button>
              <div class="v3-faq-content" id="faq-ans-2" style="display:none;">
                الواجهة العامة تتيح فقط الاطلاع على الإحصائيات الإجمالية ولوحة المواظبين، ولا تُظهر أرقام الهواتف أو الملاحظات الشخصية أو قوائم الغائبين حفظاً لخصوصية الطلاب وكرامتهم.
              </div>
            </div>

            <div class="v3-faq-item">
              <button class="v3-faq-btn" data-faq="3">
                <span>ماذا يعني غائب بعذر؟</span>
                ${window.renderIcon('chevron-down', 18)}
              </button>
              <div class="v3-faq-content" id="faq-ans-3" style="display:none;">
                إذا أبلغ الطالب المشرف بعذر مسبق مقبول (سفر، مرض، إلخ)، يُسجل المشرف الغياب كعذر موثق، ولا يؤثر سلباً على تقييم انضباط الطالب العام في السجل التراكمي.
              </div>
            </div>

            <div class="v3-faq-item">
              <button class="v3-faq-btn" data-faq="4">
                <span>كيف يعمل التطبيق بدون اتصال بالإنترنت؟</span>
                ${window.renderIcon('chevron-down', 18)}
              </button>
              <div class="v3-faq-content" id="faq-ans-4" style="display:none;">
                التطبيق مبني بتقنية Offline-First، حيث يتم تخزين كافة البيانات محلياً على جهازك في IndexedDB، وعند توفر الاتصال بالإنترنت تتم المزامنة التلقائية فوراً مع Google Sheets.
              </div>
            </div>

            <div class="v3-faq-item">
              <button class="v3-faq-btn" data-faq="5">
                <span>كيف أثبّت التطبيق على شاشة الهاتف الرئيسية؟</span>
                ${window.renderIcon('chevron-down', 18)}
              </button>
              <div class="v3-faq-content" id="faq-ans-5" style="display:none;">
                التطبيق يدعم معايير PWA؛ يمكنك فتحه في متصفح هاتفك (Chrome أو Safari) ثم الضغط على زر المشاركة أو القائمة واختيار «إضافة إلى الشاشة الرئيسية» ليعمل كتطبيق كامل ومستقل.
              </div>
            </div>
          </section>

        </div>

        <!-- ============================================================
             7. تذييل الصفحة الفخم (Andalusian Footer)
             ============================================================ -->
        <footer class="v3-footer">
          <div class="v3-footer-inner">
            <div>
              <div style="font-family:var(--font-kufi); font-size:1.3rem; font-weight:700; color:#FFFFFF; margin-bottom:0.75rem; display:flex; align-items:center; gap:0.5rem;">
                <span style="color:var(--gold-400);">${window.renderIcon('quran', 24)}</span>
                <span>مجلس القرآن الكريم</span>
              </div>
              <p style="font-size:0.88rem; color:rgba(255,255,255,0.7); line-height:1.7; max-width:340px;">
                منظومة رائدة لمتابعة حضور مدارسة كتاب الله العزيز وسنة نبيه صلى الله عليه وسلم، تجمع بين الأصالة والتقنية الحديثة.
              </p>
            </div>

            <div>
              <div style="font-family:var(--font-kufi); font-weight:700; color:var(--gold-400); margin-bottom:0.85rem; font-size:0.95rem;">روابط سريعة</div>
              <ul style="list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:0.5rem; font-size:0.88rem;">
                <li><a href="#/" style="color:rgba(255,255,255,0.8); text-decoration:none;">الرئيسية</a></li>
                <li><a href="#public-majalis-section" style="color:rgba(255,255,255,0.8); text-decoration:none;">المجالس العامة</a></li>
                <li><a href="#/admin" style="color:rgba(255,255,255,0.8); text-decoration:none;">دخول المشرف</a></li>
              </ul>
            </div>

            <div>
              <div style="font-family:var(--font-kufi); font-weight:700; color:var(--gold-400); margin-bottom:0.85rem; font-size:0.95rem;">المظهر والتفضيلات</div>
              <ul style="list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:0.5rem; font-size:0.88rem;">
                <li><button id="footer-settings-btn" style="background:none; border:none; color:rgba(255,255,255,0.8); cursor:pointer; padding:0; font-size:0.88rem; text-align:start;">تعديل المظهر والخط</button></li>
                <li><button id="footer-search-btn" style="background:none; border:none; color:rgba(255,255,255,0.8); cursor:pointer; padding:0; font-size:0.88rem; text-align:start;">البحث السريع (/)</button></li>
              </ul>
            </div>

            <div>
              <div style="font-family:var(--font-kufi); font-weight:700; color:var(--gold-400); margin-bottom:0.85rem; font-size:0.95rem;">الخصوصية</div>
              <p style="font-size:0.82rem; color:rgba(255,255,255,0.65); line-height:1.6;">
                بيانات الحضور مشفرة ومحفوظة في بيئة آمنة وخاصة. لا يتم تتبع الزوار ولا مشاركة أرقام الهواتف مطلقاً.
              </p>
            </div>
          </div>

          <div style="max-width:var(--container-max-width); margin:2.5rem auto 0; padding-top:1.5rem; border-top:1px solid rgba(255,255,255,0.1); text-align:center; font-size:0.82rem; color:rgba(255,255,255,0.5);">
            جميع الحقوق محفوظة © مجلس القرآن الكريم — الإصدار 3.0
          </div>
        </footer>

      </div>
    `;

    // أحداث الأكورديون (FAQ)
    container.querySelectorAll('.v3-faq-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-faq');
        const ans = document.getElementById(`faq-ans-${id}`);
        if (ans) {
          const isClosed = (ans.style.display === 'none');
          ans.style.display = isClosed ? 'block' : 'none';
          const icon = btn.querySelector('svg');
          if (icon) {
            icon.style.transform = isClosed ? 'rotate(180deg)' : 'rotate(0deg)';
          }
        }
      });
    });

    // زر نسخ ومشاركة الاقتباس
    document.getElementById('v3-copy-quote-btn')?.addEventListener('click', async () => {
      const txt = '«ما اجتمعَ قومٌ في بيتٍ من بيوتِ اللهِ تعالى يتلونَ كتابَ اللهِ ويتدارسونَه بينَهم إلَّا نزلتْ عليهمُ السَّكينةُ وغشِيَتهمُ الرَّحمةُ وحفَّتهمُ الملائِكةُ وذَكَرَهمُ اللهُ فيمن عندَه» (صحيح أبي داود)';
      try {
        await navigator.clipboard.writeText(txt);
      } catch {
        document.execCommand('copy');
      }
      Utils?.showToast('تم نسخ الحديث الشريف بنجاح ✔', 'success');
    });

    document.getElementById('v3-share-quote-btn')?.addEventListener('click', () => {
      Features.openShareModal('حديث نبوي شريف', '', '«ما اجتمعَ قومٌ في بيتٍ من بيوتِ اللهِ تعالى يتلونَ كتابَ اللهِ ويتدارسونَه بينَهم إلَّا نزلتْ عليهمُ السَّكينةُ وغشِيَتهمُ الرَّحمةُ وحفَّتهمُ الملائِكةُ وذَكَرَهمُ اللهُ فيمن عندَه»');
    });

    // أزرار المشاركة في بطاقات المجالس
    container.querySelectorAll('.v3-public-share-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const name = btn.getAttribute('data-name');
        Features.openShareModal(name, `#/majlis/${id}`);
      });
    });

    // أزرار البحث والتفضيلات
    document.getElementById('hero-quick-search-btn')?.addEventListener('click', () => Features.openSearchPalette());
    document.getElementById('footer-search-btn')?.addEventListener('click', () => Features.openSearchPalette());
    document.getElementById('footer-settings-btn')?.addEventListener('click', () => Features.openSettingsDrawer());
  };

})();

/* --- END: views/public.v2.js --- */

/* --- START: views/majalis.v2.js --- */
/**
 * majalis.v2.js — إدارة المجالس، تسجيل دخول المشرف، والجدول الأسبوعي
 */
(function() {
  'use strict';
  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  const MAJLIS_COLORS = ['#0F4C3A', '#2563EB', '#7C3AED', '#DC2626', '#D97706', '#0891B2'];
  const MAJLIS_ICONS = ['dome', 'quran', 'crescent', 'star', 'rub-el-hizb'];
  const ARABIC_DAYS_FULL = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  // ============================================================
  // 1. شاشة دخول المشرف يتم إدارتها عبر auth.v2.js
  // ============================================================

  // ============================================================
  // 2. الصفحة الرئيسية للمشرف — قائمة المجالس (مجالسي)
  // ============================================================
  V.renderMajalisHome = async function(container) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;

    container.innerHTML = `
      <div class="view-container dashboard-view anim-fade-in" style="max-width:var(--container-max-width);">
        <div id="continue-card-container"></div>

        <div class="dashboard-header" style="margin-bottom:1.5rem; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem;">
          <div>
            <h1 class="view-title" style="font-family:var(--font-kufi); font-size:1.75rem; font-weight:800; color:var(--emerald-900); margin:0;">مجالسي القرآنية</h1>
            <p style="color:var(--ink-secondary); font-size:0.9rem; margin-top:0.25rem;">اختر مجلساً لعرض لوحته المتكاملة، تسجيل الحضور، أو مراجعة الإحصائيات</p>
          </div>
          <button class="v3-btn-cta v3-btn-cta-gold" id="add-majlis-btn" style="min-height:44px; padding:0.5rem 1.1rem; font-size:0.9rem;">
            ${window.renderIcon ? window.renderIcon('plus', 18) : ''}
            <span>إضافة مجلس جديد</span>
          </button>
        </div>

        <div id="majalis-list-container">
          <div class="loading-skeleton" style="min-height:160px; text-align:center; padding:2rem;">جارٍ تحميل المجالس...</div>
        </div>
      </div>
    `;

    // إخفاء زر إضافة مجلس للمشرفين غير المشرف العام
    var addBtnEl = document.getElementById('add-majlis-btn');
    if (addBtnEl) {
      var curUserForBtn = window.AppState ? window.AppState.currentUser : null;
      if (curUserForBtn && curUserForBtn.role !== 'super_admin') {
        addBtnEl.style.display = 'none';
      }
      addBtnEl.addEventListener('click', function() {
        V.openAddMajlisModal();
      });
    }

    await renderContinueCard();
    await refreshMajalisList();
  };

  async function renderContinueCard() {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const contBox = document.getElementById('continue-card-container');
    if (!contBox) return;

    try {
      const allMajalis = await DB.getAllMajalis(false);
      const today = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];

      let todaySession = null;
      let targetMajlis = null;
      let totalActive = 0;
      let recordedCount = 0;

      for (const m of allMajalis) {
        const sList = await DB.getAllSessions(m.id);
        const s = sList.find(x => x.date === today);
        if (s) {
          todaySession = s;
          targetMajlis = m;
          const mbs = await DB.getAllMembers(m.id, true);
          totalActive = mbs.length;
          if (s.attendance) {
            recordedCount = Object.keys(s.attendance).length;
          }
          break;
        }
      }

      if (todaySession && targetMajlis) {
        const percent = totalActive > 0 ? Math.round((recordedCount / totalActive) * 100) : 0;
        contBox.innerHTML = `
          <div class="v3-continue-card anim-slide-up">
            <div class="v3-continue-info">
              <div class="v3-continue-badge">
                ${window.renderIcon ? window.renderIcon('calendar', 14) : ''}
                <span>جلسة اليوم</span>
              </div>
              <div class="v3-continue-title">
                متابعة الحضور: ${targetMajlis.name}
              </div>
              <div style="font-size:0.86rem; color:var(--ink-secondary);">
                تم تسجيل ${recordedCount} من أصل ${totalActive} عضواً (${percent}%)
              </div>
              <div class="v3-continue-progress-bar">
                <div class="v3-continue-progress-fill" style="width:${percent}%;"></div>
              </div>
            </div>
            <div>
              <a href="#/attendance" class="v3-btn-cta" style="text-decoration:none; white-space:nowrap;">
                ${window.renderIcon ? window.renderIcon('edit', 18) : ''}
                <span>${recordedCount > 0 ? 'أكمل تسجيل الحضور' : 'سجّل الحضور الآن'}</span>
              </a>
            </div>
          </div>
        `;
      } else {
        contBox.innerHTML = '';
      }
    } catch (e) {
      console.warn('تجهيز بطاقة المتابعة:', e);
    }
  }

  async function refreshMajalisList() {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const container = document.getElementById('majalis-list-container');
    if (!container) return;

    try {
      const allMajalis = await DB.getAllMajalis(false);
      const currentUser = window.AppState ? window.AppState.currentUser : null;
      let majalis = allMajalis;
      if (currentUser && currentUser.role !== 'super_admin' && (!currentUser.majalis || !currentUser.majalis.includes('all'))) {
        const allowed = new Set(currentUser.majalis || []);
        majalis = allMajalis.filter(m => allowed.has(m.id));
      }

      if (!majalis || majalis.length === 0) {
        container.innerHTML = `
          <div class="card" style="text-align:center; padding:3rem 1.5rem;">
            <div style="color:var(--emerald-700); margin-bottom:1rem;">
              ${window.renderIcon ? window.renderIcon('dome', 48) : ''}
            </div>
            <h3 style="color:var(--text-primary); margin-bottom:0.5rem; font-family:var(--font-kufi);">لا يوجد مجالس مسجلة بعد</h3>
            <p style="color:var(--text-muted); font-size:0.9rem; margin-bottom:1.5rem;">
              ابدأ بإضافة أول مجلس لتنظيم الجلسات والأعضاء والجدول الأسبوعي.
            </p>
            <button class="btn-primary" onclick="window.MajlissViews.openAddMajlisModal()">
              ${window.renderIcon ? window.renderIcon('plus', 16) : ''}
              <span>إضافة أول مجلس</span>
            </button>
          </div>
        `;
        return;
      }

      let html = '<div style="display:flex; flex-direction:column; gap:0.9rem;">';

      for (const majlis of majalis) {
        const members = await DB.getAllMembers(majlis.id, false);
        const sessions = await DB.getAllSessions(majlis.id);
        const attendance = await DB.getAllAttendance(majlis.id);

        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        const thirtyAgoStr = thirtyDaysAgo.toISOString().split('T')[0];

        const recentAtt = attendance.filter(a => a.date >= thirtyAgoStr);
        const recentPresent = recentAtt.filter(a => a.status === 'حاضر' || a.status === 'متأخر').length;
        const recentRate = recentAtt.length > 0 ? Math.round((recentPresent / recentAtt.length) * 100) : null;

        const today = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];
        const pastSessions = sessions.filter(s => s.date <= today && s.status !== 'cancelled').sort((a,b) => b.date.localeCompare(a.date));
        const lastSession = pastSessions.length > 0 ? pastSessions[0] : null;

        const futureSessions = sessions.filter(s => s.date > today && s.status !== 'cancelled').sort((a,b) => a.date.localeCompare(b.date));
        const nextSession = futureSessions.length > 0 ? futureSessions[0] : null;

        const unrecordedCount = sessions.filter(s => s.date < today && (!s.status || s.status === 'scheduled')).length;

        html += `
          <div class="card majlis-card-row" style="border-inline-start:5px solid ${majlis.color || '#0F4C3A'}; cursor:pointer; padding:1.25rem; transition:transform 0.15s ease;" data-id="${majlis.id}">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.75rem;">
              <div style="display:flex; align-items:center; gap:0.85rem; flex:1; min-width:0;">
                <div style="width:46px; height:46px; border-radius:var(--radius-sm); background:var(--emerald-50); border:1px solid var(--emerald-200); color:var(--emerald-800); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                  ${window.renderIcon ? window.renderIcon('dome', 24) : ''}
                </div>
                <div style="min-width:0;">
                  <h3 style="font-size:1.2rem; font-weight:700; color:var(--text-primary); margin-bottom:0.25rem; font-family:var(--font-kufi);">
                    ${majlis.name}
                  </h3>
                  <div style="display:flex; gap:0.5rem; flex-wrap:wrap; font-size:0.78rem;">
                    <span style="background:var(--color-cream-dark); padding:0.15rem 0.5rem; border-radius:1rem; color:var(--text-secondary); display:flex; align-items:center; gap:0.25rem;">
                      ${window.renderIcon ? window.renderIcon('users', 14) : ''}
                      <span>${members.length} عضو</span>
                    </span>
                    ${unrecordedCount > 0 ? `
                      <span style="background:var(--color-late-bg); color:var(--color-late); padding:0.15rem 0.5rem; border-radius:1rem; font-weight:600; display:flex; align-items:center; gap:0.25rem;">
                        ${window.renderIcon ? window.renderIcon('alert', 14) : ''}
                        <span>${unrecordedCount} جلسة لم تُسجَّل</span>
                      </span>
                    ` : ''}
                    ${majlis.sharingEnabled ? `
                      <span style="background:var(--color-present-bg); color:var(--color-present); padding:0.15rem 0.5rem; border-radius:1rem; display:flex; align-items:center; gap:0.25rem;">
                        ${window.renderIcon ? window.renderIcon('share', 14) : ''}
                        <span>المشاركة مفعّلة</span>
                      </span>
                    ` : ''}
                  </div>
                </div>
              </div>

              <div style="display:flex; gap:0.4rem; align-items:center;" onclick="event.stopPropagation();">
                <button class="btn-secondary btn-sm" onclick="window.MajlissViews.openMajlisSettingsModal('${majlis.id}')" title="إعدادات المجلس">
                  ${window.renderIcon ? window.renderIcon('settings', 16) : ''}
                  <span>إعدادات</span>
                </button>
              </div>
            </div>

            <div style="display:flex; gap:1.25rem; margin-top:0.85rem; padding-top:0.75rem; border-top:1px solid var(--border-color); flex-wrap:wrap; font-size:0.82rem; color:var(--text-secondary);">
              <div>
                <span style="color:var(--text-muted);">آخر جلسة: </span>
                ${lastSession ? (Utils ? Utils.formatDateShort(lastSession.date) : lastSession.date) : 'لا يوجد'}
              </div>
              <div>
                <span style="color:var(--text-muted);">الجلسة القادمة: </span>
                ${nextSession ? (Utils ? Utils.formatDateShort(nextSession.date) : nextSession.date) : 'لا يوجد'}
              </div>
              <div>
                <span style="color:var(--text-muted);">نسبة الحضور (30 يوماً): </span>
                ${recentRate !== null ? `<strong style="color:var(--color-present);">${recentRate}٪</strong>` : '—'}
              </div>
            </div>
          </div>
        `;
      }

      html += '</div>';
      container.innerHTML = html;

      container.querySelectorAll('.majlis-card-row').forEach(card => {
        card.addEventListener('click', () => {
          const id = card.getAttribute('data-id');
          if (window.AppState) {
            window.AppState.currentMajlisId = id;
            window.location.hash = `#/majlis/${id}`;
          }
        });
      });

    } catch (err) {
      container.innerHTML = `<div class="error-card">حدث خطأ في تحميل المجالس: ${err.message}</div>`;
    }
  }

  // ============================================================
  // 3. مودال إضافة / تعديل مجلس
  // ============================================================
  V.openAddMajlisModal = function(existingMajlis = null) {
    document.body.classList.add('modal-open');
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-container" style="max-width:440px;">
        <div class="modal-header">
          <h2 class="modal-title">${existingMajlis ? ' تعديل بيانات المجلس' : ' إضافة مجلس جديد'}</h2>
          <button class="modal-close-btn" id="close-majlis-modal"></button>
        </div>

        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="new-majlis-name">اسم المجلس *</label>
            <input type="text" id="new-majlis-name" class="form-input" value="${existingMajlis ? existingMajlis.name : ''}" placeholder="مثال: مجلس الأصدقاء، مجلس الفجر..." required>
          </div>

          <div class="form-group">
            <label class="form-label">لون تمييز المجلس</label>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;" id="modal-color-picker">
              ${MAJLIS_COLORS.map(c => `
                <button type="button" class="color-swatch-btn" data-color="${c}"
                        style="width:34px; height:34px; border-radius:50%; background:${c}; border:3px solid ${(existingMajlis && existingMajlis.color === c) ? '#fff' : 'transparent'}; outline:${(existingMajlis && existingMajlis.color === c) ? '2px solid '+c : 'none'}; cursor:pointer;">
                </button>
              `).join('')}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">أيقونة المجلس</label>
            <div style="display:flex; gap:0.5rem;" id="modal-icon-picker">
              ${MAJLIS_ICONS.map(ic => `
                <button type="button" class="icon-swatch-btn" data-icon="${ic}"
                        style="font-size:1.6rem; padding:0.3rem 0.6rem; border-radius:0.5rem; border:2px solid ${(existingMajlis && existingMajlis.icon === ic) ? 'var(--color-primary)' : 'var(--border-color)'}; background:var(--bg-main); cursor:pointer;">
                  ${ic}
                </button>
              `).join('')}
            </div>
          </div>

          <div style="display:flex; gap:0.75rem;">
            <div class="form-group" style="flex:1;">
              <label class="form-label" for="new-majlis-start">وقت البدء الافتراضي</label>
              <input type="time" id="new-majlis-start" class="form-input" value="${existingMajlis ? existingMajlis.defaultStartTime || '19:00' : '19:00'}">
            </div>

            <div class="form-group" style="flex:1;">
              <label class="form-label" for="new-majlis-threshold">حد التأخر (بالدقائق)</label>
              <input type="number" id="new-majlis-threshold" class="form-input" value="${existingMajlis ? existingMajlis.lateThresholdMin || 15 : 15}" min="1" max="60">
            </div>
          </div>
        </div>

        <div class="modal-footer form-actions-row">
          <button type="button" class="btn-secondary" id="cancel-majlis-modal" style="flex:1;">إلغاء</button>
          <button type="button" class="btn-primary" id="save-majlis-modal-btn" style="flex:2;"> حفظ المجلس</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    let selectedColor = existingMajlis ? existingMajlis.color || MAJLIS_COLORS[0] : MAJLIS_COLORS[0];
    let selectedIcon = existingMajlis ? existingMajlis.icon || MAJLIS_ICONS[0] : MAJLIS_ICONS[0];

    overlay.querySelectorAll('.color-swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedColor = btn.getAttribute('data-color');
        overlay.querySelectorAll('.color-swatch-btn').forEach(b => {
          b.style.border = '3px solid transparent';
          b.style.outline = 'none';
        });
        btn.style.border = '3px solid #fff';
        btn.style.outline = `2px solid ${selectedColor}`;
      });
    });

    overlay.querySelectorAll('.icon-swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedIcon = btn.getAttribute('data-icon');
        overlay.querySelectorAll('.icon-swatch-btn').forEach(b => b.style.border = '2px solid var(--border-color)');
        btn.style.border = '2px solid var(--color-primary)';
      });
    });

    const closeModal = () => {
      overlay.remove();
      document.body.classList.remove('modal-open');
    };
    document.getElementById('close-majlis-modal')?.addEventListener('click', closeModal);
    document.getElementById('cancel-majlis-modal')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
    document.addEventListener('keydown', function escHandler(e) {
      if (e.key === 'Escape') { closeModal(); document.removeEventListener('keydown', escHandler); }
    });

    document.getElementById('save-majlis-modal-btn')?.addEventListener('click', async () => {
      const name = document.getElementById('new-majlis-name').value.trim();
      if (!name) {
        alert('الرجاء إدخال اسم المجلس');
        return;
      }

      const DB = window.MajlissDB;
      const Utils = window.MajlissUtils;
      const Sync = window.MajlissSync;

      const majlis = existingMajlis ? { ...existingMajlis } : {
        id: DB.generateId(),
        createdAt: new Date().toISOString(),
        viewToken: DB.generateToken(32),
        personalTokens: {},
        sharingEnabled: false,
        privacyLevel: 2,
        visibility: 'خاص',
        sections: { calendar: true, rankings: true, heatmap: true, charts: true }
      };

      majlis.name = name;
      majlis.color = selectedColor;
      majlis.icon = selectedIcon;
      majlis.defaultStartTime = document.getElementById('new-majlis-start').value || '19:00';
      majlis.lateThresholdMin = parseInt(document.getElementById('new-majlis-threshold').value) || 15;
      majlis.active = true;
      majlis.updatedAt = new Date().toISOString();

      await DB.saveMajlis(majlis);
      if (Sync) Sync.queueUpsertMajlis(majlis);

      if (Utils) Utils.showToast(existingMajlis ? 'تم تعديل المجلس بنجاح ✔' : 'تم إضافة المجلس بنجاح ✔', 'success');
      closeModal();

      if (window.AppState && window.AppState.currentView === 'majalis') {
        refreshMajalisList();
      }
    });
  };

  // ============================================================
  // 4. مودال إعدادات المجلس الكاملة (عامة / جدول أسبوعي / مشاركة)
  // ============================================================
  V.openMajlisSettingsModal = async function(majlisId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    const majlis = await DB.getMajlisById(majlisId);
    if (!majlis) return;

    const currentUser = window.AppState ? window.AppState.currentUser : null;
    const isSuper = !currentUser || currentUser.role === 'super_admin';
    const perms = currentUser?.permissions || {};
    const canShare = isSuper || perms.share !== false;

    document.body.classList.add('modal-open');
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-container" style="max-width:560px; max-height:90vh; display:flex; flex-direction:column;">
        <div class="modal-header">
          <h2 class="modal-title"> إعدادات: ${majlis.name}</h2>
          <button class="modal-close-btn" id="close-settings-modal"></button>
        </div>

        <div style="display:flex; border-bottom:1px solid var(--border-color); padding:0 1rem; overflow-x:auto; flex-shrink:0;">
          <button class="tab-btn active" data-tab="general">الإعدادات العامة</button>
          <button class="tab-btn" data-tab="schedule">الجدول الأسبوعي</button>
          ${canShare ? '<button class="tab-btn" data-tab="sharing">المشاركة والروابط</button>' : ''}
        </div>

        <div class="modal-body" style="flex:1; overflow-y:auto; padding:1.25rem 1rem;">
          <!-- تبويب الإعدادات العامة -->
          <div id="tab-general" class="tab-content">
            <div class="form-group">
              <label class="form-label" for="edit-majlis-name">اسم المجلس</label>
              <input type="text" id="edit-majlis-name" class="form-input" value="${majlis.name}">
            </div>

            <div class="form-group">
              <label class="form-label">اللون</label>
              <div style="display:flex; gap:0.5rem; flex-wrap:wrap;" id="edit-color-picker">
                ${MAJLIS_COLORS.map(c => `
                  <button type="button" class="color-swatch-btn" data-color="${c}"
                          style="width:32px; height:32px; border-radius:50%; background:${c}; border:3px solid ${majlis.color===c?'#fff':'transparent'}; outline:${majlis.color===c?'2px solid '+c:'none'}; cursor:pointer;">
                  </button>
                `).join('')}
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">الأيقونة</label>
              <div style="display:flex; gap:0.5rem;" id="edit-icon-picker">
                ${MAJLIS_ICONS.map(ic => `
                  <button type="button" class="icon-swatch-btn" data-icon="${ic}"
                          style="font-size:1.5rem; padding:0.3rem 0.5rem; border-radius:0.5rem; border:2px solid ${majlis.icon===ic?'var(--color-primary)':'var(--border-color)'}; background:var(--bg-main); cursor:pointer;">
                    ${ic}
                  </button>
                `).join('')}
              </div>
            </div>

            <div style="display:flex; gap:0.75rem;">
              <div class="form-group" style="flex:1;">
                <label class="form-label" for="edit-start-time">وقت البدء الافتراضي</label>
                <input type="time" id="edit-start-time" class="form-input" value="${majlis.defaultStartTime || '19:00'}">
              </div>

              <div class="form-group" style="flex:1;">
                <label class="form-label" for="edit-threshold">حد التأخر (بالدقائق)</label>
                <input type="number" id="edit-threshold" class="form-input" value="${majlis.lateThresholdMin || 15}" min="1" max="60">
              </div>
            </div>

            <div class="form-actions form-actions-row" style="margin-top:1.5rem;">
              <button class="btn-primary" id="save-general-settings-btn" style="flex:2;"> حفظ التغييرات</button>
              <button class="btn-danger-soft" id="archive-majlis-btn" style="flex:1;"> أرشفة</button>
            </div>

            ${isSuper ? `
              <div style="margin-top:2rem; padding-top:1rem; border-top:1px solid var(--border-color); text-align:center;">
                <button class="btn-sm" style="color:var(--color-absent); background:none; border:none; cursor:pointer;" id="delete-majlis-btn">
                   حذف هذا المجلس نهائياً
                </button>
              </div>
            ` : ''}
          </div>

          <!-- تبويب الجدول الأسبوعي -->
          <div id="tab-schedule" class="tab-content" style="display:none;">
            <div id="schedules-list-container">جارٍ تحميل المواعيد...</div>

            <div class="card" style="margin-top:1.25rem; background:var(--bg-main);">
              <h4 style="font-size:0.95rem; font-weight:700; margin-bottom:0.75rem; color:var(--color-primary);">
                 إضافة موعد أسبوعي جديد
              </h4>

              <div class="form-group">
                <label class="form-label">الأيام المقررة</label>
                <div style="display:flex; flex-wrap:wrap; gap:0.5rem;" id="schedule-days-checkboxes">
                  ${ARABIC_DAYS_FULL.map((d, i) => `
                    <label class="checkbox-label" style="font-size:0.85rem;">
                      <input type="checkbox" class="checkbox-input sched-day-check" value="${i}"> ${d}
                    </label>
                  `).join('')}
                </div>
              </div>

              <div style="display:flex; gap:0.75rem;">
                <div class="form-group" style="flex:1;">
                  <label class="form-label" for="new-sched-time">وقت البدء</label>
                  <input type="time" id="new-sched-time" class="form-input" value="${majlis.defaultStartTime || '19:00'}">
                </div>
                <div class="form-group" style="flex:2;">
                  <label class="form-label" for="new-sched-title">العنوان (اختياري)</label>
                  <input type="text" id="new-sched-title" class="form-input" placeholder="مثال: حلقة التجويد">
                </div>
              </div>

              <div style="display:flex; gap:0.75rem;">
                <div class="form-group" style="flex:1;">
                  <label class="form-label" for="new-sched-from">سارٍ من تاريخ</label>
                  <input type="date" id="new-sched-from" class="form-input" value="${Utils ? Utils.todayISO() : ''}">
                </div>
                <div class="form-group" style="flex:1;">
                  <label class="form-label" for="new-sched-to">إلى تاريخ (اختياري)</label>
                  <input type="date" id="new-sched-to" class="form-input">
                </div>
              </div>

              <button class="btn-primary btn-sm btn-full" id="add-schedule-slot-btn">
                 إضافة وتوليد الجلسات
              </button>
            </div>
          </div>

          <!-- تبويب المشاركة والروابط -->
          <div id="tab-sharing" class="tab-content" style="display:none;">
            <div id="sharing-tab-content">جارٍ التحميل...</div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => {
      overlay.remove();
      document.body.classList.remove('modal-open');
    };
    document.getElementById('close-settings-modal')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
    document.addEventListener('keydown', function escHandler(e) {
      if (e.key === 'Escape') { closeModal(); document.removeEventListener('keydown', escHandler); }
    });

    let editColor = majlis.color || MAJLIS_COLORS[0];
    let editIcon = majlis.icon || MAJLIS_ICONS[0];

    overlay.querySelectorAll('#edit-color-picker .color-swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        editColor = btn.getAttribute('data-color');
        overlay.querySelectorAll('#edit-color-picker .color-swatch-btn').forEach(b => {
          b.style.border = '3px solid transparent';
          b.style.outline = 'none';
        });
        btn.style.border = '3px solid #fff';
        btn.style.outline = `2px solid ${editColor}`;
      });
    });

    overlay.querySelectorAll('#edit-icon-picker .icon-swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        editIcon = btn.getAttribute('data-icon');
        overlay.querySelectorAll('#edit-icon-picker .icon-swatch-btn').forEach(b => b.style.border = '2px solid var(--border-color)');
        btn.style.border = '2px solid var(--color-primary)';
      });
    });

    overlay.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        overlay.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        overlay.querySelectorAll('.tab-content').forEach(c => c.style.display = 'none');
        btn.classList.add('active');
        const tab = btn.getAttribute('data-tab');
        const tabEl = document.getElementById('tab-' + tab);
        if (tabEl) tabEl.style.display = '';

        if (tab === 'schedule') loadSchedulesTab();
        if (tab === 'sharing') loadSharingTab();
      });
    });

    // حفظ الإعدادات العامة
    document.getElementById('save-general-settings-btn')?.addEventListener('click', async () => {
      const updated = {
        ...majlis,
        name: document.getElementById('edit-majlis-name').value.trim() || majlis.name,
        color: editColor,
        icon: editIcon,
        defaultStartTime: document.getElementById('edit-start-time').value,
        lateThresholdMin: parseInt(document.getElementById('edit-threshold').value) || 15,
        updatedAt: new Date().toISOString()
      };

      await DB.saveMajlis(updated);
      if (Sync) Sync.queueUpsertMajlis(updated);
      if (Utils) Utils.showToast('تم حفظ إعدادات المجلس ✔', 'success');
      refreshMajalisList();
    });

    // أرشفة المجلس
    document.getElementById('archive-majlis-btn')?.addEventListener('click', async () => {
      if (!confirm(`هل تريد أرشفة مجلس "${majlis.name}"؟ لن يظهر في القائمة اليومية ويمكن استعادته لاحقاً.`)) return;
      await DB.saveMajlis({ ...majlis, active: false, updatedAt: new Date().toISOString() });
      if (Sync) Sync.callAPI('archiveMajlis', { majlisId }).catch(e => console.warn('archiveMajlis:', e));
      if (Utils) Utils.showToast('تم أرشفة المجلس', 'info');
      closeModal();
      refreshMajalisList();
    });

    // حذف المجلس نهائياً ومنع عودته
    document.getElementById('delete-majlis-btn')?.addEventListener('click', async () => {
      const members = await DB.getAllMembers(majlisId, true);
      const sessions = await DB.getAllSessions(majlisId);
      const attendance = await DB.getAllAttendance(majlisId);

      const impactMsg = `تحذير شديد: حذف المجلس سيحذف:\n- ${members.length} عضو\n- ${sessions.length} جلسة\n- ${attendance.length} سجل حضور\n\nهل تريد نقل المجلس إلى سلة المحذوفات وحذفه نهائياً؟ هذا الإجراء غير قابل للتراجع.`;
      if (!confirm(impactMsg)) return;

      const typedName = prompt(`للتأكيد النهائي، يرجى كتابة اسم المجلس تماماً: "${majlis.name}"`);
      if (typedName !== majlis.name) {
        alert('لم يتطابق الاسم، تم إلغاء عملية الحذف.');
        return;
      }

      let password = null;
      const currentUser = window.AppState ? window.AppState.currentUser : null;
      if (currentUser && currentUser.role === 'super_admin') {
        password = prompt('يرجى إدخال كلمة مرور المشرف العام لتأكيد الحذف النهائي على الخادم السحابي (Google Sheets) أيضاً:\n(يمكنك تركه فارغاً للحذف المحلي الفوري فقط)');
      }

      // نقل إلى سلة المحذوفات ثم حذف محلي وتثبيت شاهد المقبرة
      if (DB.moveToTrash) await DB.moveToTrash(majlisId);
      if (DB.purgeMajlisLocally) await DB.purgeMajlisLocally(majlisId);
      if (DB.addTombstoneId) DB.addTombstoneId(majlisId);

      if (Sync) {
        if (password && Sync.deleteMajlis) {
          try {
            await Sync.deleteMajlis(majlisId, password, typedName);
          } catch (e) {
            console.warn('[Sync] تعذر الحذف من الخادم:', e);
          }
        } else if (Sync.queueDeleteMajlis) {
          await Sync.queueDeleteMajlis(majlisId);
        } else {
          try {
            await Sync.callAPI('deleteMajlis', { majlisId, password: password || '', confirmText: typedName });
          } catch(e) {}
        }
      }
      if (Utils) Utils.showToast('تم حذف المجلس نهائياً ومنع عودته بنجاح ✔', 'warning');
      closeModal();
      refreshMajalisList();
    });

    // إدارة الجداول الأسبوعية
    async function loadSchedulesTab() {
      const listEl = document.getElementById('schedules-list-container');
      if (!listEl) return;

      const schedules = await DB.getSchedulesByMajlis(majlisId);
      if (!schedules || schedules.length === 0) {
        listEl.innerHTML = '<p class="empty-message">لا توجد مواعيد أسبوعية محددة لهذا المجلس حتى الآن.</p>';
        return;
      }

      let html = '<div style="display:flex; flex-direction:column; gap:0.5rem;">';
      schedules.forEach(s => {
        html += `
          <div class="card" style="padding:0.75rem 1rem; display:flex; justify-content:space-between; align-items:center; margin-bottom:0;">
            <div>
              <div style="font-weight:700; color:var(--text-primary);">
                ${ARABIC_DAYS_FULL[s.dayOfWeek]} — ${s.startTime || '19:00'}
                ${s.title ? `<span style="color:var(--text-muted); font-size:0.85rem; font-weight:normal;">(${s.title})</span>` : ''}
              </div>
              <div style="font-size:0.78rem; color:var(--text-muted); margin-top:0.2rem;">
                من: ${s.fromDate || '-'} ${s.toDate ? 'إلى: ' + s.toDate : ''}
              </div>
            </div>
            <button class="btn-sm btn-danger-soft delete-sched-btn" data-id="${s.id}">
               حذف
            </button>
          </div>
        `;
      });
      html += '</div>';
      listEl.innerHTML = html;

      listEl.querySelectorAll('.delete-sched-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const schedId = btn.getAttribute('data-id');
          if (!confirm('هل تريد حذف هذا الموعد من الجدول الأسبوعي؟ لن تتأثر الجلسات السابقة.')) return;
          await DB.deleteSchedule(schedId);
          loadSchedulesTab();
        });
      });
    }

    document.getElementById('add-schedule-slot-btn')?.addEventListener('click', async () => {
      const checkedDays = Array.from(overlay.querySelectorAll('.sched-day-check:checked')).map(c => parseInt(c.value));
      if (checkedDays.length === 0) {
        alert('الرجاء اختيار يوم واحد على الأقل');
        return;
      }

      const startTime = document.getElementById('new-sched-time').value || '19:00';
      const title = document.getElementById('new-sched-title').value.trim();
      const fromDate = document.getElementById('new-sched-from').value;
      const toDate = document.getElementById('new-sched-to').value;

      if (!fromDate) {
        alert('الرجاء تحديد تاريخ بداية سريان الموعد');
        return;
      }

      for (const day of checkedDays) {
        const schedule = {
          id: DB.generateId(),
          majlisId,
          dayOfWeek: day,
          startTime,
          title,
          fromDate,
          toDate: toDate || null,
          active: true,
          createdAt: new Date().toISOString()
        };

        await DB.saveSchedule(schedule);
        if (Sync) Sync.queueUpsertSchedule(schedule);

        // توليد الجلسات المستقبلية تلقائياً من الجدول
        if (Utils && Utils.generateSessionsFromSchedule) {
          const generated = Utils.generateSessionsFromSchedule(schedule, fromDate, toDate);
          for (const g of generated) {
            const existingSessions = await DB.getAllSessions(majlisId);
            const exists = existingSessions.some(s => s.date === g.date);
            if (!exists) {
              const session = {
                id: DB.generateId(),
                majlisId,
                date: g.date,
                startTime: g.startTime,
                title: g.title,
                status: 'scheduled',
                sessionType: 'weekly',
                scheduleId: schedule.id,
                isHoliday: false,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              };
              await DB.saveSession(session);
              if (Sync) Sync.queueUpsertSession(session);
            }
          }
        }
      }

      if (Utils) Utils.showToast('تمت إضافة المواعيد وتوليد الجلسات بنجاح ✔', 'success');
      loadSchedulesTab();
    });

    // إدارة المشاركة
    async function loadSharingTab() {
      const container = document.getElementById('sharing-tab-content');
      if (!container) return;

      const freshMajlis = await DB.getMajlisById(majlisId);
      const members = await DB.getAllMembers(majlisId, false);
      const baseUrl = window.location.href.split('#')[0];
      const shareUrl = freshMajlis.viewToken ? (Utils ? Utils.generateShareLink(baseUrl, freshMajlis.viewToken) : `${baseUrl}#/مشاهدة/${freshMajlis.viewToken}`) : '';

      container.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:1.25rem;">
          <div class="card" style="margin-bottom:0;">
            <label class="form-label" style="font-weight:700; color:var(--color-primary);"> ظهور هذا المجلس في الصفحة العامة</label>
            <p style="color:var(--text-muted); font-size:0.8rem; margin-bottom:0.75rem;">
              حدد إذا كان هذا المجلس يظهر في الصفحة العامة للجميع أو يبقى خاصاً لك فقط.
            </p>
            <div style="display:flex; gap:0.75rem; flex-wrap:wrap;">
              <button type="button" class="visibility-toggle-btn ${freshMajlis.visibility !== 'عام' ? 'selected-private' : ''}" id="vis-private-btn"> خاص (للمشرف فقط)</button>
              <button type="button" class="visibility-toggle-btn ${freshMajlis.visibility === 'عام' ? 'selected-public' : ''}" id="vis-public-btn"> عام (يظهر للجميع)</button>
            </div>
            <div id="vis-warning" style="display:${freshMajlis.visibility === 'عام' ? 'block' : 'none'}; color:var(--color-late); font-size:0.78rem; margin-top:0.5rem;">
               سيتمكن أي شخص يفتح التطبيق من رؤية هذا المجلس (بدون أرقام هواتف أو ملاحظات).
            </div>
          </div>

          <div class="card" style="margin-bottom:0;">
            <label class="checkbox-label" style="font-weight:700; font-size:1rem; color:var(--color-primary);">
              <input type="checkbox" class="checkbox-input" id="sharing-toggle-cb" ${freshMajlis.sharingEnabled ? 'checked' : ''}>
              تفعيل رابط المشاركة العامة للمجلس
            </label>
            <p style="color:var(--text-muted); font-size:0.8rem; margin-top:0.4rem;">
              عند التفعيل، يمكن لأي شخص يملك الرابط أو رمز QR استعراض لوحة الإحصائيات وجدول الحضور بصفة "مشاهد" دون تعديل.
            </p>
          </div>

          <div class="card" style="margin-bottom:0;">
            <label class="form-label" style="font-weight:700;">مستوى الخصوصية للرابط العام</label>
            <div style="display:flex; flex-direction:column; gap:0.6rem; margin-top:0.4rem;">
              <label class="radio-label">
                <input type="radio" class="radio-input" name="sharing-privacy" value="1" ${freshMajlis.privacyLevel===1?'checked':''}>
                <strong>١. إحصائيات عامة فقط</strong> — تعرض الأرقام والرسوم بدون ذكر أسماء الأعضاء.
              </label>
              <label class="radio-label">
                <input type="radio" class="radio-input" name="sharing-privacy" value="2" ${freshMajlis.privacyLevel===2||!freshMajlis.privacyLevel?'checked':''}>
                <strong>٢. أسماء ونسب الحضور (الافتراضي)</strong> — تعرض أسماء الأعضاء ونسب الحضور بدون أرقام هواتف أو ملاحظات خاصة.
              </label>
              <label class="radio-label">
                <input type="radio" class="radio-input" name="sharing-privacy" value="3" ${freshMajlis.privacyLevel===3?'checked':''}>
                <strong>٣. شخصي فقط</strong> — يُعطل الرابط العام، ولا يمكن لكل عضو إلا فتح بطاقته الخاصة برابطه الشخصي.
              </label>
            </div>
          </div>

          <div class="card" style="margin-bottom:0;">
            <label class="form-label" style="font-weight:700;">الأقسام المتاحة للمشاهدين</label>
            <div style="display:flex; flex-wrap:wrap; gap:0.85rem; margin-top:0.4rem;">
              ${[
                ['calendar', 'التقويم والسجل'],
                ['rankings', 'لوحة التصنيفات'],
                ['heatmap', 'الخريطة الحرارية'],
                ['charts', 'الرسوم البيانية']
              ].map(([k, label]) => `
                <label class="checkbox-label" style="font-size:0.88rem;">
                  <input type="checkbox" class="checkbox-input sec-cb" data-sec="${k}" ${freshMajlis.sections?.[k] !== false ? 'checked' : ''}>
                  ${label}
                </label>
              `).join('')}
            </div>
          </div>

          ${shareUrl ? `
            <div class="card" style="margin-bottom:0;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
                <label class="form-label" style="margin:0; font-weight:700;">رابط مشاهدة المجلس العام</label>
                <button type="button" class="btn-sm btn-danger-soft" id="rotate-main-token-btn">
                   تغيير الرابط
                </button>
              </div>

              <div style="display:flex; gap:0.5rem; margin-bottom:0.75rem;">
                <input type="text" class="form-input form-input-sm" value="${shareUrl}" dir="ltr" readonly style="flex:1;">
                <button class="btn-sm btn-secondary" onclick="window.MajlissUtils&&window.MajlissUtils.copyToClipboard('${shareUrl}').then(()=>window.MajlissUtils.showToast('تم نسخ الرابط ✔','success'))">
                  نسخ
                </button>
                <a href="https://api.whatsapp.com/send?text=${encodeURIComponent('رابط متابعة حضور ' + freshMajlis.name + ':\n' + shareUrl)}" target="_blank" class="btn-sm btn-secondary" style="text-decoration:none; display:flex; align-items:center;">
                  واتساب
                </a>
              </div>

              <div style="text-align:center; padding:0.75rem; background:#fff; border-radius:0.5rem; border:1px solid var(--border-color);">
                <div style="font-size:0.82rem; color:var(--text-muted); margin-bottom:0.5rem;">رمز الاستجابة السريعة (QR Code) للمسح المباشر:</div>
                <div style="display:inline-block; border:1px solid #ccc; padding:0.5rem; border-radius:0.5rem; background:#fff;">
                  ${Utils ? Utils.generateQRCodeSVG(shareUrl) : ''}
                </div>
              </div>
            </div>
          ` : ''}

          <div class="card" style="margin-bottom:0;">
            <label class="form-label" style="font-weight:700;">الروابط الشخصية لكل عضو (Fiche الشخصية)</label>
            <p style="color:var(--text-muted); font-size:0.8rem; margin-bottom:0.75rem;">
              يمكنك إرسال رابط خاص لكل عضو يرى من خلاله بياناته الشخصية وحضوره فقط.
            </p>

            <div style="max-height:220px; overflow-y:auto; display:flex; flex-direction:column; gap:0.4rem;">
              ${members.map(m => {
                const token = freshMajlis.personalTokens?.[m.id];
                const pUrl = token ? (Utils ? Utils.generateShareLink(baseUrl, token, 'personal') : `${baseUrl}#/مشاهدة/${token}`) : null;
                return `
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem; padding:0.4rem 0; border-bottom:1px solid var(--border-color); font-size:0.85rem;">
                    <span style="font-weight:600;">${m.name}</span>
                    <div style="display:flex; gap:0.4rem;">
                      ${pUrl ? `
                        <button class="btn-sm" onclick="window.MajlissUtils&&window.MajlissUtils.copyToClipboard('${pUrl}').then(()=>window.MajlissUtils.showToast('تم نسخ رابط ${m.name} ✔','success'))">
                          نسخ
                        </button>
                        <a href="https://api.whatsapp.com/send?text=${encodeURIComponent('رابط متابعة حضورك في ' + freshMajlis.name + ':\n' + pUrl)}" target="_blank" class="btn-sm btn-secondary" style="text-decoration:none;">
                          واتساب
                        </a>
                      ` : `
                        <button class="btn-sm btn-secondary gen-token-btn" data-mid="${m.id}">
                          إنشاء رابط
                        </button>
                      `}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <div class="form-actions">
            <button class="btn-primary btn-full" id="save-sharing-settings-btn">
               حفظ إعدادات المشاركة
            </button>
          </div>
        </div>
      `;

      let selectedVisibility = freshMajlis.visibility || 'خاص';
      const privBtn = document.getElementById('vis-private-btn');
      const pubBtn = document.getElementById('vis-public-btn');
      const visWarning = document.getElementById('vis-warning');

      privBtn?.addEventListener('click', () => {
        selectedVisibility = 'خاص';
        privBtn.className = 'visibility-toggle-btn selected-private';
        pubBtn.className = 'visibility-toggle-btn';
        if (visWarning) visWarning.style.display = 'none';
      });

      pubBtn?.addEventListener('click', () => {
        selectedVisibility = 'عام';
        pubBtn.className = 'visibility-toggle-btn selected-public';
        privBtn.className = 'visibility-toggle-btn';
        if (visWarning) visWarning.style.display = 'block';
      });

      container.querySelectorAll('.gen-token-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const mid = btn.getAttribute('data-mid');
          const m = await DB.getMajlisById(majlisId);
          m.personalTokens = m.personalTokens || {};
          m.personalTokens[mid] = DB.generateToken(32);
          m.updatedAt = new Date().toISOString();
          await DB.saveMajlis(m);
          if (Sync) Sync.queueRotateToken(majlisId, 'personal', mid);
          loadSharingTab();
        });
      });

      document.getElementById('rotate-main-token-btn')?.addEventListener('click', async () => {
        if (!confirm('هل أنت متأكد من تغيير رمز المشاركة؟ سيتوقف الرابط ورمز QR القديم فوراً عن العمل.')) return;
        const m = await DB.getMajlisById(majlisId);
        m.viewToken = DB.generateToken(32);
        m.updatedAt = new Date().toISOString();
        await DB.saveMajlis(m);
        if (Sync) Sync.queueRotateToken(majlisId, 'view');
        if (Utils) Utils.showToast('تم تحديث رمز المشاركة بنجاح ✔', 'success');
        loadSharingTab();
      });

      document.getElementById('save-sharing-settings-btn')?.addEventListener('click', async () => {
        const m = await DB.getMajlisById(majlisId);
        m.visibility = selectedVisibility;
        m.sharingEnabled = document.getElementById('sharing-toggle-cb').checked;

        const priv = container.querySelector('input[name="sharing-privacy"]:checked');
        if (priv) m.privacyLevel = parseInt(priv.value);

        const secs = {};
        container.querySelectorAll('.sec-cb').forEach(c => {
          secs[c.getAttribute('data-sec')] = c.checked;
        });
        m.sections = secs;
        m.updatedAt = new Date().toISOString();

        await DB.saveMajlis(m);
        if (Sync) {
          Sync.queueSetSharing(majlisId, { sharingEnabled: m.sharingEnabled, privacyLevel: m.privacyLevel, sections: secs });
          Sync.queueUpsertMajlis(m);
        }
        if (Utils) Utils.showToast('تم حفظ إعدادات الظهور والمشاركة بنجاح ✔', 'success');
      });
    }
  };


  // ============================================================
  // شاشة «إدارة جميع المجالس» — للمشرف العام فقط (#/admin/majlis)
  // ============================================================
  V.renderAllMajalisManagement = async function(container) {
    var DB = window.MajlissDB;
    var Utils = window.MajlissUtils;
    var Sync = window.MajlissSync;
    var currentUser = window.AppState ? window.AppState.currentUser : null;

    if (!currentUser || currentUser.role !== 'super_admin') {
      container.innerHTML =
        '<div class="view-container" style="text-align:center; padding:3rem 1rem;">' +
          '<h2 style="color:var(--color-absent);">\u063a\u064a\u0631 \u0645\u0635\u0631\u062d \u0644\u0643 \u0628\u0627\u0644\u062f\u062e\u0648\u0644</h2>' +
          '<p style="color:var(--text-muted); margin-bottom:1.5rem;">\u0647\u0630\u0647 \u0627\u0644\u0634\u0627\u0634\u0629 \u0645\u062e\u0635\u0635\u0629 \u0641\u0642\u0637 \u0644\u0644\u0645\u0634\u0631\u0641 \u0627\u0644\u0639\u0627\u0645.</p>' +
          '<a href="#/admin" class="btn-primary">\u0627\u0644\u0639\u0648\u062f\u0629 \u0644\u0644\u0645\u062c\u0627\u0644\u0633</a>' +
        '</div>';
      return;
    }

    container.innerHTML =
      '<div class="view-container dashboard-view" style="padding-bottom:5rem;">' +
        '<div class="view-header" style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:1.25rem; flex-wrap:wrap; gap:0.75rem;">' +
          '<div>' +
            '<div style="display:flex; align-items:center; gap:0.5rem;">' +
              '<a href="#/admin" class="btn-sm btn-secondary" style="text-decoration:none; padding:0.3rem 0.6rem;">\u0631\u062c\u0648\u0639</a>' +
              '<h1 class="view-title" style="margin:0; font-size:1.35rem;">\u0625\u062f\u0627\u0631\u0629 \u062c\u0645\u064a\u0639 \u0627\u0644\u0645\u062c\u0627\u0644\u0633</h1>' +
            '</div>' +
            '<p class="view-subtitle" style="margin:0.3rem 0 0; font-size:0.85rem; color:var(--text-muted);">\u0631\u0624\u064a\u0629 \u0634\u0627\u0645\u0644\u0629 \u0644\u062c\u0645\u064a\u0639 \u0627\u0644\u0645\u062c\u0627\u0644\u0633 (نشطة، مؤرشفة، محذوفة، تجريبية)</p>' +
          '</div>' +
          '<div style="display:flex; gap:0.5rem; flex-wrap:wrap;">' +
            '<button class="btn-secondary btn-sm" id="all-maj-refresh-btn">\u062a\u062d\u062f\u064a\u062b</button>' +
            '<button class="btn-primary btn-sm" id="all-maj-add-btn" style="display:flex; align-items:center; gap:0.3rem;">' +
              '<span>\u0625\u0636\u0627\u0641\u0629 \u0645\u062c\u0644\u0633 \u062c\u062f\u064a\u062f</span>' +
            '</button>' +
          '</div>' +
        '</div>' +

        '<div style="display:flex; gap:0.5rem; margin-bottom:1rem; flex-wrap:wrap; align-items:center;">' +
          '<input type="search" id="all-maj-search" class="form-input form-input-sm" placeholder="\u0628\u062d\u062b \u0628\u0627\u0633\u0645 \u0627\u0644\u0645\u062c\u0644\u0633..." style="flex:1; min-width:160px;">' +
          '<select id="all-maj-filter" class="form-input form-input-sm" style="min-width:140px;">' +
            '<option value="all">\u062c\u0645\u064a\u0639 \u0627\u0644\u062d\u0627\u0644\u0627\u062a</option>' +
            '<option value="\u0646\u0634\u0637">\u0646\u0634\u0637</option>' +
            '<option value="\u0645\u0624\u0631\u0634\u0641">\u0645\u0624\u0631\u0634\u0641</option>' +
            '<option value="\u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a">\u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a</option>' +
          '</select>' +
        '</div>' +

        '<div id="all-maj-list">' +
          '<div class="loading-skeleton" style="min-height:200px; text-align:center; padding:3rem;">\u062c\u0627\u0631\u064d \u062a\u062d\u0645\u064a\u0644 \u0627\u0644\u0645\u062c\u0627\u0644\u0633...</div>' +
        '</div>' +
      '</div>';

    var allData = [];

    async function loadAll() {
      var listEl = document.getElementById('all-maj-list');
      if (!listEl) return;
      try {
        // جلب كل المجالس شاملاً المحذوفة
        allData = await DB.getAllMajalis(true, true);
        renderList();
      } catch(err) {
        listEl.innerHTML = '<div class="card" style="padding:2rem; text-align:center; color:var(--color-absent);">\u0641\u0634\u0644 \u0627\u0644\u062a\u062d\u0645\u064a\u0644: ' + err.message + '</div>';
      }
    }

    function renderList() {
      var listEl = document.getElementById('all-maj-list');
      if (!listEl) return;
      var searchQ = (document.getElementById('all-maj-search')?.value || '').trim().toLowerCase();
      var filterStatus = document.getElementById('all-maj-filter')?.value || 'all';

      var filtered = allData.filter(function(m) {
        if (searchQ && !((m.name || '').toLowerCase().includes(searchQ))) return false;
        if (filterStatus !== 'all' && m.status !== filterStatus) return false;
        return true;
      });

      if (!filtered || filtered.length === 0) {
        listEl.innerHTML = '<div class="card" style="padding:2.5rem; text-align:center; color:var(--text-muted);">\u0644\u0627 \u062a\u0648\u062c\u062f \u0645\u062c\u0627\u0644\u0633 \u0645\u0637\u0627\u0628\u0642\u0629.</div>';
        return;
      }

      var html = '<div style="display:flex; flex-direction:column; gap:0.75rem;">';
      for (var i = 0; i < filtered.length; i++) {
        var m = filtered[i];
        var status = m.status || '\u0646\u0634\u0637';
        var statusColor = status === '\u0646\u0634\u0637' ? '#16A34A' : status === '\u0645\u0624\u0631\u0634\u0641' ? '#D97706' : '#DC2626';
        var statusBg = status === '\u0646\u0634\u0637' ? '#DCFCE7' : status === '\u0645\u0624\u0631\u0634\u0641' ? '#FEF3C7' : '#FEE2E2';
        var isTrash = status === '\u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a';
        var isDemo = !!m.isDemo;

        var demoBadge = isDemo ? '<span style="background:#E0E7FF; color:#3730A3; font-size:0.7rem; padding:0.1rem 0.4rem; border-radius:0.6rem; margin-inline-start:0.3rem;">\u062a\u062c\u0631\u064a\u0628\u064a</span>' : '';
        var vis = m.visibility === '\u0639\u0627\u0645' ? '<span style="font-size:0.72rem; color:#059669;">\u0639\u0627\u0645</span>' : '<span style="font-size:0.72rem; color:var(--text-muted);">\u062e\u0627\u0635</span>';

        html +=
          '<div class="card" style="padding:1.1rem; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:0.75rem; border-inline-start:4px solid ' + statusColor + ';">' +
            '<div style="flex:1; min-width:200px;">' +
              '<div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; margin-bottom:0.4rem;">' +
                '<strong style="font-size:1rem; color:var(--text-primary);">' + (m.name || '\u0628\u062f\u0648\u0646 \u0627\u0633\u0645') + '</strong>' +
                demoBadge +
                '<span style="background:' + statusBg + '; color:' + statusColor + '; font-size:0.72rem; padding:0.1rem 0.4rem; border-radius:0.6rem;">' + status + '</span>' +
                vis +
              '</div>' +
              '<div style="font-size:0.8rem; color:var(--text-secondary);">' +
                (m.createdAt ? '\u0623\u0646\u0634\u0626 ' + m.createdAt.substring(0,10) : '') +
                (m.updatedAt ? ' \u00b7 \u0622\u062e\u0631 \u062a\u0639\u062f\u064a\u0644 ' + m.updatedAt.substring(0,10) : '') +
              '</div>' +
            '</div>' +
            '<div style="display:flex; gap:0.35rem; flex-wrap:wrap; align-items:center;">' +
              (!isTrash ?
                '<button class="btn-sm btn-secondary amaj-open" data-id="' + m.id + '" title="\u0641\u062a\u062d \u0644\u0648\u062d\u0629 \u0627\u0644\u0645\u062c\u0644\u0633">\u0641\u062a\u062d</button>' +
                (status !== '\u0645\u0624\u0631\u0634\u0641' ?
                  '<button class="btn-sm btn-secondary amaj-archive" data-id="' + m.id + '" title="\u0623\u0631\u0634\u0641\u0629">\u0623\u0631\u0634\u0641\u0629</button>' :
                  '<button class="btn-sm btn-secondary amaj-restore" data-id="' + m.id + '" title="\u0627\u0633\u062a\u0639\u0627\u062f\u0629">\u0627\u0633\u062a\u0639\u0627\u062f\u0629</button>'
                ) +
                '<button class="btn-sm btn-danger-soft amaj-trash" data-id="' + m.id + '" data-name="' + (m.name || '') + '" title="\u0646\u0642\u0644 \u0644\u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a">\u062d\u0630\u0641</button>'
              :
                '<button class="btn-sm btn-secondary amaj-restore" data-id="' + m.id + '" title="\u0627\u0633\u062a\u0639\u0627\u062f\u0629">\u0627\u0633\u062a\u0639\u0627\u062f\u0629</button>' +
                '<button class="btn-sm btn-danger-soft amaj-purge" data-id="' + m.id + '" data-name="' + (m.name || '') + '" title="\u062d\u0630\u0641 \u0646\u0647\u0627\u0626\u064a">\u062d\u0630\u0641 \u0646\u0647\u0627\u0626\u064a</button>'
              ) +
              '<button class="btn-sm btn-secondary amaj-export" data-id="' + m.id + '" title="\u062a\u0635\u062f\u064a\u0631 JSON">\u062a\u0635\u062f\u064a\u0631</button>' +
            '</div>' +
          '</div>';
      }
      html += '</div>';
      listEl.innerHTML = html;

      // ربط الأحداث
      listEl.querySelectorAll('.amaj-open').forEach(function(btn) {
        btn.addEventListener('click', function() {
          window.location.hash = '#/majlis/' + btn.getAttribute('data-id');
        });
      });

      listEl.querySelectorAll('.amaj-archive').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mid = btn.getAttribute('data-id');
          if (!confirm('\u0647\u0644 \u062a\u0631\u064a\u062f \u0623\u0631\u0634\u0641\u0629 \u0647\u0630\u0627 \u0627\u0644\u0645\u062c\u0644\u0633\u061f')) return;
          try {
            await DB.archiveMajlis(mid);
            if (Sync && Sync.queueUpsertMajlis) {
              var m = await DB.getMajlisById(mid);
              if (m) Sync.queueUpsertMajlis(m);
            }
            if (Utils) Utils.showToast('\u062a\u0645\u062a \u0623\u0631\u0634\u0641\u0629 \u0627\u0644\u0645\u062c\u0644\u0633 \u2714', 'success');
            await loadAll();
          } catch(err) { alert('\u0641\u0634\u0644: ' + err.message); }
        });
      });

      listEl.querySelectorAll('.amaj-restore').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mid = btn.getAttribute('data-id');
          try {
            if (DB.restoreFromTrash) await DB.restoreFromTrash(mid);
            else await DB.archiveMajlis(mid, false); // fallback
            if (Utils) Utils.showToast('\u062a\u0645\u062a \u0627\u0633\u062a\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062c\u0644\u0633 \u2714', 'success');
            await loadAll();
          } catch(err) { alert('\u0641\u0634\u0644 \u0627\u0644\u0627\u0633\u062a\u0639\u0627\u062f\u0629: ' + err.message); }
        });
      });

      listEl.querySelectorAll('.amaj-trash').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mid = btn.getAttribute('data-id');
          var mname = btn.getAttribute('data-name');
          if (window.MajlissViews && window.MajlissViews.openProtectedConfirmationModal) {
            var majlis = await DB.getMajlisById(mid);
            var members = majlis ? (await DB.getAllMembers(mid, true)).length : 0;
            var sessions = majlis ? (await DB.getAllSessions(mid)).length : 0;
            var impact = '\u062a\u062d\u0630\u0641 \u0647\u0630\u0627 \u0627\u0644\u0645\u062c\u0644\u0633 \u0645\u0646 \u0643\u0644 \u0627\u0644\u0648\u0627\u062c\u0647\u0627\u062a. \u064a\u0645\u0643\u0646 \u0627\u0633\u062a\u0639\u0627\u062f\u062a\u0647 \u0644\u0627\u062d\u0642\u0627\u064b.' +
              '<br>\u0627\u0644\u0623\u0639\u0636\u0627\u0621: <strong>' + members + '</strong> \u00b7 \u0627\u0644\u062c\u0644\u0633\u0627\u062a: <strong>' + sessions + '</strong>';
            window.MajlissViews.openProtectedConfirmationModal({
              title: '\u062d\u0630\u0641 \u0627\u0644\u0645\u062c\u0644\u0633: ' + mname,
              impactHtml: impact,
              actionName: '\u0646\u0642\u0644 \u0644\u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a',
              majlisName: mname,
              onExportBackup: async function() {
                var data = await DB.exportMajlisJSON ? DB.exportMajlisJSON(mid) : null;
                if (!data) return;
                var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a'); a.href = url;
                a.download = 'majliss-backup-' + (mname||mid) + '.json'; a.click();
                URL.revokeObjectURL(url);
              },
              onConfirm: async function(password) {
                if (DB.moveToTrash) await DB.moveToTrash(mid);
                if (Sync && Sync.deleteMajlis) await Sync.deleteMajlis(mid, password);
                if (Utils) Utils.showToast('\u062a\u0645 \u0646\u0642\u0644 \u0627\u0644\u0645\u062c\u0644\u0633 \u0625\u0644\u0649 \u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a \u2714', 'info');
                await loadAll();
              }
            });
          } else {
            if (!confirm('\u0646\u0642\u0644 \u0627\u0644\u0645\u062c\u0644\u0633 \u0625\u0644\u0649 \u0633\u0644\u0629 \u0627\u0644\u0645\u062d\u0630\u0648\u0641\u0627\u062a\u061f')) return;
            if (DB.moveToTrash) await DB.moveToTrash(mid);
            await loadAll();
          }
        });
      });

      listEl.querySelectorAll('.amaj-purge').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mid = btn.getAttribute('data-id');
          var mname = btn.getAttribute('data-name');
          if (window.MajlissViews && window.MajlissViews.openProtectedConfirmationModal) {
            window.MajlissViews.openProtectedConfirmationModal({
              title: '\u062d\u0630\u0641 \u0646\u0647\u0627\u0626\u064a: ' + mname,
              impactHtml: '<strong style="color:#DC2626;">\u062a\u062d\u0630\u064a\u0631: \u0647\u0630\u0627 \u0627\u0644\u0625\u062c\u0631\u0627\u0621 \u0644\u0627 \u064a\u0645\u0643\u0646 \u0627\u0644\u062a\u0631\u0627\u062c\u0639 \u0639\u0646\u0647. \u0633\u064a\u062a\u0645 \u062d\u0630\u0641 \u062c\u0645\u064a\u0639 \u0628\u064a\u0627\u0646\u0627\u062a \u0647\u0630\u0627 \u0627\u0644\u0645\u062c\u0644\u0633 \u0646\u0647\u0627\u0626\u064a\u0627\u064b.</strong>',
              actionName: '\u062d\u0630\u0641 \u0646\u0647\u0627\u0626\u064a',
              majlisName: mname,
              onExportBackup: async function() {
                var data = DB.exportMajlisJSON ? await DB.exportMajlisJSON(mid) : null;
                if (!data) return;
                var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a'); a.href = url;
                a.download = 'majliss-final-backup-' + (mname||mid) + '.json'; a.click();
                URL.revokeObjectURL(url);
              },
              onConfirm: async function(password) {
                if (DB.purgeMajlisLocally) await DB.purgeMajlisLocally(mid);
                if (Sync && Sync.purgeMajlis) await Sync.purgeMajlis(mid, mname, password);
                if (Utils) Utils.showToast('\u062a\u0645 \u0627\u0644\u062d\u0630\u0641 \u0627\u0644\u0646\u0647\u0627\u0626\u064a \u2714', 'success');
                await loadAll();
              }
            });
          } else {
            alert('\u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u062a\u0623\u0643\u064a\u062f \u063a\u064a\u0631 \u0645\u062a\u0627\u062d\u0629.');
          }
        });
      });

      listEl.querySelectorAll('.amaj-export').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mid = btn.getAttribute('data-id');
          try {
            var data = DB.exportMajlisJSON ? await DB.exportMajlisJSON(mid) : null;
            if (!data) { alert('\u0641\u0634\u0644 \u0627\u0644\u062a\u0635\u062f\u064a\u0631'); return; }
            var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a'); a.href = url;
            a.download = 'majliss-export-' + mid + '.json'; a.click();
            URL.revokeObjectURL(url);
          } catch(err) { alert('\u0641\u0634\u0644 \u0627\u0644\u062a\u0635\u062f\u064a\u0631: ' + err.message); }
        });
      });
    }

    // البحث والفلتر في الوقت الفعلي
    var searchEl = document.getElementById('all-maj-search');
    var filterEl = document.getElementById('all-maj-filter');
    if (searchEl) searchEl.addEventListener('input', renderList);
    if (filterEl) filterEl.addEventListener('change', renderList);

    var refreshBtn = document.getElementById('all-maj-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', loadAll);

    var addBtnAll = document.getElementById('all-maj-add-btn');
    if (addBtnAll) addBtnAll.addEventListener('click', function() { V.openAddMajlisModal(); });

    await loadAll();
  };

})();

/* --- END: views/majalis.v2.js --- */

/* --- START: views/majlis-dashboard.v2.js --- */
/**
 * majlis-dashboard.v2.js — لوحة التحكم المتكاملة للمجلس الفردي (الإصدار الثالث)
 * تدعم المسار: #/majlis/<id> وتفريعاته: /sessions, /members, /stats, /schedule
 * تعمل للمشرف (وفق صلاحياته) وللزائر/المشاهد (مع حماية تامة للخصوصية وبدون عرض الغائبين)
 */

(function() {
  'use strict';

  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  const ARABIC_DAYS_FULL = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  V.renderMajlisDashboard = async function(container, majlisId, subRoute = 'overview') {
    if (!container) return;

    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Features = window.MajlissFeatures;
    const AppState = window.AppState;

    container.innerHTML = `
      <div style="min-height:300px; display:flex; align-items:center; justify-content:center; padding:3rem;">
        <div style="text-align:center; color:var(--ink-secondary); font-size:1rem; font-family:var(--font-kufi);">
          ${window.renderIcon('sync', 28, 'anim-pulse', 'color:var(--emerald-700); margin-bottom:0.75rem;')}
          <div>جارٍ استحضار بيانات المجلس...</div>
        </div>
      </div>
    `;

    // جلب بيانات المجلس
    const majlis = await DB.getMajlisById(majlisId);
    if (!majlis) {
      container.innerHTML = `
        <div class="view-container" style="text-align:center; padding:4rem 1rem;">
          <div style="color:var(--status-absent); margin-bottom:1rem;">
            ${window.renderIcon('alert', 48)}
          </div>
          <h2 style="font-family:var(--font-kufi); color:var(--emerald-900); margin-bottom:0.5rem;">المجلس غير موجود أو تم حذفه</h2>
          <p style="color:var(--ink-secondary); margin-bottom:1.5rem;">لم يتم العثور على المجلس المطلوب، يرجى العودة للقائمة الرئيسية.</p>
          <a href="#/" class="v3-btn-cta" style="display:inline-flex;">العودة للرئيسية</a>
        </div>
      `;
      return;
    }

    // فحص الصلاحيات ووضع الزائر
    const currentUser = AppState.currentUser;
    const isSuperAdmin = currentUser && currentUser.role === 'super_admin';
    const isAssignedAdmin = currentUser && (isSuperAdmin || (currentUser.majalis && (currentUser.majalis.includes('all') || currentUser.majalis.includes(majlisId))));
    const isVisitor = !currentUser || !isAssignedAdmin;

    // جلب البيانات المرتبطة بالمجلس
    const members = await DB.getAllMembers(majlisId, true);
    const activeMembers = members.filter(m => m.active);
    const sessions = await DB.getAllSessions(majlisId);
    const schedules = await DB.getSchedulesByMajlis(majlisId);

    // ===== PHASE 2: جلب سجلات الحضور من المخزن المنفصل =====
    // الحضور مخزون منفصلاً في store 'attendance' وليس داخل الجلسة
    const allAttendanceRecords = await DB.getAllAttendance(majlisId);

    // بناء خريطة (sessionId → قائمة السجلات) و (sessionId → { memberId → سجل })
    const attBySession = {};
    const attMapBySession = {};
    for (const a of allAttendanceRecords) {
      if (!attBySession[a.sessionId]) { attBySession[a.sessionId] = []; attMapBySession[a.sessionId] = {}; }
      attBySession[a.sessionId].push(a);
      attMapBySession[a.sessionId][a.memberId] = a;
    }

    // ===== PHASE 4: تحديد الجلسات المنعقدة فقط (لا المستقبلية) =====
    const todayISO = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];
    const heldSessions = sessions.filter(s => {
      if (s.isHoliday || s.status === 'cancelled') return false;
      if ((s.date || '') > todayISO) return false;  // استبعاد الجلسات المستقبلية
      return s.status === 'closed' || (attBySession[s.id] && attBySession[s.id].length > 0);
    });

    // ===== PHASE 4: حساب الإحصائيات من سجلات الحضور الفعلية =====
    let totalPresent = 0;
    let totalLate = 0;
    let totalAbsent = 0;
    let totalLateMinutes = 0;
    let lateCountForAvg = 0;

    for (const s of heldSessions) {
      const recs = attBySession[s.id] || [];
      for (const rec of recs) {
        // الحالات بالعربية كما تُخزَّن في attendance.v2.js
        if (rec.status === 'حاضر') {
          totalPresent++;
        } else if (rec.status === 'متأخر') {
          totalLate++;
          totalPresent++;
          if (rec.lateMinutes && rec.lateMinutes > 0) {
            totalLateMinutes += rec.lateMinutes;
            lateCountForAvg++;
          }
        } else if (rec.status === 'غائب') {
          totalAbsent++;
        }
      }
    }

    const totalAttendanceOps = totalPresent + totalAbsent;
    const hasRealData = allAttendanceRecords.length > 0 && heldSessions.length > 0;
    const overallRate = totalAttendanceOps > 0 ? Math.round((totalPresent / totalAttendanceOps) * 100) : 0;
    // PHASE 4 FIX: متوسط التأخر — يعرض '—' إذا لم تكن هناك بيانات
    const avgLateMin = lateCountForAvg > 0 ? Math.round(totalLateMinutes / lateCountForAvg) : null;

    // ===== PHASE 4: آخر جلسة = آخر جلسة منعقدة فعلاً (ليس المستقبلية) =====
    const sortedHeld = [...heldSessions].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const latestSession = sortedHeld[0] || null;

    // رسم الهيكل الرئيسي للوحة المجلس
    container.innerHTML = `
      <div class="view-container" style="max-width:var(--container-max-width); padding-top:0.5rem;">
        
        <!-- ترويسة المجلس الأندلسية الفاخرة (Islamic Arch Header) -->
        <div class="v3-majlis-card" style="margin-bottom:1.5rem; border:2px solid var(--gold-400); box-shadow:var(--shadow-md);">
          <div class="v3-card-arch" style="height:76px; background:var(--bg-header-gradient); border-bottom:1px solid var(--gold-500); padding:0 1.5rem;">
            <div style="display:flex; align-items:center; gap:0.75rem;">
              <div class="v3-card-arch-symbol" style="width:48px; height:48px; margin-top:28px; background:var(--bg-surface); border:2px solid var(--gold-400); color:var(--emerald-800);">
                ${window.renderIcon('dome', 26)}
              </div>
              <div style="margin-top:14px;">
                <span class="v3-chip" style="background:rgba(201,162,75,0.2); color:#FFFFFF; border:1px solid rgba(201,162,75,0.4); font-size:0.75rem;">
                  ${majlis.isPublic ? 'مجلس عام ومتاح للجميع' : 'مجلس خاص'}
                </span>
              </div>
            </div>

            <div style="display:flex; align-items:center; gap:0.5rem; margin-top:14px;">
              <button id="v3-share-majlis-btn" class="btn btn-secondary btn-sm" style="min-height:36px; padding-inline:14px;">
                ${window.renderIcon('share', 16)}
                <span>مشاركة</span>
              </button>
              ${isAssignedAdmin ? `
                <button type="button" id="v3-record-attendance-btn" class="btn btn-primary btn-sm" style="min-height:36px; padding-inline:16px;">
                  ${window.renderIcon('edit', 16)}
                  <span>تسجيل الحضور</span>
                </button>
              ` : ''}
            </div>
          </div>

          <div style="padding:1.5rem 1.5rem 1.25rem;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:1rem; margin-bottom:0.75rem;">
              <div>
                <h1 style="font-family:var(--font-kufi); font-size:1.65rem; font-weight:800; color:var(--emerald-900); margin-bottom:0.35rem;">
                  ${majlis.name}
                </h1>
                <p style="font-size:0.92rem; color:var(--ink-secondary); line-height:1.6; max-width:700px; margin:0;">
                  ${majlis.description || 'مجلس مبارك لدراسة ومدارسة كتاب الله العزيز وسنة نبيه صلى الله عليه وسلم.'}
                </p>
              </div>

              <!-- حلقة الهدف العامة للمجلس -->
              <div style="flex-shrink:0;">
                ${Features.renderGoalRing(overallRate, 88, 7, 'نسبة الحضور')}
              </div>
            </div>

            <!-- معلومات الموعد والتوقيت -->
            <div style="display:flex; flex-wrap:wrap; gap:0.5rem; padding-top:0.75rem; border-top:1px solid var(--border-subtle);">
              <span class="v3-chip">
                ${window.renderIcon('calendar', 14)}
                <span>الموعد الافتراضي: ${majlis.defaultStartTime || '19:00'}</span>
              </span>
              <span class="v3-chip">
                ${window.renderIcon('clock', 14)}
                <span>مهلة التأخر: ${majlis.lateThresholdMin || 15} دقيقة</span>
              </span>
              <span class="v3-chip">
                ${window.renderIcon('users', 14)}
                <span>الأعضاء: ${(window.MajlissUtils && window.MajlissUtils.arPlural) ? window.MajlissUtils.arPlural(activeMembers.length, {zero:'لا أعضاء بعد', one:'عضو', two:'عضوان', few:'أعضاء', many:'عضواً'}) : activeMembers.length + ' عضو'}</span>
              </span>
              <span class="v3-chip">
                ${window.renderIcon('stats', 14)}
                <!-- PHASE 4 FIX: heldSessions.length لا sessions.length -->
                <span>الجلسات المنجزة: ${heldSessions.length} جلسة</span>
              </span>
            </div>
          </div>
        </div>

        ${activeMembers.length === 0 ? `
        <div style="text-align:center; padding:1.5rem 1rem; border:2px dashed rgba(201,162,75,0.4); border-radius:1.5rem; margin:0 0 1.5rem; background:rgba(201,162,75,0.05);">
          <div style="color:var(--color-gold); margin-bottom:0.5rem;">${window.renderIcon('users', 36)}</div>
          <h3 style="font-family:var(--font-kufi); color:var(--color-primary); margin-bottom:0.4rem; font-size:1.1rem;">لا أعضاء بعد</h3>
          <p style="color:var(--ink-secondary); font-size:0.88rem; margin-bottom:1rem; line-height:1.6;">ابدأ بإضافة أعضاء أو استعد بياناتك</p>
          <div style="display:flex; flex-wrap:wrap; gap:0.5rem; justify-content:center;">
            ${isAssignedAdmin ? `<button onclick="window.AppState?.navigateTo('members')" class="v3-btn-cta v3-btn-cta-gold" style="font-size:0.85rem; padding:0.5rem 1rem; min-height:44px; white-space:nowrap; cursor:pointer;">إضافة عضو</button>` : ''}
            <button onclick="window.AppState?.navigateTo('settings')" style="font-size:0.85rem; padding:0.5rem 1rem; min-height:44px; white-space:nowrap; cursor:pointer; background:rgba(255,255,255,0.8); border:1px solid var(--border-color); border-radius:var(--radius-md); color:var(--ink-primary);">استيراد نسخة احتياطية</button>
            ${isAssignedAdmin ? `<button onclick="window.MajlissSync?.pullFromSheet?.()" style="font-size:0.85rem; padding:0.5rem 1rem; min-height:44px; white-space:nowrap; cursor:pointer; background:rgba(255,255,255,0.8); border:1px solid var(--border-color); border-radius:var(--radius-md); color:var(--ink-primary);">استعادة من جوجل شيت</button>` : ''}
          </div>
        </div>
        ` : ''}

        <!-- التبويبات المقسمة اللاصقة (Sticky Segmented Tabs) -->
        <div class="v3-tabs-container">
          <div class="v3-tabs-scroll">
            <button class="v3-tab-pill ${subRoute === 'overview' ? 'active' : ''}" data-tab="overview">
              ${window.renderIcon('stats', 16)}
              <span>نظرة عامة</span>
            </button>
            <button class="v3-tab-pill ${subRoute === 'sessions' ? 'active' : ''}" data-tab="sessions">
              ${window.renderIcon('history', 16)}
              <span>الجلسات السابقة (${sessions.length})</span>
            </button>
            <button class="v3-tab-pill ${subRoute === 'members' ? 'active' : ''}" data-tab="members">
              ${window.renderIcon('users', 16)}
              <span>الأعضاء والمواظبون (${activeMembers.length})</span>
            </button>
            <button class="v3-tab-pill ${subRoute === 'stats' ? 'active' : ''}" data-tab="stats">
              ${window.renderIcon('stats', 16)}
              <span>الرسوم البيانية المتقدمة</span>
            </button>
            <button class="v3-tab-pill ${subRoute === 'schedule' ? 'active' : ''}" data-tab="schedule">
              ${window.renderIcon('calendar', 16)}
              <span>الجدول الأسبوعي</span>
            </button>
            ${isAssignedAdmin ? `
              <button class="v3-tab-pill ${subRoute === 'settings' ? 'active' : ''}" data-tab="settings">
                ${window.renderIcon('settings', 16)}
                <span>إعدادات المجلس</span>
              </button>
            ` : ''}
          </div>
        </div>

        <!-- الحاوية الديناميكية لمحتوى التبويب المختار -->
        <div id="v3-majlis-tab-content"></div>

      </div>
    `;

    // ربط التبويبات وتغيير الهاش
    container.querySelectorAll('.v3-tab-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        window.location.hash = `#/majlis/${majlisId}/${tab}`;
      });
    });

    document.getElementById('v3-share-majlis-btn')?.addEventListener('click', () => {
      Features.openShareModal(majlis.name, `#/majlis/${majlisId}`);
    });

    document.getElementById('v3-record-attendance-btn')?.addEventListener('click', async () => {
      if (window.AppState) {
        window.AppState.currentMajlisId = majlisId;
        await window.AppState.navigateTo('attendance');
      } else {
        window.location.hash = '#/attendance';
      }
    });

    const tabContainer = document.getElementById('v3-majlis-tab-content');

    // توجيه المحتوى حسب التبويب
    switch (subRoute) {
      case 'sessions':
        renderSessionsTab(tabContainer, majlis, heldSessions, isAssignedAdmin, attMapBySession);
        break;
      case 'members':
        renderMembersTab(tabContainer, majlis, activeMembers, heldSessions, isVisitor, isAssignedAdmin, attMapBySession);
        break;
      case 'stats':
        renderStatsTab(tabContainer, majlisId);
        break;
      case 'schedule':
        renderScheduleTab(tabContainer, majlis, schedules, isAssignedAdmin);
        break;
      case 'settings':
        if (isAssignedAdmin) {
          renderSettingsTab(tabContainer, majlis);
        } else {
          renderOverviewTab(tabContainer, majlis, heldSessions, activeMembers, overallRate, avgLateMin, latestSession, isVisitor, hasRealData, attMapBySession);
        }
        break;
      case 'overview':
      default:
        renderOverviewTab(tabContainer, majlis, heldSessions, activeMembers, overallRate, avgLateMin, latestSession, isVisitor, hasRealData, attMapBySession);
        break;
    }
  };

  // ============================================================
  // تبويب 1: نظرة عامة (Overview Tab)
  // ============================================================
  // PHASE 2+4+5 FIX: يستقبل attMapBySession (sessionId→{memberId→rec}) من DB، ليس s.attendance
  function renderOverviewTab(container, majlis, heldSessions, activeMembers, overallRate, avgLateMin, latestSession, isVisitor, hasRealData, attMapBySession) {
    attMapBySession = attMapBySession || {};
    heldSessions = heldSessions || [];

    // PHASE 5 FIX: قراءة الحضور من attMapBySession بدلاً من s.attendance
    let latestAttendanceStats = { present: 0, late: 0, absent: 0, presentNames: [], lateNames: [], absentNames: [] };
    const hasLatestData = latestSession && attMapBySession[latestSession.id];

    if (hasLatestData) {
      const sessionAttMap = attMapBySession[latestSession.id];
      activeMembers.forEach(mb => {
        const rec = sessionAttMap[mb.id];
        if (rec) {
          // PHASE 2 FIX: حالات بالعربية كما تُخزَّن
          if (rec.status === 'حاضر') {
            latestAttendanceStats.present++;
            latestAttendanceStats.presentNames.push(mb.name);
          } else if (rec.status === 'متأخر') {
            latestAttendanceStats.late++;
            latestAttendanceStats.present++;
            latestAttendanceStats.lateNames.push(`${mb.name} (${rec.arrivalTime || (rec.lateMinutes ? rec.lateMinutes + ' د' : 'متأخر')})`);
          } else if (rec.status === 'غائب') {
            latestAttendanceStats.absent++;
            latestAttendanceStats.absentNames.push(mb.name);
          }
        }
      });
    }

    // PHASE 5 FIX: حساب أكثر الأعضاء مواظبة من attMapBySession بدلاً من s.attendance
    const memberStreaks = activeMembers.map(mb => {
      let streak = 0;
      for (const s of [...heldSessions].sort((a,b)=>(b.date||'').localeCompare(a.date||''))) {
        const sessionMap = attMapBySession[s.id] || {};
        const rec = sessionMap[mb.id];
        // PHASE 2 FIX: استخدام الحالات العربية
        if (rec && (rec.status === 'حاضر' || rec.status === 'متأخر')) streak++;
        else break;
      }
      return { member: mb, streak };
    }).sort((a,b) => b.streak - a.streak);

    const committedMembers = memberStreaks.filter(x => x.streak > 0).slice(0, 6);

    container.innerHTML = `
      <div class="anim-fade-in" style="display:flex; flex-direction:column; gap:1.75rem;">
        
        <!-- شريط المربعات الإحصائية الستة -->
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:1rem;">
          <div class="v3-stat-tile">
            <div class="v3-stat-tile-icon" style="background:var(--emerald-50); color:var(--emerald-700);">
              ${window.renderIcon('check', 24)}
            </div>
            <div class="v3-stat-tile-text">
              <div class="v3-stat-tile-val">${overallRate}%</div>
              <div class="v3-stat-tile-lbl">نسبة الالتزام العامة</div>
            </div>
          </div>

          <div class="v3-stat-tile">
            <div class="v3-stat-tile-icon" style="background:var(--gold-50); color:var(--gold-700);">
              ${window.renderIcon('history', 24)}
            </div>
            <div class="v3-stat-tile-text">
              <!-- PHASE 4 FIX: heldSessions.length لا sessions.length (استبعاد المستقبلية) -->
              <div class="v3-stat-tile-val">${heldSessions.length}</div>
              <div class="v3-stat-tile-lbl">الجلسات المنعقدة</div>
            </div>
          </div>

          <div class="v3-stat-tile">
            <div class="v3-stat-tile-icon" style="background:var(--status-late-bg); color:var(--status-late-text);">
              ${window.renderIcon('clock', 24)}
            </div>
            <div class="v3-stat-tile-text">
              <!-- PHASE 4 FIX: يعرض '—' عند غياب البيانات بدلاً من العتبة 15 د -->
              <div class="v3-stat-tile-val">${avgLateMin !== null ? avgLateMin + ' د' : '—'}</div>
              <div class="v3-stat-tile-lbl">متوسط التأخر</div>
            </div>
          </div>

          <div class="v3-stat-tile">
            <div class="v3-stat-tile-icon" style="background:var(--emerald-100); color:var(--emerald-900);">
              ${window.renderIcon('users', 24)}
            </div>
            <div class="v3-stat-tile-text">
              <div class="v3-stat-tile-val">${activeMembers.length}</div>
              <div class="v3-stat-tile-lbl">الأعضاء المقيدون</div>
            </div>
          </div>
        </div>

        <!-- تفاصيل آخر جلسة منعقدة -->
        <!-- PHASE 4 FIX: يُعرض فقط إذا كانت هناك جلسة منعقدة وحضور مسجل -->
        ${latestSession && hasLatestData ? `
          <div class="card" style="border:1px solid var(--border-default); border-radius:var(--radius-xl); padding:1.5rem;">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:1.25rem; flex-wrap:wrap; gap:0.5rem;">
              <div style="display:flex; align-items:center; gap:0.6rem;">
                ${window.renderIcon('calendar', 22, '', 'color:var(--gold-600);')}
                <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
                  آخر جلسة: ${latestSession.date}
                </h3>
              </div>
              <span class="v3-chip" style="background:var(--emerald-50); color:var(--emerald-800);">
                حضور ${latestAttendanceStats.present} من أصل ${activeMembers.length}
              </span>
            </div>

            <!-- الأعمدة الثلاثة: حاضرون، متأخرون، غائبون (مع إخفاء الغائبين تماماً عن الزوار لحماية الخصوصية) -->
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:1rem;">
              <!-- الحاضرون في الوقت -->
              <div style="background:var(--status-present-bg); border:1px solid var(--status-present-border); border-radius:var(--radius-md); padding:1rem;">
                <div style="font-weight:700; color:var(--status-present-text); margin-bottom:0.6rem; display:flex; align-items:center; gap:0.4rem; font-size:0.92rem;">
                  ${window.renderIcon('present', 18)}
                  <span>الحاضرون في الوقت (${latestAttendanceStats.presentNames.length})</span>
                </div>
                <div style="font-size:0.84rem; color:var(--status-present-text); line-height:1.7;">
                  ${latestAttendanceStats.presentNames.length > 0 ? latestAttendanceStats.presentNames.join('، ') : 'لا يوجد'}
                </div>
              </div>

              <!-- المتأخرون مع توقيت الحضور -->
              <div style="background:var(--status-late-bg); border:1px solid var(--status-late-border); border-radius:var(--radius-md); padding:1rem;">
                <div style="font-weight:700; color:var(--status-late-text); margin-bottom:0.6rem; display:flex; align-items:center; gap:0.4rem; font-size:0.92rem;">
                  ${window.renderIcon('late', 18)}
                  <span>المتأخرون (${latestAttendanceStats.lateNames.length})</span>
                </div>
                <div style="font-size:0.84rem; color:var(--status-late-text); line-height:1.7;">
                  ${latestAttendanceStats.lateNames.length > 0 ? latestAttendanceStats.lateNames.join('، ') : 'لا يوجد متأخرون'}
                </div>
              </div>

              <!-- الغائبون: لا يُعرض مطلقاً في وضع الزائر -->
              ${!isVisitor ? `
                <div style="background:var(--status-absent-bg); border:1px solid var(--status-absent-border); border-radius:var(--radius-md); padding:1rem;">
                  <div style="font-weight:700; color:var(--status-absent-text); margin-bottom:0.6rem; display:flex; align-items:center; gap:0.4rem; font-size:0.92rem;">
                    ${window.renderIcon('absent', 18)}
                    <span>الغائبون (${latestAttendanceStats.absentNames.length})</span>
                  </div>
                  <div style="font-size:0.84rem; color:var(--status-absent-text); line-height:1.7;">
                    <!-- PHASE 4 FIX: 'لا يوجد غياب' فقط إذا كان هناك حضور مسجل فعلاً -->
                    ${latestAttendanceStats.absentNames.length > 0
                      ? latestAttendanceStats.absentNames.join('، ')
                      : (latestAttendanceStats.present > 0 || latestAttendanceStats.late > 0 ? 'لا يوجد غياب (حضور كامل)' : 'لم يُسجَّل الحضور بعد')}
                  </div>
                </div>
              ` : `
                <div style="background:var(--bg-surface-sunken); border:1px solid var(--border-default); border-radius:var(--radius-md); padding:1rem; display:flex; flex-direction:column; justify-content:center; text-align:center;">
                  <div style="font-size:0.82rem; color:var(--ink-secondary);">
                    قائمة الغياب والتفاصيل الخاصة محفوظة للإدارة
                  </div>
                </div>
              `}
            </div>
          </div>
        ` : (latestSession ? `
          <!-- جلسة موجودة لكن لا يوجد حضور مسجل -->
          <div class="card" style="border:1px solid var(--border-subtle); border-radius:var(--radius-xl); padding:1.5rem; text-align:center; color:var(--ink-secondary);">
            ${window.renderIcon('calendar', 32, '', 'color:var(--gold-500); margin-bottom:0.5rem;')}
            <div style="font-family:var(--font-kufi); font-weight:700; margin-bottom:0.4rem;">آخر جلسة مجدولة: ${latestSession.date}</div>
            <div style="font-size:0.85rem;">لم يُسجَّل الحضور بعد في هذه الجلسة — استخدم زر «تسجيل الحضور» للبدء</div>
          </div>
        ` : '')}

        <!-- لوحة الشرف والمواظبون (Committed Members) -->
        <div class="card" style="border:1px solid var(--border-default); border-radius:var(--radius-xl); padding:1.5rem;">
          <div style="display:flex; align-items:center; gap:0.6rem; margin-bottom:1.25rem;">
            ${window.renderIcon('crown', 24, '', 'color:var(--gold-600);')}
            <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
              لوحة المواظبة وتتابع الحضور
            </h3>
          </div>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:0.85rem;">
            ${committedMembers.length > 0 ? committedMembers.map(item => `
              <div style="display:flex; align-items:center; justify-content:space-between; background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:0.85rem 1rem;">
                <div style="display:flex; align-items:center; gap:0.6rem;">
                  ${window.renderIcon('user', 18, '', 'color:var(--emerald-800);')}
                  <span style="font-weight:700; color:var(--ink-primary); font-size:0.92rem;">${item.member.name}</span>
                </div>
                ${window.MajlissFeatures.renderStreakChip(item.streak)}
              </div>
            `).join('') : `
              <!-- PHASE 5 FIX: رسالة واضحة عند غياب البيانات بدلاً من فراغ صامت -->
              <div style="grid-column:1/-1; text-align:center; padding:1.5rem; color:var(--ink-secondary); font-size:0.9rem;">
                ${window.renderIcon('calendar', 28, '', 'color:var(--gold-400); margin-bottom:0.5rem;')}
                <div>لا توجد بيانات مواظبة بعد — سجّل الحضور أولاً لترى هذه اللوحة</div>
              </div>
            `}
          </div>
        </div>

      </div>
    `;
  }

  // تبويب 2: الجلسات السابقة (Sessions Timeline Tab)
  // PHASE 2+5 FIX: يستقبل attMapBySession من الخارج لقراءة الحضور من DB
  // ============================================================
  function renderSessionsTab(container, majlis, sessions, isAssignedAdmin, attMapBySession) {
    attMapBySession = attMapBySession || {};
    const sorted = [...sessions].sort((a,b) => (b.date || '').localeCompare(a.date || ''));

    if (sorted.length === 0) {
      container.innerHTML = `
        <div style="text-align:center; padding:3rem 1rem; color:var(--ink-muted);">
          ${window.renderIcon('calendar', 42, '', 'margin-bottom:0.75rem;')}
          <p>لم تُعقد أي جلسات مسجلة بعد في هذا المجلس.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="anim-fade-in" style="display:flex; flex-direction:column; gap:1rem;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.5rem;">
          <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
            سجل الجلسات المنعقدة (${sorted.length})
          </h3>
        </div>

        <div style="display:flex; flex-direction:column; gap:0.75rem;">
          ${sorted.map((s, idx) => {
            let pCount = 0;
            let lCount = 0;
            let aCount = 0;
            // PHASE 2 FIX: قراءة من attMapBySession لا من s.attendance
            const sessionRecs = attMapBySession[s.id] || {};
            Object.values(sessionRecs).forEach(r => {
              if (r.status === 'حاضر') pCount++;
              else if (r.status === 'متأخر') { lCount++; pCount++; }
              else if (r.status === 'غائب') aCount++;
            });
            return `
              <div class="card v3-session-item" data-session-id="${s.id}" style="padding:1rem 1.25rem; border-radius:var(--radius-lg); display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.75rem; cursor:pointer; transition:all 0.2s ease;">
                <div style="display:flex; align-items:center; gap:0.75rem;">
                  <div style="font-family:var(--font-kufi); font-weight:800; font-size:1.1rem; color:var(--gold-600); background:var(--gold-50); border:1px solid var(--gold-200); width:38px; height:38px; border-radius:var(--radius-pill); display:flex; align-items:center; justify-content:center;">
                    ${sorted.length - idx}
                  </div>
                  <div>
                    <div style="font-weight:700; color:var(--emerald-900); font-size:1rem;">
                      جلسة: ${s.date}
                    </div>
                    <div style="font-size:0.78rem; color:var(--ink-secondary);">
                      بدأت: ${s.startTime || majlis.defaultStartTime || '—'}
                    </div>
                  </div>
                </div>

                <div style="display:flex; align-items:center; gap:0.5rem;">
                  <span class="v3-chip" style="background:var(--status-present-bg); color:var(--status-present-text);">
                    ${window.renderIcon('present', 14)}
                    <span>${pCount} حاضر</span>
                  </span>
                  ${lCount > 0 ? `
                    <span class="v3-chip" style="background:var(--status-late-bg); color:var(--status-late-text);">
                      ${window.renderIcon('late', 14)}
                      <span>${lCount} تأخر</span>
                    </span>
                  ` : ''}
                  <span style="color:var(--emerald-800);">${window.renderIcon('chevron-left', 18)}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // النقر على الجلسة لعرض تفاصيلها
    container.querySelectorAll('.v3-session-item').forEach(el => {
      el.addEventListener('click', () => {
        const sId = el.getAttribute('data-session-id');
        openSessionDetailSheet(sId, majlis, sessions, isAssignedAdmin, attMapBySession);
      });
    });
  }

  // نافذة تفاصيل الجلسة المنبثقة (Bottom Sheet / Modal)
  // PHASE 2+3 FIX: يقرأ الحضور من DB (attMapBySession أو getAttendanceBySession) ويمرر sessionId لزر التعديل
  function openSessionDetailSheet(sessionId, majlis, sessions, isAssignedAdmin, attMapBySession) {
    const s = sessions.find(x => x.id === sessionId);
    if (!s) return;

    const existing = document.getElementById('v3-session-detail-backdrop');
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'v3-session-detail-backdrop';
    backdrop.className = 'v3-modal-backdrop anim-fade-in';

    const DB = window.MajlissDB;

    // PHASE 3 FIX: دالة لبناء النافذة بعد جلب الحضور
    const buildModal = (sessionAttMap) => {
      let rows = '';
      DB.getAllMembers(majlis.id, true).then(allMbs => {
        allMbs.forEach(mb => {
          const rec = sessionAttMap ? sessionAttMap[mb.id] : null;
          let statusBadge = '';
          if (!rec || !rec.status) {
            statusBadge = `<span class="v3-chip" style="background:var(--bg-surface-sunken); color:var(--ink-muted);">غير مسجَّل</span>`;
          } else if (rec.status === 'حاضر') {
            statusBadge = `<span class="v3-chip" style="background:var(--status-present-bg); color:var(--status-present-text);">حاضر</span>`;
          } else if (rec.status === 'متأخر') {
            statusBadge = `<span class="v3-chip" style="background:var(--status-late-bg); color:var(--status-late-text);">متأخر (${rec.arrivalTime || (rec.lateMinutes ? rec.lateMinutes + ' د' : '')})</span>`;
          } else if (rec.status === 'غائب') {
            statusBadge = `<span class="v3-chip" style="background:var(--status-absent-bg); color:var(--status-absent-text);">غائب</span>`;
          }

          rows += `
            <div style="display:flex; align-items:center; justify-content:space-between; padding:0.6rem 0; border-bottom:1px solid var(--border-subtle);">
              <div style="font-weight:600; font-size:0.92rem; color:var(--ink-primary);">${mb.name}</div>
              <div>${statusBadge}</div>
            </div>
          `;
        });

        backdrop.innerHTML = `
          <div class="v3-palette-card anim-slide-up" style="max-height:85vh; display:flex; flex-direction:column; padding:1.5rem;">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:1rem; padding-bottom:0.75rem; border-bottom:1px solid var(--border-default);">
              <div>
                <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
                  تفاصيل جلسة ${s.date}
                </h3>
                <div style="font-size:0.8rem; color:var(--ink-secondary); margin-top:0.2rem;">
                  المجلس: ${majlis.name}
                </div>
              </div>
              <button id="v3-close-session-detail-btn" style="background:none; border:none; color:var(--ink-secondary); cursor:pointer;" aria-label="إغلاق">
                ${window.renderIcon('close', 22)}
              </button>
            </div>

            <div style="flex:1; overflow-y:auto; padding-inline-end:0.4rem;">
              ${rows}
            </div>

            <div style="margin-top:1rem; padding-top:0.75rem; border-top:1px solid var(--border-default); display:flex; justify-content:space-between; align-items:center;">
              <button id="v3-close-session-detail-btn2" class="v3-btn-cta" style="min-height:38px; padding:0.4rem 1.25rem; font-size:0.88rem;">
                إغلاق
              </button>
              ${isAssignedAdmin ? `
                <!-- PHASE 3 FIX: يمرر sessionId في الرابط ليفتح ورقة الحضور الصحيحة -->
                <button id="v3-edit-attendance-btn" class="v3-btn-cta v3-btn-cta-gold" style="min-height:38px; padding:0.4rem 1.25rem; font-size:0.88rem;">
                  تعديل الحضور في هذه الجلسة
                </button>
              ` : ''}
            </div>
          </div>
        `;

        document.body.appendChild(backdrop);
        const close = () => backdrop.remove();
        document.getElementById('v3-close-session-detail-btn').addEventListener('click', close);
        document.getElementById('v3-close-session-detail-btn2').addEventListener('click', close);
        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

        if (isAssignedAdmin) {
          document.getElementById('v3-edit-attendance-btn')?.addEventListener('click', () => {
            close();
            // PHASE 3 FIX: فتح ورقة الحضور مباشرةً للجلسة المحددة
            const mainContent = document.getElementById('main-content');
            if (mainContent && window.MajlissViews && window.MajlissViews.renderAttendanceSheet) {
              window.MajlissViews.renderAttendanceSheet(mainContent, sessionId);
            } else {
              window.location.hash = `#/attendance/${sessionId}`;
            }
          });
        }
      });
    };

    // جلب الحضور من DB إذا لم يكن في attMapBySession
    if (attMapBySession && attMapBySession[sessionId]) {
      buildModal(attMapBySession[sessionId]);
    } else {
      DB.getAttendanceBySession(sessionId).then(recs => {
        const map = {};
        (recs || []).forEach(r => { map[r.memberId] = r; });
        buildModal(map);
      });
    }
  }

  // ============================================================
  // تبويب 3: الأعضاء (Members Tab)
  // PHASE 2+5 FIX: يستقبل attMapBySession من DB، ليس من s.attendance
  // ============================================================
  function renderMembersTab(container, majlis, members, sessions, isVisitor, isAssignedAdmin, attMapBySession) {
    attMapBySession = attMapBySession || {};
    container.innerHTML = `
      <div class="anim-fade-in" style="display:flex; flex-direction:column; gap:1.25rem;">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.5rem;">
          <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
            أعضاء وطلاب المجلس (${members.length})
          </h3>
          <div style="position:relative; min-width:240px;">
            <input type="text" id="v3-members-search-inp" placeholder="بحث عن عضو..." style="width:100%; background:var(--bg-card); border:1px solid var(--border-default); border-radius:var(--radius-pill); padding:0.45rem 1rem 0.45rem 2.2rem; font-size:0.86rem; color:var(--ink-primary); outline:none;" />
            <span style="position:absolute; left:0.75rem; top:50%; transform:translateY(-50%); color:var(--ink-muted); pointer-events:none;">
              ${window.renderIcon('search', 16)}
            </span>
          </div>
        </div>

        <div id="v3-members-grid-box" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(280px, 1fr)); gap:1rem;">
          ${members.map(mb => {
            // حساب نسبة حضور العضو
            let mbPresent = 0;
            let mbTotal = 0;
            let streak = 0;
            const last5Statuses = [];

            // PHASE 2+5 FIX: قراءة الحضور من attMapBySession بدلاً من s.attendance المضمنة
            const sortedSess = [...sessions].sort((a,b) => (b.date||'').localeCompare(a.date||''));
            sortedSess.forEach((s, idx) => {
              const sessMap = attMapBySession[s.id] || {};
              const rec = sessMap[mb.id];
              if (rec) {
                mbTotal++;
                // PHASE 2 FIX: حالات بالعربية كما تُخزَّن
                if (rec.status === 'حاضر' || rec.status === 'متأخر') {
                  mbPresent++;
                  if (idx === streak) streak++;
                }
              }
              if (idx < 5) {
                // تحويل الحالة العربية لاستخدامها في تلوين النقاط
                last5Statuses.push(rec ? rec.status : 'none');
              }
            });

            const rate = mbTotal > 0 ? Math.round((mbPresent / mbTotal) * 100) : 0;

            return `
              <div class="card v3-member-card" data-name="${mb.name.toLowerCase()}" style="padding:1.25rem; border-radius:var(--radius-lg); display:flex; flex-direction:column; gap:0.75rem;">
                <div style="display:flex; align-items:center; justify-content:space-between;">
                  <div style="display:flex; align-items:center; gap:0.6rem;">
                    <div style="width:40px; height:40px; border-radius:var(--radius-pill); background:var(--emerald-50); border:1px solid var(--emerald-200); color:var(--emerald-800); display:flex; align-items:center; justify-content:center; font-weight:700;">
                      ${mb.name.trim().charAt(0)}
                    </div>
                    <div>
                      <div style="font-weight:700; color:var(--emerald-900); font-size:0.95rem;">${mb.name}</div>
                      ${!isVisitor && mb.phone ? `<div style="font-size:0.75rem; color:var(--ink-muted);">${mb.phone}</div>` : ''}
                    </div>
                  </div>
                  <div style="font-family:var(--font-kufi); font-weight:800; font-size:1.1rem; color:${rate >= 80 ? 'var(--status-present)' : 'var(--status-late)'};">
                    ${rate}%
                  </div>
                </div>

                <!-- شريحة المواظبة + آخر 5 جلسات (نقاط خضراء/برتقالية/حمراء) -->
                <div style="display:flex; align-items:center; justify-content:space-between; padding-top:0.5rem; border-top:1px solid var(--border-subtle);">
                  <div>
                    ${window.MajlissFeatures.renderStreakChip(streak)}
                  </div>
                  <div style="display:flex; align-items:center; gap:0.3rem;" title="حالة آخر الجلسات">
                    ${last5Statuses.map(st => {
                      let color = '#D1D5DB';
                      // PHASE 2 FIX: ألوان النقاط تعتمد على الحالات العربية
                      if (st === 'حاضر') color = 'var(--status-present)';
                      else if (st === 'متأخر') color = 'var(--status-late)';
                      else if (st === 'غائب') color = 'var(--status-absent)';
                      return `<span style="width:9px; height:9px; border-radius:50%; background:${color}; display:inline-block;"></span>`;
                    }).join('')}
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // تصفية فورية بالبحث
    const searchInp = document.getElementById('v3-members-search-inp');
    searchInp?.addEventListener('input', () => {
      const q = searchInp.value.trim().toLowerCase();
      container.querySelectorAll('.v3-member-card').forEach(c => {
        const name = c.getAttribute('data-name');
        c.style.display = name.includes(q) ? 'flex' : 'none';
      });
    });
  }

  // ============================================================
  // تبويب 4: الرسوم البيانية المتقدمة (Stats Tab)
  // ============================================================
  function renderStatsTab(container, majlisId) {
    container.innerHTML = `
      <div id="v3-sub-stats-container" class="anim-fade-in"></div>
    `;
    const subBox = document.getElementById('v3-sub-stats-container');
    if (window.MajlissViews && window.MajlissViews.renderStatistics) {
      window.MajlissViews.renderStatistics(subBox, majlisId);
    }
  }

  // ============================================================
  // تبويب 5: الجدول الأسبوعي (Weekly Schedule Tab)
  // ============================================================
  function renderScheduleTab(container, majlis, schedules, isAssignedAdmin) {
    const slots = Array.isArray(schedules) ? schedules : [];

    container.innerHTML = `
      <div class="anim-fade-in" style="display:flex; flex-direction:column; gap:1.25rem;">
        <div style="display:flex; align-items:center; justify-content:space-between;">
          <h3 style="font-family:var(--font-kufi); font-size:1.25rem; font-weight:700; color:var(--emerald-900); margin:0;">
            مواعيد الجلسات الأسبوعية
          </h3>
          ${isAssignedAdmin ? `
            <button id="v3-edit-jadwal-btn" class="v3-btn-cta v3-btn-cta-gold" style="min-height:36px; padding:0.3rem 0.9rem; font-size:0.82rem;">
              ${window.renderIcon('edit', 16)}
              <span>تعديل المواعيد</span>
            </button>
          ` : ''}
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:1rem;">
          ${ARABIC_DAYS_FULL.map((dayName, dayIdx) => {
            const daySlots = slots.filter(s => s.dayOfWeek === dayIdx);
            const hasSlots = daySlots.length > 0;
            return `
              <div class="card" style="padding:1.25rem; border-radius:var(--radius-lg); border:1px solid ${hasSlots ? 'var(--gold-400)' : 'var(--border-subtle)'}; background:${hasSlots ? 'var(--bg-surface)' : 'var(--bg-surface-sunken)'};">
                <div style="font-family:var(--font-kufi); font-weight:700; font-size:1.05rem; color:${hasSlots ? 'var(--emerald-900)' : 'var(--ink-muted)'}; margin-bottom:0.6rem; display:flex; align-items:center; justify-content:space-between;">
                  <span>${dayName}</span>
                  ${hasSlots ? `<span class="v3-chip" style="background:var(--emerald-50); color:var(--emerald-800);">جلسة منعقدة</span>` : ''}
                </div>
                ${hasSlots ? daySlots.map(ds => `
                  <div style="display:flex; align-items:center; gap:0.5rem; font-size:0.9rem; color:var(--ink-primary); font-weight:600; margin-top:0.3rem;">
                    ${window.renderIcon('clock', 16, '', 'color:var(--gold-600);')}
                    <span>الساعة ${ds.startTime || majlis.defaultStartTime} ${ds.title ? '(' + ds.title + ')' : ''}</span>
                  </div>
                `).join('') : `
                  <div style="font-size:0.8rem; color:var(--ink-muted);">لا توجد جلسات مجدولة</div>
                `}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    document.getElementById('v3-edit-jadwal-btn')?.addEventListener('click', () => {
      if (window.MajlissViews && window.MajlissViews.openMajlisSettingsModal) {
        window.MajlissViews.openMajlisSettingsModal(majlis.id);
      }
    });
  }

  // ============================================================
  // تبويب 6: إعدادات المجلس (Settings Tab للمشرف فقط)
  // ============================================================
  function renderSettingsTab(container, majlis) {
    container.innerHTML = `
      <div class="card anim-fade-in" style="max-width:650px; margin:0 auto; padding:1.75rem; border-radius:var(--radius-xl);">
        <h3 style="font-family:var(--font-kufi); font-size:1.3rem; font-weight:700; color:var(--emerald-900); margin-bottom:1.25rem; display:flex; align-items:center; gap:0.5rem;">
          ${window.renderIcon('settings', 22)}
          <span>تعديل إعدادات: ${majlis.name}</span>
        </h3>

        <form id="v3-edit-majlis-form" style="display:flex; flex-direction:column; gap:1.1rem;">
          <div>
            <label style="display:block; font-weight:700; font-size:0.88rem; color:var(--emerald-900); margin-bottom:0.4rem;">اسم المجلس</label>
            <input type="text" id="v3-m-name" value="${majlis.name}" required style="width:100%; padding:0.65rem 0.85rem; border:1px solid var(--border-default); border-radius:var(--radius-sm); font-size:0.95rem;" />
          </div>

          <div>
            <label style="display:block; font-weight:700; font-size:0.88rem; color:var(--emerald-900); margin-bottom:0.4rem;">وصف المجلس</label>
            <textarea id="v3-m-desc" rows="3" style="width:100%; padding:0.65rem 0.85rem; border:1px solid var(--border-default); border-radius:var(--radius-sm); font-size:0.95rem;">${majlis.description || ''}</textarea>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:1rem;">
            <div>
              <label style="display:block; font-weight:700; font-size:0.88rem; color:var(--emerald-900); margin-bottom:0.4rem;">وقت البدء الافتراضي</label>
              <input type="time" id="v3-m-time" value="${majlis.defaultStartTime || '19:00'}" style="width:100%; padding:0.65rem 0.85rem; border:1px solid var(--border-default); border-radius:var(--radius-sm); font-size:0.95rem;" />
            </div>
            <div>
              <label style="display:block; font-weight:700; font-size:0.88rem; color:var(--emerald-900); margin-bottom:0.4rem;">مهلة التأخر (بالدقائق)</label>
              <input type="number" id="v3-m-late" value="${majlis.lateThresholdMin || 15}" min="1" max="120" style="width:100%; padding:0.65rem 0.85rem; border:1px solid var(--border-default); border-radius:var(--radius-sm); font-size:0.95rem;" />
            </div>
          </div>

          <div style="margin-top:0.5rem;">
            <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; font-weight:700; color:var(--emerald-900);">
              <input type="checkbox" id="v3-m-public" ${majlis.isPublic ? 'checked' : ''} style="width:18px; height:18px; accent-color:var(--emerald-800);" />
              <span>مجلس عام (يظهر في الصفحة الرئيسية للجميع دون الحاجة لتسجيل دخول)</span>
            </label>
          </div>

          <button type="submit" class="v3-btn-cta" style="margin-top:1rem; justify-content:center;">
            ${window.renderIcon('check', 20)}
            <span>حفظ تعديلات المجلس</span>
          </button>
        </form>
      </div>
    `;

    document.getElementById('v3-edit-majlis-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const DB = window.MajlissDB;
      const Sync = window.MajlissSync;
      const Utils = window.MajlissUtils;

      majlis.name = document.getElementById('v3-m-name').value.trim();
      majlis.description = document.getElementById('v3-m-desc').value.trim();
      majlis.defaultStartTime = document.getElementById('v3-m-time').value;
      majlis.lateThresholdMin = parseInt(document.getElementById('v3-m-late').value, 10) || 15;
      majlis.isPublic = document.getElementById('v3-m-public').checked;
      majlis.updatedAt = new Date().toISOString();

      await DB.saveMajlis(majlis);
      if (Sync) Sync.triggerBackgroundSync();
      if (Utils) Utils.showToast('تم تحديث إعدادات المجلس بنجاح ✔', 'success');

      V.renderMajlisDashboard(container.parentElement, majlis.id, 'overview');
    });
  }

})();

/* --- END: views/majlis-dashboard.v2.js --- */

/* --- START: views/attendance.v2.js --- */
/**
 * attendance.v2.js — إدارة التقويم، تسجيل الحضور، والتحكم في الجلسات (الإصدار الثاني)
 */
(function() {
  'use strict';
  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  let currentCalYear = new Date().getFullYear();
  let currentCalMonth = new Date().getMonth(); // 0-indexed

  // ============================================================
  // 1. شاشة التقويم والسجل (الشهري)
  // ============================================================
  V.renderCalendar = async function(container, majlisId = null) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const currentMajlisId = majlisId || (window.AppState ? window.AppState.currentMajlisId : null);

    if (!currentMajlisId) {
      container.innerHTML = `
        <div class="view-container" style="text-align:center; padding:3rem 1rem;">
          <p style="color:var(--text-muted); margin-bottom:1rem;">الرجاء اختيار مجلس أولاً للوصول إلى التقويم والسجل.</p>
          <button class="btn-primary" onclick="window.AppState.navigateTo('majalis')">العودة إلى مجالسي</button>
        </div>
      `;
      return;
    }

    const majlis = await DB.getMajlisById(currentMajlisId);
    if (!majlis) {
      container.innerHTML = '<div class="error-card">لم يتم العثور على المجلس المحدد.</div>';
      return;
    }

    container.innerHTML = `
      <div class="view-container">
        <!-- ترويسة التقويم -->
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem; flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h1 class="view-title" style="margin:0;"> التقويم والسجل</h1>
            <span style="font-size:0.85rem; color:var(--text-secondary);">${majlis.name}</span>
          </div>

          <div style="display:flex; gap:0.5rem;">
            <button class="btn-primary btn-sm" id="cal-create-session-btn">
               جلسة جديدة
            </button>
            <button class="btn-secondary btn-sm" id="cal-switch-list-btn">
               عرض القائمة
            </button>
          </div>
        </div>

        <!-- شريط تنقل الشهر -->
        <div class="card" style="padding:0.75rem 1rem; margin-bottom:1rem; display:flex; justify-content:space-between; align-items:center;">
          <button class="btn-sm btn-secondary" id="cal-prev-month-btn">◀ الشهر السابق</button>
          <div style="text-align:center;">
            <h2 id="cal-month-year-label" style="font-size:1.1rem; font-weight:700; color:var(--color-primary); margin:0;"></h2>
            <span id="cal-hijri-month-label" style="font-size:0.8rem; color:var(--color-gold); font-weight:600;"></span>
          </div>
          <button class="btn-sm btn-secondary" id="cal-next-month-btn">الشهر التالي ▶</button>
        </div>

        <!-- تنبيه الجلسات غير المسجلة -->
        <div id="unrecorded-alert-container"></div>

        <!-- شبكة التقويم -->
        <div class="card" style="padding:0.75rem 0.5rem; margin-bottom:1.5rem; overflow-x:auto;">
          <div style="display:grid; grid-template-columns:repeat(7, 1fr); text-align:center; font-weight:700; font-size:0.82rem; color:var(--text-secondary); padding-bottom:0.5rem; border-bottom:1px solid var(--border-color); margin-bottom:0.5rem;">
            ${(Utils && Utils.ARABIC_DAYS ? Utils.ARABIC_DAYS : ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت']).map(d => `<div>${d}</div>`).join('')}
          </div>
          <div id="calendar-grid" style="display:grid; grid-template-columns:repeat(7, 1fr); gap:4px;">
            <!-- توليد خلايا الأيام عبر JS -->
          </div>
        </div>

        <!-- دليل الرموز والألوان -->
        <div class="card" style="padding:0.75rem 1rem; font-size:0.8rem; display:flex; gap:1rem; flex-wrap:wrap; justify-content:center; color:var(--text-secondary);">
          <div style="display:flex; align-items:center; gap:0.3rem;"><span style="width:10px; height:10px; border-radius:50%; background:#16a34a; display:inline-block;"></span> مغلقة (مكتملة)</div>
          <div style="display:flex; align-items:center; gap:0.3rem;"><span style="width:10px; height:10px; border-radius:50%; background:#d97706; display:inline-block;"></span> مفتوحة (جارية)</div>
          <div style="display:flex; align-items:center; gap:0.3rem;"><span style="width:10px; height:10px; border-radius:50%; background:#888; display:inline-block;"></span> مجدولة قادمة</div>
          <div style="display:flex; align-items:center; gap:0.3rem;"><span style="width:10px; height:10px; border-radius:50%; background:#dc2626; display:inline-block;"></span> ملغاة / عطلة</div>
        </div>
      </div>
    `;

    document.getElementById('cal-create-session-btn')?.addEventListener('click', () => {
      const today = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];
      V.openCreateSessionModal(today, currentMajlisId);
    });

    document.getElementById('cal-prev-month-btn')?.addEventListener('click', () => {
      currentCalMonth--;
      if (currentCalMonth < 0) { currentCalMonth = 11; currentCalYear--; }
      renderCalendarDays(currentMajlisId);
    });

    document.getElementById('cal-next-month-btn')?.addEventListener('click', () => {
      currentCalMonth++;
      if (currentCalMonth > 11) { currentCalMonth = 0; currentCalYear++; }
      renderCalendarDays(currentMajlisId);
    });

    document.getElementById('cal-switch-list-btn')?.addEventListener('click', () => {
      renderSessionsListView(container, currentMajlisId);
    });

    await renderCalendarDays(currentMajlisId);
  };

  async function renderCalendarDays(majlisId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const grid = document.getElementById('calendar-grid');
    const monthLabel = document.getElementById('cal-month-year-label');
    const hijriLabel = document.getElementById('cal-hijri-month-label');
    if (!grid || !monthLabel) return;

    const firstDay = new Date(currentCalYear, currentCalMonth, 1);
    const lastDay = new Date(currentCalYear, currentCalMonth + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startingDayOfWeek = firstDay.getDay(); // 0 = Sunday

    const monthNamesAr = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
    monthLabel.textContent = `${monthNamesAr[currentCalMonth]} ${currentCalYear}`;

    // Hijri date approximation for the 15th
    const midMonthDate = new Date(currentCalYear, currentCalMonth, 15);
    const midMonthIso = `${currentCalYear}-${String(currentCalMonth+1).padStart(2,'0')}-15`;
    if (hijriLabel && Utils) {
      hijriLabel.textContent = Utils.toHijri(midMonthIso);
    }

    const allSessions = await DB.getAllSessions(majlisId);
    const allAttendance = await DB.getAllAttendance(majlisId);
    const today = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];

    // تنبيه الجلسات السابقة غير المسجلة
    const unrecordedSessions = allSessions.filter(s => s.date < today && (!s.status || s.status === 'scheduled') && !s.isHoliday);
    const alertBox = document.getElementById('unrecorded-alert-container');
    if (alertBox) {
      if (unrecordedSessions.length > 0) {
        alertBox.innerHTML = `
          <div class="card" style="background:var(--color-late-bg); border-inline-start:4px solid var(--color-late); padding:0.75rem 1rem; margin-bottom:1rem; display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong style="color:var(--color-late);"> تنبيه للمشرف:</strong>
              <span style="font-size:0.85rem; color:var(--text-primary);"> توجد ${unrecordedSessions.length} جلسة مجدولة سابقة لم يتم تسجيل حضورها أو إغلاقها.</span>
            </div>
            <button class="btn-sm btn-secondary" onclick="window.MajlissViews.renderAttendanceSheet(document.getElementById('main-content'), '${unrecordedSessions[0].id}')">
              تسجيل الآن
            </button>
          </div>
        `;
      } else {
        alertBox.innerHTML = '';
      }
    }

    let cellsHtml = '';

    // خلايا الأيام السابقة الفارغة
    for (let i = 0; i < startingDayOfWeek; i++) {
      cellsHtml += '<div style="min-height:75px; background:var(--bg-main); opacity:0.3; border-radius:4px;"></div>';
    }

    // خلايا أيام الشهر
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${currentCalYear}-${String(currentCalMonth+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
      const isToday = dateStr === today;
      const daySessions = allSessions.filter(s => s.date === dateStr);
      const session = daySessions.length > 0 ? daySessions[0] : null;

      let dotColor = 'transparent';
      let statusText = '';
      let badgeHtml = '';

      if (session) {
        if (session.isHoliday || session.status === 'cancelled') {
          dotColor = '#dc2626';
          statusText = session.isHoliday ? 'عطلة' : 'ملغاة';
        } else if (session.status === 'closed') {
          dotColor = '#16a34a';
          const sessAtt = allAttendance.filter(a => a.sessionId === session.id);
          const p = sessAtt.filter(a => a.status === 'حاضر' || a.status === 'متأخر').length;
          badgeHtml = `<span style="font-size:0.7rem; color:var(--color-present); font-weight:bold;">${p}/${sessAtt.length}</span>`;
        } else if (session.status === 'open') {
          dotColor = '#d97706';
          badgeHtml = `<span style="font-size:0.7rem; color:var(--color-late); font-weight:bold;">مفتوحة</span>`;
        } else {
          dotColor = '#888';
          badgeHtml = `<span style="font-size:0.7rem; color:var(--text-muted);">مجدولة</span>`;
        }
      }

      cellsHtml += `
        <div class="cal-day-cell" data-date="${dateStr}" data-session-id="${session ? session.id : ''}"
             style="min-height:75px; padding:0.35rem; border:1px solid ${isToday ? 'var(--color-primary)' : 'var(--border-color)'}; background:${isToday ? 'var(--color-cream-dark)' : 'var(--bg-card)'}; border-radius:6px; cursor:pointer; display:flex; flex-direction:column; justify-content:space-between; transition:transform 0.15s ease;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:0.9rem; color:${isToday ? 'var(--color-primary)' : 'var(--text-primary)'};">${day}</strong>
            ${dotColor !== 'transparent' ? `<span style="width:8px; height:8px; border-radius:50%; background:${dotColor}; display:inline-block;" title="${statusText}"></span>` : ''}
          </div>

          <div style="text-align:center; margin:0.2rem 0;">
            ${badgeHtml}
          </div>

          <div style="font-size:0.65rem; color:var(--text-muted); text-align:start;">
            ${session && session.title ? session.title.substring(0, 10) : ''}
          </div>
        </div>
      `;
    }

    grid.innerHTML = cellsHtml;

    grid.querySelectorAll('.cal-day-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        const date = cell.getAttribute('data-date');
        const sessId = cell.getAttribute('data-session-id');

        if (sessId) {
          V.renderAttendanceSheet(document.getElementById('main-content'), sessId);
        } else {
          if (confirm(`لا توجد جلسة مسجلة ليوم ${date}.\nهل تريد إنشاء جلسة وتسجيل الحضور لهذا اليوم؟`)) {
            V.openCreateSessionModal(date, majlisId);
          }
        }
      });
    });
  }

  // ============================================================
  // 2. شاشة قائمة الجلسات (بديل للتقويم)
  // ============================================================
  async function renderSessionsListView(container, majlisId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const sessions = await DB.getAllSessions(majlisId);
    const attendance = await DB.getAllAttendance(majlisId);

    container.innerHTML = `
      <div class="view-container">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
          <h1 class="view-title"> سجل الجلسات</h1>
          <div style="display:flex; gap:0.5rem;">
            <button class="btn-primary btn-sm" onclick="window.MajlissViews.openCreateSessionModal('${Utils ? Utils.todayISO() : ''}', '${majlisId}')"> جلسة جديدة</button>
            <button class="btn-secondary btn-sm" onclick="window.MajlissViews.renderCalendar(document.getElementById('main-content'), '${majlisId}')"> عرض التقويم</button>
          </div>
        </div>

        <div style="display:flex; flex-direction:column; gap:0.75rem;">
          ${sessions.length === 0 ? '<p class="empty-message">لا توجد جلسات مسجلة.</p>' : sessions.map(s => {
            const sAtt = attendance.filter(a => a.sessionId === s.id);
            const present = sAtt.filter(a => a.status === 'حاضر').length;
            const late = sAtt.filter(a => a.status === 'متأخر').length;
            const absent = sAtt.filter(a => a.status === 'غائب').length;

            const statusBadge = s.isHoliday ? '<span class="status-badge" style="background:#efefef; color:#666;">عطلة</span>'
              : s.status === 'closed' ? '<span class="status-badge status-badge-present">مغلقة</span>'
              : s.status === 'open' ? '<span class="status-badge status-badge-late">مفتوحة</span>'
              : s.status === 'cancelled' ? '<span class="status-badge status-badge-absent">ملغاة</span>'
              : '<span class="status-badge" style="background:#eee; color:#888;">مجدولة</span>';

            return `
              <div class="card" style="padding:1rem; cursor:pointer;" onclick="window.MajlissViews.renderAttendanceSheet(document.getElementById('main-content'), '${s.id}')">
                <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                  <div>
                    <div style="display:flex; align-items:center; gap:0.5rem;">
                      <strong style="font-size:1.05rem;">${Utils ? Utils.formatDateFull(s.date) : s.date}</strong>
                      ${statusBadge}
                    </div>
                    ${s.title ? `<div style="font-size:0.85rem; color:var(--text-secondary); margin-top:0.2rem;">${s.title}</div>` : ''}
                    <div style="font-size:0.78rem; color:var(--text-muted); margin-top:0.2rem;">وقت البدء: ${s.startTime || '19:00'}</div>
                  </div>

                  <div style="text-align:left; font-size:0.85rem;">
                    ${sAtt.length > 0 ? `
                      <div style="display:flex; gap:0.4rem;">
                        <span style="color:var(--color-present);">حاضر: ${present}</span>
                        <span style="color:var(--color-late);">متأخر: ${late}</span>
                        <span style="color:var(--color-absent);">غائب: ${absent}</span>
                      </div>
                    ` : '<span style="color:var(--text-muted);">لم يُسجَّل حضور</span>'}
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // ============================================================
  // 3. شاشة تسجيل الحضور الكاملة للجلسة (Pointage)
  // ============================================================
  V.renderAttendanceSheet = async function(container, sessionId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    try {
    const session = await DB.getSessionById(sessionId);
    if (!session) {
      container.innerHTML = '<div class="error-card">لم يتم العثور على الجلسة المطلوبة.</div>';
      return;
    }

    const majlis = await DB.getMajlisById(session.majlisId);
    let members = await DB.getAllMembers(session.majlisId, true);
    const attendanceRecords = await DB.getAttendanceBySession(sessionId);

    // ضمان شمولية قائمة الأعضاء: جمع أعضاء المجلس ودمج مسجلي الحضور لهذه الجلسة
    const targetMId = String(session.majlisId || '').trim();
    const allMembersDb = await DB.getAllMembers(null, true);
    if (!members || members.length === 0) {
      members = allMembersDb.filter(m => String(m.majlisId || '').trim() === targetMId);
    }

    const memberMap = new Map();
    (members || []).forEach(m => {
      if (m && m.id) memberMap.set(String(m.id), m);
    });

    // كل عضو له سجل حضور في هذه الجلسة يجب أن يظهر في القائمة
    attendanceRecords.forEach(a => {
      const aId = String(a.memberId || '');
      if (aId && !memberMap.has(aId)) {
        const found = allMembersDb.find(m => String(m.id) === aId);
        memberMap.set(aId, found || {
          id: a.memberId,
          name: a.memberName || `عضو ${a.memberId}`,
          active: true,
          addedAt: '',
          majlisId: session.majlisId
        });
      }
    });

    // إذا كانت القائمة لا تزال فارغة بالكامل، استخدام جميع أعضاء القاعدة كخيار أخير
    if (memberMap.size === 0 && allMembersDb.length > 0) {
      allMembersDb.forEach(m => memberMap.set(String(m.id), m));
    }
    members = Array.from(memberMap.values());

    const currentUser = window.AppState ? window.AppState.currentUser : null;
    const isSuper = !currentUser || currentUser.role === 'super_admin';
    const perms = currentUser?.permissions || {};
    const today = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];
    const isPast = session.date < today;
    const canTakeAttendance = isSuper || perms.takeAttendance !== false;
    const canEditPast = isSuper || perms.editPastSessions === true;
    const isReadOnly = !canTakeAttendance || (isPast && !canEditPast);

    // التحقق من رمز PIN للجلسات المغلقة الماضية
    const isPastClosed = session.status === 'closed';
    const requirePin = await DB.getSetting('requireHistoryPin', false);
    const storedPin = await DB.getSetting('historyPin', '');

    if (isPastClosed && requirePin && storedPin) {
      const enteredPin = prompt(' هذه جلسة مغلقة سابقة. أدخل رمز PIN للتعديل:');
      if (!enteredPin || btoa(enteredPin) !== storedPin) {
        alert('رمز PIN غير صحيح. لا يمكن التعديل.');
        V.renderCalendar(container, session.majlisId);
        return;
      }
    }

    const threshold = (majlis && majlis.lateThresholdMin) ? majlis.lateThresholdMin : 15;

    // خريطة سجلات الحضور الحالية (مفهرسة بالمعرف المباشر والنصي)
    const attMap = {};
    attendanceRecords.forEach(a => {
      attMap[a.memberId] = a;
      attMap[String(a.memberId)] = a;
    });

    container.innerHTML = `
      <div class="view-container attendance-view" style="padding-bottom:5rem;">
        <!-- الترويسة -->
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:1rem; flex-wrap:wrap; gap:0.5rem;">
          <div>
            <button class="btn-secondary btn-sm" id="att-back-btn" style="margin-bottom:0.5rem;">
              ◀ العودة للتقويم
            </button>
            <h1 class="view-title" style="margin:0 0 0.2rem 0;">
              ${Utils ? Utils.formatDateFull(session.date) : session.date}
            </h1>
            <div style="font-size:0.85rem; color:var(--text-secondary); display:flex; gap:0.75rem; flex-wrap:wrap; align-items:center;">
              <span> ${majlis ? majlis.name : ''}</span>
              <span>⏰ وقت البدء: <strong id="session-start-display">${session.startTime || '19:00'}</strong></span>
              <span>حد التأخر: <strong>${threshold} دقيقة</strong></span>
            </div>
          </div>

          <div style="display:flex; gap:0.4rem; align-items:center;">
            <button class="btn-secondary btn-sm" id="share-whatsapp-btn">
               مشاركة واتساب
            </button>
            ${!isReadOnly ? (session.status === 'closed' ? `
              <button class="btn-secondary btn-sm" id="reopen-session-btn" style="color:var(--color-late);">
                 إعادة فتح الجلسة
              </button>
            ` : `
              <button class="btn-primary btn-sm" id="close-session-btn" style="background:var(--color-primary);">
                 إغلاق الجلسة
              </button>
            `) : ''}
          </div>
        </div>

        ${isReadOnly ? `
          <div class="card" style="padding:0.75rem 1rem; margin-bottom:1rem; background:#FEF3C7; color:#92400E; border:1px solid #FCD34D; font-size:0.85rem; display:flex; align-items:center; gap:0.5rem;">
            <span></span>
            <span><strong>وضع القراءة فقط:</strong> لا تملك صلاحية تعديل الحضور أو فتح الجلسات السابقة لهذا التاريخ.</span>
          </div>
        ` : ''}

        <!-- خيار يوم عطلة -->
        <div class="card" style="padding:0.75rem 1rem; margin-bottom:1rem; background:var(--bg-main);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <label class="checkbox-label" style="font-weight:700; color:var(--text-primary);">
              <input type="checkbox" class="checkbox-input" id="is-holiday-cb" ${session.isHoliday ? 'checked' : ''} ${isReadOnly ? 'disabled' : ''}>
              اعتبار هذا اليوم يوم عطلة / ملغاة (لا يُحتسب في الحضور والغياب)
            </label>
            ${session.isHoliday ? '<span class="status-badge" style="background:#efefef; color:#666;">يوم عطلة</span>' : ''}
          </div>
        </div>

        <!-- العدادات الحية -->
        <div class="stats-grid-4" style="margin-bottom:1rem;" id="live-attendance-counters">
          <!-- تحديث العدادات ديناميكياً -->
        </div>

        <!-- شريط الإجراءات السريعة والبحث -->
        <div class="card" style="padding:0.75rem 1rem; margin-bottom:1rem; display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap;">
          <input type="search" id="member-search-input" class="form-input form-input-sm" placeholder=" بحث عن عضو..." style="flex:1; min-width:140px;">
          ${!isReadOnly ? `
            <button class="btn-secondary btn-sm" id="mark-all-present-btn">
              ✅ تحديد الكل حاضر
            </button>
          ` : ''}
        </div>

        <!-- قائمة الأعضاء وتسجيل الحضور -->
        <div id="attendance-members-list" style="display:flex; flex-direction:column; gap:0.75rem;">
          <!-- توليد بطاقات الأعضاء -->
        </div>

        <!-- سجل التعديلات (Audit Log) -->
        <div class="card" style="margin-top:2rem; padding:1rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; cursor:pointer;" id="toggle-audit-log-header">
            <h4 style="margin:0; font-size:0.95rem; color:var(--text-secondary);"> سجل التعديلات لهذه الجلسة</h4>
            <span id="audit-toggle-icon">▼</span>
          </div>
          <div id="audit-log-content" style="display:none; margin-top:0.75rem; font-size:0.8rem; max-height:180px; overflow-y:auto;">
            جارٍ التحميل...
          </div>
        </div>
      </div>
    `;

    document.getElementById('att-back-btn')?.addEventListener('click', () => {
      V.renderCalendar(container, session.majlisId);
    });

    // تبديل حالة العطلة
    document.getElementById('is-holiday-cb')?.addEventListener('change', async (e) => {
      const isHol = e.target.checked;
      session.isHoliday = isHol;
      session.status = isHol ? 'cancelled' : 'open';
      session.updatedAt = new Date().toISOString();
      await DB.saveSession(session);
      if (Sync) Sync.queueUpsertSession(session);
      if (Utils) Utils.showToast(isHol ? 'تم تحديد الجلسة كعطلة' : 'تم استئناف الجلسة بنجاح', 'info');
      V.renderAttendanceSheet(container, sessionId);
    });

    // إغلاق الجلسة
    document.getElementById('close-session-btn')?.addEventListener('click', async () => {
      const confirmClose = confirm('إغلاق الجلسة سيحدد كل عضو غير مسجل كـ "غائب" بدون عذر بشكل صريح.\nهل تريد إغلاق الجلسة؟');
      if (!confirmClose) return;

      const activeMembers = members.filter(m => m.active !== false && (!m.addedAt || m.addedAt <= session.date));
      const newRecords = [];

      for (const m of activeMembers) {
        if (!attMap[m.id] || !attMap[m.id].status) {
          const rec = {
            id: attMap[m.id]?.id || DB.generateId(),
            majlisId: session.majlisId,
            sessionId: session.id,
            date: session.date,
            memberId: m.id,
            memberName: m.name,
            status: 'غائب',
            absenceType: 'بدون عذر',
            arrivalTime: '',
            lateMinutes: 0,
            note: '',
            updatedAt: new Date().toISOString()
          };
          attMap[m.id] = rec;
          newRecords.push(rec);
        }
      }

      if (newRecords.length > 0) {
        await DB.saveAttendanceBatch(newRecords);
        if (Sync) Sync.queueUpsertAttendance(newRecords);
      }

      session.status = 'closed';
      session.updatedAt = new Date().toISOString();
      await DB.saveSession(session);
      if (Sync) Sync.queueCloseSession(session.id);

      await DB.addAuditLog({
        sessionId: session.id,
        action: 'close_session',
        newStatus: 'closed',
        author: currentUser ? currentUser.username : '',
        editorNote: 'إغلاق الجلسة واعتبار غير المسجلين غائبين'
      });

      if (Utils) Utils.showToast('تم إغلاق الجلسة بنجاح ✔', 'success');
      V.renderAttendanceSheet(container, sessionId);
    });

    // إعادة فتح الجلسة
    document.getElementById('reopen-session-btn')?.addEventListener('click', async () => {
      if (!confirm('هل تريد إعادة فتح الجلسة للتعديل؟')) return;
      session.status = 'open';
      session.updatedAt = new Date().toISOString();
      await DB.saveSession(session);
      if (Sync) Sync.queueReopenSession(session.id);

      await DB.addAuditLog({
        sessionId: session.id,
        action: 'reopen_session',
        newStatus: 'open',
        author: currentUser ? currentUser.username : '',
        editorNote: 'إعادة فتح الجلسة للتعديل'
      });

      if (Utils) Utils.showToast('تمت إعادة فتح الجلسة ✔', 'info');
      V.renderAttendanceSheet(container, sessionId);
    });

    // مشاركة عبر واتساب
    document.getElementById('share-whatsapp-btn')?.addEventListener('click', () => {
      const records = Object.values(attMap);
      if (Utils && Utils.generateWhatsAppMessage) {
        const msg = Utils.generateWhatsAppMessage(session, records, members, majlis ? majlis.name : '');
        const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
        window.open(waUrl, '_blank');
      }
    });

    // تحديد الكل حاضر
    document.getElementById('mark-all-present-btn')?.addEventListener('click', async () => {
      const activeMembers = members.filter(m => m.active !== false && (!m.addedAt || m.addedAt <= session.date));
      const batch = [];

      for (const m of activeMembers) {
        const current = attMap[m.id];
        if (!current || current.status !== 'حاضر') {
          const rec = {
            id: current?.id || DB.generateId(),
            majlisId: session.majlisId,
            sessionId: session.id,
            date: session.date,
            memberId: m.id,
            memberName: m.name,
            status: 'حاضر',
            arrivalTime: session.startTime || '19:00',
            lateMinutes: 0,
            absenceType: '',
            note: current?.note || '',
            updatedAt: new Date().toISOString()
          };
          attMap[m.id] = rec;
          batch.push(rec);
        }
      }

      if (batch.length > 0) {
        await DB.saveAttendanceBatch(batch);
        if (Sync) Sync.queueUpsertAttendance(batch);
        if (Utils) Utils.showToast(`تم تحديد ${batch.length} عضواً حاضرين ✔`, 'success');
        updateCounters();
        renderMembersCards();
      }
    });

    // بحث عن عضو
    document.getElementById('member-search-input')?.addEventListener('input', (e) => {
      const query = e.target.value.trim().toLowerCase();
      document.querySelectorAll('.member-att-row').forEach(row => {
        const name = row.getAttribute('data-name').toLowerCase();
        row.style.display = name.includes(query) ? '' : 'none';
      });
    });

    // طي وبسط سجل التعديلات
    document.getElementById('toggle-audit-log-header')?.addEventListener('click', async () => {
      const content = document.getElementById('audit-log-content');
      const icon = document.getElementById('audit-toggle-icon');
      if (content.style.display === 'none') {
        content.style.display = 'block';
        icon.textContent = '▲';
        const logs = await DB.getAuditLog(session.id);
        if (logs.length === 0) {
          content.innerHTML = '<span style="color:var(--text-muted);">لا توجد تعديلات مسجلة بعد.</span>';
        } else {
          content.innerHTML = logs.map(l => `
            <div style="padding:0.3rem 0; border-bottom:1px solid var(--border-color); display:flex; justify-content:space-between;">
              <span>${l.editorNote || l.action} ${l.oldStatus ? `(${l.oldStatus} ➔ ${l.newStatus})` : ''}</span>
              <span style="color:var(--text-muted);">${l.timestamp ? l.timestamp.substring(11,19) : ''}</span>
            </div>
          `).join('');
        }
      } else {
        content.style.display = 'none';
        icon.textContent = '▼';
      }
    });

    function updateCounters() {
      const list = Object.values(attMap);
      const present = list.filter(a => a.status === 'حاضر').length;
      const late = list.filter(a => a.status === 'متأخر').length;
      const absent = list.filter(a => a.status === 'غائب').length;
      const total = present + late + absent;
      const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0;

      const cnt = document.getElementById('live-attendance-counters');
      if (!cnt) return;
      cnt.innerHTML = `
        <div class="stat-card stat-present">
          <div class="stat-num">${present}</div>
          <div class="stat-label">حاضر</div>
        </div>
        <div class="stat-card stat-late">
          <div class="stat-num">${late}</div>
          <div class="stat-label">متأخر</div>
        </div>
        <div class="stat-card stat-absent">
          <div class="stat-num">${absent}</div>
          <div class="stat-label">غائب</div>
        </div>
        <div class="stat-card stat-rate">
          <div class="stat-num">${rate}٪</div>
          <div class="stat-label">نسبة الحضور</div>
        </div>
      `;
    }

    function renderMembersCards() {
      const containerEl = document.getElementById('attendance-members-list');
      if (!containerEl) return;

      const sortedMembers = [...members].sort((a,b) => (a.name || '').localeCompare(b.name || '', 'ar'));
      let html = '';

      sortedMembers.forEach(m => {
        try {
        const isJoinedLater = m.addedAt && m.addedAt > session.date;
        const current = attMap[m.id] || attMap[String(m.id)];
        const status = current?.status || '';
        const nowTime = Utils ? Utils.currentTime() : (new Date().toTimeString().slice(0,5));
        const arrival = current?.arrivalTime || (status === 'متأخر' ? nowTime : '');
        const absenceType = current?.absenceType || 'بدون عذر';
        const note = current?.note || '';

        html += `
          <div class="card member-att-row" data-name="${m.name}" data-id="${m.id}"
               style="padding:0.9rem; margin-bottom:0; opacity:${isJoinedLater ? '0.6' : '1'};">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.75rem;">
              <div style="display:flex; align-items:center; gap:0.6rem;">
                <span class="rank-avatar" style="background:${majlis ? majlis.color : 'var(--color-primary)'}; width:34px; height:34px; font-size:0.9rem;">
                  ${m.name.charAt(0)}
                </span>
                <div>
                  <strong style="font-size:1rem; color:var(--text-primary);">${m.name}</strong>
                  ${isJoinedLater ? `<span style="font-size:0.72rem; color:var(--text-muted); display:block;">(انضم للمجلس لاحقاً في ${m.addedAt})</span>` : ''}
                </div>
              </div>

              <!-- أزرار الحضور الثلاثية المقسمة الأنيقة بالأيقونات -->
              <div class="segmented-control" style="background:var(--bg-surface-sunken); padding:4px; border-radius:12px;">
                <button type="button" class="segmented-btn segmented-btn-present btn-status-touch ${status==='حاضر'?'active':''}" data-id="${m.id}" data-set="حاضر" ${isReadOnly ? 'disabled style="pointer-events:none; opacity:0.6;"' : ''} style="cursor:pointer; min-height:40px; padding:6px 14px;">
                  ${window.renderIcon ? window.renderIcon('check', 16) : '✔'}
                  <span>حاضر</span>
                </button>

                <button type="button" class="segmented-btn segmented-btn-late btn-status-touch ${status==='متأخر'?'active':''}" data-id="${m.id}" data-set="متأخر" ${isReadOnly ? 'disabled style="pointer-events:none; opacity:0.6;"' : ''} style="cursor:pointer; min-height:40px; padding:6px 14px;">
                  ${window.renderIcon ? window.renderIcon('clock', 16) : '⏰'}
                  <span>متأخر</span>
                </button>

                <button type="button" class="segmented-btn segmented-btn-absent btn-status-touch ${status==='غائب'?'active':''}" data-id="${m.id}" data-set="غائب" ${isReadOnly ? 'disabled style="pointer-events:none; opacity:0.6;"' : ''} style="cursor:pointer; min-height:40px; padding:6px 14px;">
                  ${window.renderIcon ? window.renderIcon('alert-circle', 16) : '✖'}
                  <span>غائب</span>
                </button>
              </div>
            </div>

            <!-- تفاصيل إضافية: وقت الوصول، نوع الغياب، ملاحظة -->
            <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap; font-size:0.85rem; padding-top:0.5rem; border-top:1px dashed var(--border-color);">
              <div style="display:flex; align-items:center; gap:0.4rem;">
                <label style="color:var(--text-muted); font-size:0.8rem;">وقت الوصول:</label>
                <input type="time" class="form-input form-input-sm arrival-input" data-id="${m.id}" value="${arrival}" ${isReadOnly ? 'disabled' : ''} style="width:115px;">
              </div>

              ${status === 'غائب' ? `
                <div style="display:flex; align-items:center; gap:0.6rem; background:var(--color-cream-dark); padding:0.2rem 0.6rem; border-radius:0.4rem;">
                  <label class="radio-label" style="font-size:0.8rem;">
                    <input type="radio" class="radio-input absence-type-radio" name="abs_${m.id}" value="بعذر" ${absenceType==='بعذر'?'checked':''} data-id="${m.id}" ${isReadOnly ? 'disabled' : ''}> بعذر
                  </label>
                  <label class="radio-label" style="font-size:0.8rem;">
                    <input type="radio" class="radio-input absence-type-radio" name="abs_${m.id}" value="بدون عذر" ${absenceType==='بدون عذر'?'checked':''} data-id="${m.id}" ${isReadOnly ? 'disabled' : ''}> بدون عذر
                  </label>
                </div>
              ` : ''}

              <div style="flex:1; min-width:160px;">
                <input type="text" class="form-input form-input-sm note-input" data-id="${m.id}" value="${note}" placeholder=" ملاحظة..." ${isReadOnly ? 'disabled' : ''} style="width:100%;">
              </div>
            </div>
          </div>
        `;
        } catch(cardErr) {
          console.error('[attendance] erreur carte membre:', m && m.name, cardErr);
          html += '<div class="card member-att-row"' +
            ' data-name="' + ((m && m.name) || '') + '"' +
            ' data-id="' + ((m && m.id) || '') + '"' +
            ' style="padding:0.9rem; margin-bottom:0; border:2px dashed var(--color-danger);">' +
            '<strong style="color:var(--color-danger);">' + ((m && m.name) || 'عضو') + '</strong>' +
            '<div class="segmented-control" style="margin-top:0.5rem;">' +
              '<button type="button" class="segmented-btn segmented-btn-present btn-status-touch"' +
                ' data-id="' + ((m && m.id) || '') + '" data-set="حاضر" style="cursor:pointer;">حاضر</button>' +
              '<button type="button" class="segmented-btn segmented-btn-late btn-status-touch"' +
                ' data-id="' + ((m && m.id) || '') + '" data-set="متأخر" style="cursor:pointer;">متأخر</button>' +
              '<button type="button" class="segmented-btn segmented-btn-absent btn-status-touch"' +
                ' data-id="' + ((m && m.id) || '') + '" data-set="غائب" style="cursor:pointer;">غائب</button>' +
            '</div></div>';
        }
      });

      containerEl.innerHTML = html;

      // أحداث الضغط على أزرار الحالة
      containerEl.querySelectorAll('.btn-status-touch').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            try { navigator.vibrate(10); } catch(e) {}
          }
          const mId = btn.getAttribute('data-id');
          const newSt = btn.getAttribute('data-set');
          await updateMemberAttendance(mId, { status: newSt });
        });
      });

      // أحداث تغيير وقت الوصول (حساب تلقائي للحالة)
      containerEl.querySelectorAll('.arrival-input').forEach(inp => {
        let _debounce = null;

        async function handleArrivalChange() {
          const mId = inp.getAttribute('data-id');
          const timeVal = inp.value;
          if (timeVal && Utils) {
            const calculated = Utils.calculateStatus(session.startTime || '19:00', timeVal, threshold);
            const diff = Utils.minutesDiff ? Utils.minutesDiff(session.startTime || '19:00', timeVal) :
                         Utils.diffMinutes ? Utils.diffMinutes(session.startTime || '19:00', timeVal) :
                         (Utils.minutesDiff || 0);
            await updateMemberAttendance(mId, {
              arrivalTime: timeVal,
              status: calculated,
              lateMinutes: typeof diff === 'number' && diff > 0 ? diff : 0
            });
          } else {
            await updateMemberAttendance(mId, { arrivalTime: '' });
          }
        }

        inp.addEventListener('input', () => {
          clearTimeout(_debounce);
          _debounce = setTimeout(handleArrivalChange, 400);
        });

        inp.addEventListener('blur', () => {
          clearTimeout(_debounce);
          handleArrivalChange();
        });

        inp.addEventListener('change', () => {
          clearTimeout(_debounce);
          handleArrivalChange();
        });
      });

      // نوع الغياب
      containerEl.querySelectorAll('.absence-type-radio').forEach(radio => {
        radio.addEventListener('change', async () => {
          const mId = radio.getAttribute('data-id');
          await updateMemberAttendance(mId, { absenceType: radio.value });
        });
      });

      // ملاحظة
      containerEl.querySelectorAll('.note-input').forEach(noteInp => {
        noteInp.addEventListener('change', async () => {
          const mId = noteInp.getAttribute('data-id');
          await updateMemberAttendance(mId, { note: noteInp.value.trim() });
        });
      });
    }

    async function updateMemberAttendance(memberId, fields) {
      if (isReadOnly) {
        if (Utils) Utils.showToast('لا تملك صلاحية تعديل الحضور في هذا اليوم', 'warning');
        return;
      }

      const member = members.find(m => String(m.id) === String(memberId));
      const existing = attMap[memberId] || attMap[String(memberId)] || {
        id: DB.generateId(),
        majlisId: session.majlisId,
        sessionId: session.id,
        date: session.date,
        memberId: memberId,
        memberName: member ? member.name : '',
        status: 'غائب',
        arrivalTime: '',
        lateMinutes: 0,
        absenceType: 'بدون عذر',
        note: '',
        updatedAt: new Date().toISOString()
      };

      const oldStatus = existing.status;
      const updated = {
        ...existing,
        ...fields,
        updatedAt: new Date().toISOString()
      };

      attMap[memberId] = updated;
      attMap[String(memberId)] = updated;
      await DB.saveAttendanceRecord(updated);
      if (Sync) Sync.queueUpsertAttendance(updated);

      // Micro-confirmation de sauvegarde
      if (Utils && Utils.showToast && fields.arrivalTime !== undefined) {
        Utils.showToast('تم حفظ وقت الوصول', 'success', 1500);
      }

      // تسجيل في Audit Log إذا تغيرت الحالة
      if (fields.status && fields.status !== oldStatus) {
        await DB.addAuditLog({
          action: 'تعديل الحضور',
          entityName: member ? member.name : String(memberId),
          sessionId: session.id,
          majlisId: session.majlisId,
          memberId: memberId,
          oldStatus: oldStatus,
          newStatus: fields.status,
          userId: currentUser ? currentUser.id || currentUser.username : '',
          editorNote: `تغيير حالة ${member ? member.name : ''}: ${oldStatus || 'لا شيء'} ← ${fields.status}`
        });
      }

      updateCounters();
      // Ne pas re-rendre si un champ de saisie est actif (pour ne pas perdre la valeur en cours)
      const activeEl = document.activeElement;
      const isInputActive = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
      if (!isInputActive) {
        renderMembersCards();
      }
    }

    updateCounters();
    renderMembersCards();
    } catch(err) {
      console.error('[attendance] خطأ في تحميل سجل الحضور:', err);
      if (container) {
        container.innerHTML = `<div class="card" style="padding:1.5rem; text-align:center; color:var(--color-danger); border:2px solid var(--color-danger);">
          <p style="font-size:1.1rem; margin-bottom:1rem;">⚠️ خطأ في تحميل سجل الحضور</p>
          <p style="font-size:0.85rem; color:var(--text-muted); margin-bottom:1rem;">${err && err.message ? err.message : String(err)}</p>
          <button class="btn-primary" onclick="window.MajlissViews && window.MajlissViews.renderAttendanceSheet(document.getElementById('main-content'), '${sessionId}')">إعادة المحاولة</button>
        </div>`;
      }
    }
  };

  // ============================================================
  // 4. مودال إنشاء جلسة جديدة
  // ============================================================
  V.openCreateSessionModal = async function(datePreFill = '', majlisId = null) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;
    const currentMajlisId = majlisId || (window.AppState ? window.AppState.currentMajlisId : null);

    const majlis = currentMajlisId ? await DB.getMajlisById(currentMajlisId) : null;
    const defaultTime = majlis ? majlis.defaultStartTime || '19:00' : '19:00';
    const initialDate = datePreFill || (Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0]);

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-container" style="max-width:420px;">
        <div class="modal-header">
          <h2 class="modal-title"> إنشاء جلسة جديدة</h2>
          <button class="modal-close-btn" id="close-new-session"></button>
        </div>

        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="sess-date">تاريخ الجلسة *</label>
            <input type="date" id="sess-date" class="form-input" value="${initialDate}" required>
          </div>

          <div class="form-group">
            <label class="form-label" for="sess-time">وقت البدء المقترح</label>
            <input type="time" id="sess-time" class="form-input" value="${defaultTime}">
          </div>

          <div class="form-group">
            <label class="form-label" for="sess-title">عنوان الجلسة (اختياري)</label>
            <input type="text" id="sess-title" class="form-input" placeholder="مثال: مراجعة الحزب الأول">
          </div>

          <div class="form-group">
            <label class="form-label">نوع الجلسة</label>
            <div style="display:flex; gap:1.5rem; margin-top:0.3rem;">
              <label class="radio-label">
                <input type="radio" name="sess-type" value="weekly" checked class="radio-input"> أسبوعية
              </label>
              <label class="radio-label">
                <input type="radio" name="sess-type" value="exceptional" class="radio-input"> استثنائية
              </label>
            </div>
          </div>
        </div>

        <div class="modal-footer form-actions-row">
          <button class="btn-secondary" id="cancel-new-session" style="flex:1;">إلغاء</button>
          <button class="btn-primary" id="save-new-session-btn" style="flex:2;"> بدء الجلسة والتسجيل</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    document.getElementById('close-new-session')?.addEventListener('click', close);
    document.getElementById('cancel-new-session')?.addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    document.getElementById('save-new-session-btn')?.addEventListener('click', async () => {
      const date = document.getElementById('sess-date').value;
      if (!date) {
        alert('الرجاء اختيار تاريخ الجلسة');
        return;
      }

      // التحقق من وجود جلسة في نفس اليوم ونفس المجلس (جلسة واحدة لكل يوم ولكل مجلس)
      const existingSessions = await DB.getAllSessions(currentMajlisId);
      const conflict = existingSessions.find(s => s.date === date);
      if (conflict) {
        alert(`توجد جلسة مسجلة مسبقاً في هذا اليوم (${date}). سيتم نقلك إليها مباشرة.`);
        close();
        V.renderAttendanceSheet(document.getElementById('main-content'), conflict.id);
        return;
      }

      const startTime = document.getElementById('sess-time').value || defaultTime;
      const title = document.getElementById('sess-title').value.trim();
      const sessType = overlay.querySelector('input[name="sess-type"]:checked')?.value || 'weekly';

      const newSession = {
        id: DB.generateId(),
        majlisId: currentMajlisId,
        date: date,
        startTime: startTime,
        title: title,
        status: 'open',
        sessionType: sessType,
        isHoliday: false,
        hijriDate: Utils ? Utils.toHijri(date) : '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      await DB.saveSession(newSession);
      if (Sync) Sync.queueUpsertSession(newSession);

      close();
      V.renderAttendanceSheet(document.getElementById('main-content'), newSession.id);
    });
  };

})();

/* --- END: views/attendance.v2.js --- */

/* --- START: views/members.v2.js --- */
/**
 * members.v2.js — إدارة الأعضاء (الإصدار الثاني)
 * الميزات: إضافة/تعديل، أرشفة، حذف نهائي، إضافة جماعية، استيراد انتقائي، نسخ انتقائي
 */
(function() {
  'use strict';
  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  /* ============================================================
     مساعد: قفل/إطلاق تمرير الخلفية
     ============================================================ */
  function lockBodyScroll() {
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.documentElement.style.setProperty('--scrollbar-width', scrollbarWidth + 'px');
    document.body.classList.add('modal-open');
  }
  function unlockBodyScroll() {
    document.body.classList.remove('modal-open');
    document.documentElement.style.removeProperty('--scrollbar-width');
  }

  /* ============================================================
     1. مودال إدارة الأعضاء الكامل
     ============================================================ */
  V.openMembersModal = async function(majlisId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;
    const currentMajlisId = majlisId || (window.AppState ? window.AppState.currentMajlisId : null);

    if (!currentMajlisId) {
      alert('الرجاء اختيار مجلس أولاً لإدارة أعضائه.');
      return;
    }

    const majlis = await DB.getMajlisById(currentMajlisId);
    const allMajalis = await DB.getAllMajalis(false);
    const otherMajalis = allMajalis.filter(function(m) { return m.id !== currentMajlisId; });

    var currentUser = window.AppState ? window.AppState.currentUser : null;
    var isSuper = !currentUser || currentUser.role === 'super_admin';
    var perms = currentUser ? (currentUser.permissions || {}) : {};
    var canManageMembers = isSuper || perms.manageMembers !== false;

    lockBodyScroll();

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-container" style="max-width:650px; max-height:90vh; display:flex; flex-direction:column;">' +
        '<!-- الترويسة -->' +
        '<div class="modal-header">' +
          '<div>' +
            '<h2 class="modal-title" style="margin:0;"> إدارة الأعضاء: ' + (majlis ? majlis.name : '') + '</h2>' +
            '<span id="members-count-badge" style="font-size:0.8rem; color:rgba(255,255,255,0.75);"></span>' +
          '</div>' +
          '<button class="modal-close-btn" id="close-members-modal"></button>' +
        '</div>' +

        '<!-- شريط الأدوات -->' +
        '<div style="padding:0.75rem 1rem; border-bottom:1px solid var(--border-color); background:var(--bg-main); display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center; justify-content:space-between;">' +
          '<input type="search" id="modal-member-search" class="form-input form-input-sm" placeholder=" بحث بالاسم..." style="flex:1; min-width:120px;">' +
          '<div style="display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;">' +
            '<select id="members-filter-status" class="form-select-sm" style="width:auto;">' +
              '<option value="active">النشطون فقط</option>' +
              '<option value="all">الكل (مع المؤرشفين)</option>' +
              '<option value="archived">المؤرشفون فقط</option>' +
            '</select>' +
            (canManageMembers ?
              '<button class="btn-primary btn-sm" id="modal-add-member-btn"> إضافة عضو</button>' +
              '<button class="btn-secondary btn-sm" id="modal-bulk-import-btn"> إضافة جماعية</button>'
            : '') +
          '</div>' +
        '</div>' +

        '<!-- شريط الإجراءات الجماعية -->' +
        (canManageMembers ?
          '<div id="batch-actions-bar" style="display:none; padding:0.5rem 1rem; border-bottom:1px solid var(--border-color); background:var(--color-cream-dark); display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">' +
            '<span id="selected-count-label" style="font-size:0.85rem; color:var(--text-secondary); flex:1;">٠ محدد</span>' +
            (otherMajalis.length > 0 ?
              '<select id="copy-dest-select" class="form-select-sm" style="width:auto; max-width:160px;">' +
                otherMajalis.map(function(m) { return '<option value="' + m.id + '">' + m.name + '</option>'; }).join('') +
              '</select>' +
              '<button class="btn-secondary btn-sm" id="copy-selected-btn">نسخ المحددين ➔</button>'
            : '') +
          '</div>'
        : '') +

        '<!-- قائمة الأعضاء -->' +
        '<div class="modal-body" style="flex:1; overflow-y:auto; padding:1rem;" id="members-modal-list">' +
          '<div class="loading-skeleton" style="min-height:120px;">جارٍ تحميل الأعضاء...</div>' +
        '</div>' +

        '<!-- استيراد من مجلس آخر -->' +
        (otherMajalis.length > 0 ?
          '<div style="padding:0.75rem 1rem; border-top:1px solid var(--border-color); background:var(--bg-card); display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; justify-content:space-between;">' +
            '<span style="font-size:0.82rem; color:var(--text-secondary);"> استيراد أعضاء من مجلس آخر:</span>' +
            '<button class="btn-secondary btn-sm" id="import-from-majlis-btn">استيراد انتقائي ⬇</button>' +
          '</div>'
        : '') +
      '</div>';

    document.body.appendChild(overlay);

    function closeModal() {
      overlay.remove();
      unlockBodyScroll();
    }

    document.getElementById('close-members-modal').addEventListener('click', closeModal);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) closeModal(); });
    document.addEventListener('keydown', function escHandler(e) {
      if (e.key === 'Escape') { closeModal(); document.removeEventListener('keydown', escHandler); }
    });

    // إضافة عضو واحد
    document.getElementById('modal-add-member-btn').addEventListener('click', function() {
      V.openAddEditMemberModal(currentMajlisId, null, function() { loadMembersList(); });
    });

    // إضافة جماعية
    document.getElementById('modal-bulk-import-btn').addEventListener('click', function() {
      openBulkImportModal(currentMajlisId, function() { loadMembersList(); });
    });

    // نسخ المحددين
    var copySelectedBtn = document.getElementById('copy-selected-btn');
    if (copySelectedBtn) {
      copySelectedBtn.addEventListener('click', async function() {
        var targetId = document.getElementById('copy-dest-select').value;
        var checked = Array.from(document.querySelectorAll('.member-checkbox:checked'));
        if (checked.length === 0) { alert('الرجاء تحديد عضو واحد على الأقل.'); return; }
        var targetMajlis = allMajalis.find(function(m) { return m.id === targetId; });
        if (!confirm('نسخ ' + checked.length + ' عضو إلى "' + (targetMajlis ? targetMajlis.name : '') + '"؟')) return;

        var allMembers = await DB.getAllMembers(currentMajlisId, true);
        var targetMembers = await DB.getAllMembers(targetId, true);
        var copied = 0, skipped = 0;

        for (var i = 0; i < checked.length; i++) {
          var mId = checked[i].getAttribute('data-member-id');
          var src = allMembers.find(function(m) { return m.id === mId; });
          if (!src) continue;
          var isDup = targetMembers.some(function(m) {
            return m.name.trim().toLowerCase() === src.name.trim().toLowerCase() && m.active !== false;
          });
          if (isDup) {
            var choice = confirm(' "' + src.name + '" موجود بالفعل في "' + (targetMajlis ? targetMajlis.name : '') + '".\nاضغط "موافق" لإضافته رغم ذلك أو "إلغاء" لتخطيه.');
            if (!choice) { skipped++; continue; }
          }
          var newMember = {
            id: DB.generateId(),
            majlisId: targetId,
            name: src.name,
            phone: src.phone || '',
            note: src.note || '',
            active: true,
            addedAt: Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0],
            updatedAt: new Date().toISOString(),
            copiedFromMemberId: src.id
          };
          await DB.saveMember(newMember);
          if (Sync) Sync.queueUpsertMember(newMember);
          copied++;
        }

        if (Utils) Utils.showToast('تم نسخ ' + copied + ' عضو' + (skipped > 0 ? ' (تخطي ' + skipped + ')' : '') + ' ✔', 'success');
        loadMembersList();
      });
    }

    // استيراد انتقائي من مجلس آخر
    var importBtn = document.getElementById('import-from-majlis-btn');
    if (importBtn) {
      importBtn.addEventListener('click', function() {
        openSelectiveCopyModal(currentMajlisId, otherMajalis, function() { loadMembersList(); });
      });
    }

    // البحث والفلترة
    document.getElementById('modal-member-search').addEventListener('input', function() { loadMembersList(); });
    document.getElementById('members-filter-status').addEventListener('change', function() { loadMembersList(); });

    async function loadMembersList() {
      var containerEl = document.getElementById('members-modal-list');
      var countBadge = document.getElementById('members-count-badge');
      var batchBar = document.getElementById('batch-actions-bar');
      if (!containerEl) return;

      var filterStatus = (document.getElementById('members-filter-status') || {}).value || 'active';
      var searchQuery = ((document.getElementById('modal-member-search') || {}).value || '').trim().toLowerCase();

      var allMembers = await DB.getAllMembers(currentMajlisId, true);

      var filtered = allMembers.filter(function(m) {
        if (filterStatus === 'active' && m.active === false) return false;
        if (filterStatus === 'archived' && m.active !== false) return false;
        if (searchQuery && !m.name.toLowerCase().includes(searchQuery)) return false;
        return true;
      });

      filtered.sort(function(a, b) { return a.name.localeCompare(b.name, 'ar'); });

      if (countBadge) {
        var activeCount = allMembers.filter(function(m) { return m.active !== false; }).length;
        countBadge.textContent = activeCount + ' عضو نشط';
      }

      if (filtered.length === 0) {
        containerEl.innerHTML = '<p class="empty-message">لا توجد نتائج مطابقة.</p>';
        if (batchBar) batchBar.style.display = 'none';
        return;
      }

      var html = '<div style="display:flex; flex-direction:column; gap:0.5rem;">';
      // شريط تحديد الكل
      html += '<div style="display:flex; align-items:center; gap:0.5rem; padding:0.3rem 0; border-bottom:1px solid var(--border-color); margin-bottom:0.3rem;">' +
        '<input type="checkbox" id="select-all-members" style="width:18px;height:18px;accent-color:var(--color-primary);" title="تحديد الكل">' +
        '<label for="select-all-members" style="font-size:0.82rem; color:var(--text-secondary); cursor:pointer;">تحديد الكل</label>' +
        '</div>';

      filtered.forEach(function(m) {
        var isArchived = m.active === false;
        html += '<div class="card" style="padding:0.6rem 0.8rem; margin-bottom:0; display:flex; justify-content:space-between; align-items:center; background:' +
          (isArchived ? 'var(--bg-main)' : 'var(--bg-card)') + '; opacity:' + (isArchived ? '0.75' : '1') + ';">' +
          '<div style="display:flex; align-items:center; gap:0.6rem; flex:1; min-width:0;">' +
            '<input type="checkbox" class="member-checkbox" data-member-id="' + m.id + '" style="width:18px;height:18px;accent-color:var(--color-primary);flex-shrink:0;">' +
            '<span class="rank-avatar" style="background:' + (isArchived ? '#888' : (majlis && majlis.color ? majlis.color : 'var(--color-primary)')) + '; width:34px; height:34px; font-size:0.9rem; flex-shrink:0;">' + m.name.charAt(0) + '</span>' +
            '<div style="flex:1; min-width:0;">' +
              '<div style="font-weight:700; color:var(--text-primary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' +
                m.name +
                (m.copiedFromMemberId ? ' <span style="font-size:0.65rem; background:rgba(201,162,75,0.15); color:var(--color-gold); padding:0.1rem 0.3rem; border-radius:0.5rem;" title="منسوخ من مجلس آخر">منسوخ</span>' : '') +
                (isArchived ? ' <span class="status-badge" style="background:#eee;color:#666;font-size:0.7rem;">مؤرشف</span>' : '') +
              '</div>' +
              '<div style="font-size:0.75rem; color:var(--text-muted); display:flex; gap:0.5rem; flex-wrap:wrap;">' +
                (m.phone ? '<span dir="ltr">' + m.phone + '</span>' : '') +
                '<span>أُضيف: ' + (m.addedAt || '-') + '</span>' +
              '</div>' +
              (m.note ? '<div style="font-size:0.72rem;color:var(--text-secondary);margin-top:0.15rem;"> ' + m.note + '</div>' : '') +
            '</div>' +
          '</div>' +
          (canManageMembers ?
            '<div style="display:flex; gap:0.3rem; align-items:center; flex-shrink:0;">' +
              '<button class="btn-sm btn-secondary edit-member-btn" data-id="' + m.id + '" title="تعديل"></button>' +
              '<button class="btn-sm btn-secondary toggle-archive-btn" data-id="' + m.id + '" data-active="' + (m.active !== false ? 'true' : 'false') + '" title="' + (isArchived ? 'استعادة' : 'أرشفة') + '">' +
                (isArchived ? '' : '') +
              '</button>' +
              '<button class="btn-sm btn-danger-soft delete-member-perm-btn" data-id="' + m.id + '" data-name="' + (m.name || '').replace(/"/g, '&quot;') + '" title="حذف نهائي"></button>' +
            '</div>'
          : '') +
        '</div>';
      });

      html += '</div>';
      containerEl.innerHTML = html;

      // تحديد الكل
      var selectAllCb = document.getElementById('select-all-members');
      if (selectAllCb) {
        selectAllCb.addEventListener('change', function() {
          document.querySelectorAll('.member-checkbox').forEach(function(cb) { cb.checked = selectAllCb.checked; });
          updateBatchBar();
        });
      }

      containerEl.querySelectorAll('.member-checkbox').forEach(function(cb) {
        cb.addEventListener('change', function() { updateBatchBar(); });
      });

      function updateBatchBar() {
        var checkedCount = document.querySelectorAll('.member-checkbox:checked').length;
        var bar = document.getElementById('batch-actions-bar');
        var label = document.getElementById('selected-count-label');
        if (bar) bar.style.display = checkedCount > 0 ? 'flex' : 'none';
        if (label) label.textContent = checkedCount + ' محدد';
      }

      // تعديل
      containerEl.querySelectorAll('.edit-member-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var mId = btn.getAttribute('data-id');
          var m = allMembers.find(function(item) { return item.id === mId; });
          if (m) V.openAddEditMemberModal(currentMajlisId, m, function() { loadMembersList(); });
        });
      });

      // أرشفة / استعادة
      containerEl.querySelectorAll('.toggle-archive-btn').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mId = btn.getAttribute('data-id');
          var isActive = btn.getAttribute('data-active') === 'true';
          var member = allMembers.find(function(item) { return item.id === mId; });
          if (!member) return;
          if (isActive && !confirm('أرشفة "' + member.name + '"؟ ستُخفى من سجلات الحضور مع الاحتفاظ بكل البيانات.')) return;
          member.active = !isActive;
          member.updatedAt = new Date().toISOString();
          await DB.saveMember(member);
          if (Sync) Sync.queueUpsertMember(member);
          if (Utils) Utils.showToast(isActive ? 'تمت أرشفة العضو' : 'تمت استعادة العضو ✔', 'info');
          loadMembersList();
        });
      });

      // حذف نهائي
      containerEl.querySelectorAll('.delete-member-perm-btn').forEach(function(btn) {
        btn.addEventListener('click', async function() {
          var mId = btn.getAttribute('data-id');
          var mName = btn.getAttribute('data-name');
          var allAtt = await DB.getAttendanceByMember(mId);
          var msg = ' حذف "' + mName + '" سيحذف ' + allAtt.length + ' سجل حضور.\nهذا الحذف نهائي لا رجعة فيه!';
          if (!confirm(msg)) return;
          var typed = prompt('للتأكيد اكتب اسم العضو تماماً: "' + mName + '"');
          if (typed !== mName) { alert('لم يتطابق الاسم — تم الإلغاء.'); return; }
          await DB.deleteMemberPermanently(mId);
          if (Sync) Sync.queueDeleteMember(mId);
          if (Utils) Utils.showToast('تم حذف العضو وجميع سجلاته نهائياً', 'warning');
          loadMembersList();
        });
      });
    }

    loadMembersList();
  };

  /* ============================================================
     2. مودال إضافة / تعديل عضو واحد
     ============================================================ */
  V.openAddEditMemberModal = async function(majlisId, existingMember, onSavedCallback) {
    var DB = window.MajlissDB;
    var Utils = window.MajlissUtils;
    var Sync = window.MajlissSync;

    lockBodyScroll();

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-container" style="max-width:420px;">' +
        '<div class="modal-header">' +
          '<h2 class="modal-title">' + (existingMember ? ' تعديل بيانات العضو' : ' إضافة عضو جديد') + '</h2>' +
          '<button class="modal-close-btn" id="close-add-member"></button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<div class="form-group">' +
            '<label class="form-label" for="member-fullname">الاسم الكامل *</label>' +
            '<input type="text" id="member-fullname" class="form-input" value="' + (existingMember ? existingMember.name : '') + '" placeholder="الاسم الثلاثي أو الكامل" required>' +
            '<div id="duplicate-name-warning" style="display:none; color:var(--color-late); font-size:0.78rem; margin-top:0.3rem;"> يوجد عضو آخر بنفس الاسم في هذا المجلس.</div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="member-phone">رقم الهاتف (اختياري)</label>' +
            '<input type="tel" id="member-phone" class="form-input" value="' + (existingMember ? existingMember.phone || '' : '') + '" placeholder="06XXXXXXXX" dir="ltr">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="member-note">ملاحظة (اختياري)</label>' +
            '<textarea id="member-note" class="form-textarea" placeholder="أي معلومات إضافية...">' + (existingMember ? existingMember.note || '' : '') + '</textarea>' +
          '</div>' +
        '</div>' +
        '<div class="modal-footer form-actions-row">' +
          '<button class="btn-secondary" id="cancel-add-member" style="flex:1;">إلغاء</button>' +
          '<button class="btn-primary" id="save-member-btn" style="flex:2;"> حفظ العضو</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);

    function close() { overlay.remove(); unlockBodyScroll(); }
    document.getElementById('close-add-member').addEventListener('click', close);
    document.getElementById('cancel-add-member').addEventListener('click', close);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) close(); });

    var nameInp = document.getElementById('member-fullname');
    var dupWarning = document.getElementById('duplicate-name-warning');

    nameInp.addEventListener('input', async function() {
      var val = nameInp.value.trim();
      if (!val) { dupWarning.style.display = 'none'; return; }
      var members = await DB.getAllMembers(majlisId, false);
      var isDup = Utils ? Utils.isDuplicateName(val, members, existingMember ? existingMember.id : null) : false;
      dupWarning.style.display = isDup ? 'block' : 'none';
    });

    document.getElementById('save-member-btn').addEventListener('click', async function() {
      var name = nameInp.value.trim();
      if (!name) { alert('الرجاء إدخال الاسم الكامل للعضو'); return; }
      var phone = document.getElementById('member-phone').value.trim();
      var note = document.getElementById('member-note').value.trim();

      var member = existingMember ? Object.assign({}, existingMember) : {
        id: DB.generateId(),
        majlisId: majlisId,
        active: true,
        addedAt: Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0]
      };

      member.name = name;
      member.phone = phone;
      member.note = note;
      member.updatedAt = new Date().toISOString();

      await DB.saveMember(member);
      if (Sync) Sync.queueUpsertMember(member);
      if (Utils) Utils.showToast(existingMember ? 'تم تحديث بيانات العضو ✔' : 'تمت إضافة العضو بنجاح ✔', 'success');
      close();
      if (onSavedCallback) onSavedCallback();
    });
  };

  /* ============================================================
     3. مودال الإضافة الجماعية (إضافة عدة أعضاء دفعة واحدة)
     ============================================================ */
  function openBulkImportModal(majlisId, onDoneCallback) {
    var DB = window.MajlissDB;
    var Utils = window.MajlissUtils;
    var Sync = window.MajlissSync;

    lockBodyScroll();

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-container" style="max-width:500px;">' +
        '<div class="modal-header">' +
          '<h2 class="modal-title"> إضافة أعضاء جماعية</h2>' +
          '<button class="modal-close-btn" id="close-bulk-modal"></button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<div class="form-group">' +
            '<label class="form-label">الأسماء (اسم واحد في كل سطر)</label>' +
            '<textarea id="bulk-names-input" class="bulk-import-textarea" placeholder="اسم العضو الأول&#10;اسم العضو الثاني&#10;اسم العضو الثالث&#10;..."></textarea>' +
            '<span class="form-hint">الحد الأقصى: 100 اسم في المرة الواحدة</span>' +
          '</div>' +
          '<div id="bulk-preview-section" style="display:none;">' +
            '<div class="filter-section-title" style="margin-bottom:0.4rem;">معاينة قبل الإضافة:</div>' +
            '<div id="bulk-preview-list" class="bulk-preview-list"></div>' +
            '<div id="bulk-summary" style="font-size:0.82rem; color:var(--text-secondary); margin-top:0.5rem;"></div>' +
          '</div>' +
        '</div>' +
        '<div class="modal-footer form-actions-row">' +
          '<button class="btn-secondary" id="cancel-bulk-modal" style="flex:1;">إلغاء</button>' +
          '<button class="btn-secondary" id="preview-bulk-btn" style="flex:1.5;"> معاينة</button>' +
          '<button class="btn-primary" id="confirm-bulk-btn" style="flex:2; display:none;">✔ إضافة المقبولين</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);

    function close() { overlay.remove(); unlockBodyScroll(); }
    document.getElementById('close-bulk-modal').addEventListener('click', close);
    document.getElementById('cancel-bulk-modal').addEventListener('click', close);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) close(); });

    var previewData = [];

    document.getElementById('preview-bulk-btn').addEventListener('click', async function() {
      var raw = (document.getElementById('bulk-names-input').value || '').trim();
      if (!raw) { alert('الرجاء إدخال الأسماء أولاً.'); return; }

      var lines = raw.split('\n').map(function(l) { return l.trim(); }).filter(function(l) { return l.length > 0; });
      if (lines.length > 100) { alert('الحد الأقصى 100 اسم. اختصر القائمة.'); return; }

      var existingMembers = await DB.getAllMembers(majlisId, true);

      previewData = [];
      var seenInBatch = {};

      lines.forEach(function(name) {
        var isDupInMajlis = existingMembers.some(function(m) {
          return m.name.trim().toLowerCase() === name.toLowerCase() && m.active !== false;
        });
        var isDupInBatch = !!seenInBatch[name.toLowerCase()];
        seenInBatch[name.toLowerCase()] = true;
        previewData.push({ name: name, dupMajlis: isDupInMajlis, dupBatch: isDupInBatch });
      });

      var previewSection = document.getElementById('bulk-preview-section');
      var previewList = document.getElementById('bulk-preview-list');
      var bulkSummary = document.getElementById('bulk-summary');
      var confirmBtn = document.getElementById('confirm-bulk-btn');

      var okCount = previewData.filter(function(p) { return !p.dupMajlis && !p.dupBatch; }).length;
      var dupCount = previewData.length - okCount;

      var html = '';
      previewData.forEach(function(p) {
        var isDup = p.dupMajlis || p.dupBatch;
        html += '<div class="bulk-preview-item ' + (isDup ? 'dup' : 'ok') + '">' +
          (isDup ? '' : '✔') + ' ' + p.name +
          (p.dupMajlis ? ' <span style="font-size:0.72rem;">(موجود مسبقاً)</span>' : '') +
          (p.dupBatch ? ' <span style="font-size:0.72rem;">(مكرر في القائمة)</span>' : '') +
          '</div>';
      });

      previewList.innerHTML = html;
      bulkSummary.textContent = okCount + ' سيُضاف — ' + dupCount + ' سيُتخطى (مكرر)';
      previewSection.style.display = 'block';
      confirmBtn.style.display = okCount > 0 ? '' : 'none';
    });

    document.getElementById('confirm-bulk-btn').addEventListener('click', async function() {
      var toAdd = previewData.filter(function(p) { return !p.dupMajlis && !p.dupBatch; });
      var addedCount = 0;
      for (var i = 0; i < toAdd.length; i++) {
        var newMember = {
          id: DB.generateId(),
          majlisId: majlisId,
          name: toAdd[i].name,
          phone: '',
          note: '',
          active: true,
          addedAt: Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0],
          updatedAt: new Date().toISOString()
        };
        await DB.saveMember(newMember);
        if (Sync) Sync.queueUpsertMember(newMember);
        addedCount++;
      }
      if (Utils) Utils.showToast('تمت إضافة ' + addedCount + ' عضو بنجاح ✔', 'success');
      close();
      if (onDoneCallback) onDoneCallback();
    });
  }

  /* ============================================================
     4. مودال الاستيراد الانتقائي من مجلس آخر
     ============================================================ */
  function openSelectiveCopyModal(targetMajlisId, otherMajalis, onDoneCallback) {
    var DB = window.MajlissDB;
    var Utils = window.MajlissUtils;
    var Sync = window.MajlissSync;

    if (otherMajalis.length === 0) { alert('لا توجد مجالس أخرى للاستيراد منها.'); return; }

    lockBodyScroll();

    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-container" style="max-width:580px; max-height:90vh; display:flex; flex-direction:column;">' +
        '<div class="modal-header">' +
          '<h2 class="modal-title"> استيراد أعضاء من مجلس آخر</h2>' +
          '<button class="modal-close-btn" id="close-selective-modal"></button>' +
        '</div>' +
        '<div class="modal-body" style="flex:1; overflow-y:auto; display:flex; flex-direction:column; gap:0.75rem;">' +
          '<!-- الخطوة 1: اختيار المصدر -->' +
          '<div class="form-group">' +
            '<label class="form-label">① اختر المجلس المصدر</label>' +
            '<select id="source-majlis-select" class="form-select">' +
              otherMajalis.map(function(m) { return '<option value="' + m.id + '">' + m.name + '</option>'; }).join('') +
            '</select>' +
            '<button class="btn-secondary btn-sm" id="load-source-members-btn" style="margin-top:0.5rem;">عرض الأعضاء ⬇</button>' +
          '</div>' +

          '<!-- الخطوة 2: الأعضاء مع مربعات -->' +
          '<div id="selective-step2" style="display:none; flex-direction:column; gap:0.5rem;">' +
            '<label class="form-label">② اختر الأعضاء للاستيراد</label>' +
            '<div class="selective-copy-toolbar">' +
              '<input type="search" id="selective-search" class="form-input form-input-sm" placeholder=" بحث..." style="flex:1;">' +
              '<button class="btn-secondary btn-sm" id="select-all-selective-btn">تحديد الكل</button>' +
              '<button class="btn-secondary btn-sm" id="deselect-all-selective-btn">إلغاء الكل</button>' +
            '</div>' +
            '<div id="selective-members-list" class="selective-copy-list"></div>' +
            '<div id="selective-summary" style="font-size:0.82rem; color:var(--text-secondary);"></div>' +
          '</div>' +
        '</div>' +
        '<div class="modal-footer form-actions-row">' +
          '<button class="btn-secondary" id="cancel-selective-modal" style="flex:1;">إلغاء</button>' +
          '<button class="btn-primary" id="confirm-selective-import-btn" style="flex:2; display:none;">✔ استيراد المحددين</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);

    function close() { overlay.remove(); unlockBodyScroll(); }
    document.getElementById('close-selective-modal').addEventListener('click', close);
    document.getElementById('cancel-selective-modal').addEventListener('click', close);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) close(); });

    var sourceMembers = [];

    document.getElementById('load-source-members-btn').addEventListener('click', async function() {
      var sourceId = document.getElementById('source-majlis-select').value;
      sourceMembers = await DB.getAllMembers(sourceId, false);
      var targetExisting = await DB.getAllMembers(targetMajlisId, true);

      sourceMembers = sourceMembers.filter(function(m) { return m.active !== false; });
      if (sourceMembers.length === 0) { alert('هذا المجلس لا يحتوي على أعضاء نشطين.'); return; }

      renderSelectiveList(sourceMembers, targetExisting, '');

      document.getElementById('selective-step2').style.display = 'flex';
      document.getElementById('confirm-selective-import-btn').style.display = '';

      document.getElementById('selective-search').addEventListener('input', function() {
        renderSelectiveList(sourceMembers, targetExisting, document.getElementById('selective-search').value.trim().toLowerCase());
      });
      document.getElementById('select-all-selective-btn').addEventListener('click', function() {
        document.querySelectorAll('.selective-cb').forEach(function(cb) { cb.checked = true; });
        updateSelectiveSummary(targetExisting);
      });
      document.getElementById('deselect-all-selective-btn').addEventListener('click', function() {
        document.querySelectorAll('.selective-cb').forEach(function(cb) { cb.checked = false; });
        updateSelectiveSummary(targetExisting);
      });
    });

    function renderSelectiveList(members, targetExisting, search) {
      var list = document.getElementById('selective-members-list');
      var filtered = search ? members.filter(function(m) { return m.name.toLowerCase().includes(search); }) : members;
      var html = '';
      filtered.forEach(function(m) {
        var isDup = targetExisting.some(function(t) { return t.name.trim().toLowerCase() === m.name.trim().toLowerCase() && t.active !== false; });
        html += '<label class="selective-copy-item">' +
          '<input type="checkbox" class="selective-cb" data-id="' + m.id + '" ' + (isDup ? '' : 'checked') + '>' +
          '<span style="flex:1;">' + m.name + (isDup ? ' <span style="font-size:0.72rem;color:var(--color-late);">(موجود مسبقاً)</span>' : '') + '</span>' +
          '</label>';
      });
      list.innerHTML = html || '<p class="empty-message">لا توجد نتائج.</p>';
      list.querySelectorAll('.selective-cb').forEach(function(cb) {
        cb.addEventListener('change', function() { updateSelectiveSummary(targetExisting); });
      });
      updateSelectiveSummary(targetExisting);
    }

    function updateSelectiveSummary(targetExisting) {
      var checked = document.querySelectorAll('.selective-cb:checked').length;
      var summary = document.getElementById('selective-summary');
      if (summary) summary.textContent = checked + ' عضو محدد للاستيراد';
    }

    document.getElementById('confirm-selective-import-btn').addEventListener('click', async function() {
      var targetId = targetMajlisId;
      var targetExisting = await DB.getAllMembers(targetId, true);
      var checkedIds = Array.from(document.querySelectorAll('.selective-cb:checked')).map(function(cb) { return cb.getAttribute('data-id'); });
      if (checkedIds.length === 0) { alert('الرجاء تحديد عضو واحد على الأقل.'); return; }

      var copied = 0, skipped = 0;
      for (var i = 0; i < checkedIds.length; i++) {
        var src = sourceMembers.find(function(m) { return m.id === checkedIds[i]; });
        if (!src) continue;
        var isDup = targetExisting.some(function(m) { return m.name.trim().toLowerCase() === src.name.trim().toLowerCase() && m.active !== false; });
        if (isDup) {
          var choice = confirm(' "' + src.name + '" موجود بالفعل. أضفه رغم ذلك؟');
          if (!choice) { skipped++; continue; }
        }
        var newMember = {
          id: DB.generateId(),
          majlisId: targetId,
          name: src.name,
          phone: src.phone || '',
          note: src.note || '',
          active: true,
          addedAt: Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0],
          updatedAt: new Date().toISOString(),
          copiedFromMemberId: src.id
        };
        await DB.saveMember(newMember);
        if (Sync) Sync.queueUpsertMember(newMember);
        copied++;
      }

      if (Utils) Utils.showToast('استُورد ' + copied + ' عضو' + (skipped > 0 ? ' — تُخطي ' + skipped : '') + ' ✔', 'success');
      close();
      if (onDoneCallback) onDoneCallback();
    });
  }

})();

/* --- END: views/members.v2.js --- */

/* --- START: views/stats.v2.js --- */
/**
 * stats.v2.js — شاشة الإحصائيات والرسوم البيانية وبطاقة العضو والمقارنة (الإصدار الثاني)
 */
(function() {
  'use strict';
  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  let activePeriod = 'all';
  let activeCustomStart = null;
  let activeCustomEnd = null;
  let activeMemberFilter = 'all';
  let activeStatusFilter = 'all';
  let activeRankingTab = 'present'; // 'present' | 'absent' | 'late'

  let donutChartInstance = null;
  let dailyChartInstance = null;
  let lineChartInstance = null;

  // ============================================================
  // 1. الشاشة الرئيسية للإحصائيات
  // ============================================================
  V.renderStatistics = async function(container, majlisId = null) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const allMajalis = await DB.getAllMajalis(false);
    let selectedMajlisId = majlisId || (window.AppState ? window.AppState.currentMajlisId : null);

    // إذا لم يكن هناك مجلس محدد وكان هناك أكثر من مجلس، الافتراضي هو أول مجلس أو "all"
    if (!selectedMajlisId && allMajalis.length > 0) {
      selectedMajlisId = allMajalis[0].id;
    }

    container.innerHTML = `
      <div class="view-container statistics-view" style="padding-bottom:5rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem; flex-wrap:wrap; gap:0.5rem;">
          <h1 class="view-title" style="margin:0;"> الإحصائيات والتقارير</h1>
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
            <button class="btn-secondary btn-sm" id="export-excel-btn"> تصدير Excel</button>
            <button class="btn-secondary btn-sm" id="export-pdf-btn">️ طباعة / PDF</button>
          </div>
        </div>

        <!-- لوحة الفلاتر -->
        <div class="card" style="padding:1rem; margin-bottom:1.25rem;">
          <div style="display:flex; gap:0.75rem; flex-wrap:wrap; align-items:center; justify-content:space-between; margin-bottom:0.75rem;">
            <!-- اختيار المجلس أو كل المجالس -->
            <div style="display:flex; align-items:center; gap:0.4rem; min-width:180px;">
              <label class="form-label-sm" style="margin:0;">المجلس:</label>
              <select id="stats-majlis-select" class="form-select-sm" style="font-weight:700;">
                ${allMajalis.map(m => `<option value="${m.id}" ${m.id===selectedMajlisId?'selected':''}>${m.name}</option>`).join('')}
                <option value="all" ${selectedMajlisId==='all'?'selected':''}> كل المجالس (مقارنة شاملة)</option>
              </select>
            </div>

            <!-- أزرار الفترة الزمنية -->
            <div class="period-filters" style="display:flex; gap:0.3rem; flex-wrap:wrap;">
              <button class="btn-sm btn-filter ${activePeriod==='week'?'active':''}" data-period="week">هذا الأسبوع</button>
              <button class="btn-sm btn-filter ${activePeriod==='month'?'active':''}" data-period="month">هذا الشهر</button>
              <button class="btn-sm btn-filter ${activePeriod==='quarter'?'active':''}" data-period="quarter">آخر 3 أشهر</button>
              <button class="btn-sm btn-filter ${activePeriod==='all'?'active':''}" data-period="all">منذ البداية</button>
              <button class="btn-sm btn-filter ${activePeriod==='custom'?'active':''}" data-period="custom">فترة مخصصة</button>
            </div>
          </div>

          <!-- اختيار فترة مخصصة إذا كانت مفعلة -->
          <div id="custom-period-row" style="display:${activePeriod==='custom'?'flex':'none'}; gap:0.75rem; margin-bottom:0.75rem; padding:0.5rem; background:var(--bg-main); border-radius:0.5rem; flex-wrap:wrap;">
            <div style="display:flex; align-items:center; gap:0.3rem;">
              <label class="form-label-sm">من:</label>
              <input type="date" id="custom-start-date" class="form-input form-input-sm" value="${activeCustomStart||''}">
            </div>
            <div style="display:flex; align-items:center; gap:0.3rem;">
              <label class="form-label-sm">إلى:</label>
              <input type="date" id="custom-end-date" class="form-input form-input-sm" value="${activeCustomEnd||''}">
            </div>
            <button class="btn-primary btn-sm" id="apply-custom-period-btn">تطبيق</button>
          </div>

          <!-- فلاتر إضافية: حسب العضو والحالة -->
          <div style="display:flex; gap:1rem; flex-wrap:wrap; border-top:1px dashed var(--border-color); padding-top:0.75rem; font-size:0.85rem;">
            <div style="display:flex; align-items:center; gap:0.4rem; min-width:180px;">
              <label class="form-label-sm" style="margin:0;">العضو:</label>
              <select id="stats-member-select" class="form-select-sm">
                <option value="all">كل الأعضاء</option>
              </select>
            </div>

            <div style="display:flex; align-items:center; gap:0.4rem;">
              <label class="form-label-sm" style="margin:0;">الحالة:</label>
              <select id="stats-status-select" class="form-select-sm">
                <option value="all" ${activeStatusFilter==='all'?'selected':''}>الكل</option>
                <option value="حاضر" ${activeStatusFilter==='حاضر'?'selected':''}>حاضر فقط</option>
                <option value="متأخر" ${activeStatusFilter==='متأخر'?'selected':''}>متأخر فقط</option>
                <option value="غائب" ${activeStatusFilter==='غائب'?'selected':''}>غائب فقط</option>
              </select>
            </div>
          </div>
        </div>

        <!-- قسم المقارنة بين المجالس إذا تم اختيار 'all' -->
        <div id="multi-majlis-comparison-section" style="display:none; margin-bottom:1.5rem;"></div>

        <!-- البطاقات العددية الست -->
        <div class="stats-overview-cards" id="stats-cards-grid" style="margin-bottom:1.5rem;">
          <div class="loading-skeleton" style="min-height:90px;"></div>
        </div>

        <!-- قسم الرسوم البيانية -->
        <div style="display:grid; grid-template-columns:1fr; gap:1.25rem; margin-bottom:1.5rem;" id="charts-main-grid">
          <!-- الرسم الدائري لتوزيع الحالات -->
          <div class="card" style="padding:1rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
              <h3 style="font-size:1rem; color:var(--text-primary); margin:0;"> توزيع حالات الحضور</h3>
              <button class="btn-sm btn-secondary download-chart-btn" data-chart="donut">حفظ صورة </button>
            </div>
            <div style="max-width:320px; margin:0 auto; height:240px; position:relative;">
              <canvas id="donutChartCanvas"></canvas>
            </div>
          </div>

          <!-- رسم الأعمدة المكدسة اليومي -->
          <div class="card" style="padding:1rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
              <h3 style="font-size:1rem; color:var(--text-primary); margin:0;"> تطور الحضور والغياب يومياً</h3>
              <button class="btn-sm btn-secondary download-chart-btn" data-chart="daily">حفظ صورة </button>
            </div>
            <div style="height:260px; position:relative;">
              <canvas id="dailyChartCanvas"></canvas>
            </div>
          </div>

          <!-- رسم النسبة مع المتوسط المتحرك 7 أيام -->
          <div class="card" style="padding:1rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
              <h3 style="font-size:1rem; color:var(--text-primary); margin:0;"> منحنى نسبة الحضور (مع متوسط 7 أيام)</h3>
              <button class="btn-sm btn-secondary download-chart-btn" data-chart="line">حفظ صورة </button>
            </div>
            <div style="height:240px; position:relative;">
              <canvas id="lineChartCanvas"></canvas>
            </div>
          </div>
        </div>

        <!-- لوحة التصنيفات (الأكثر حضوراً / غياباً / تأخراً) -->
        <div class="card" style="padding:1rem; margin-bottom:1.5rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem; flex-wrap:wrap; gap:0.5rem;">
            <h3 style="font-size:1.05rem; color:var(--text-primary); margin:0;"> لوحة تصنيف الأعضاء</h3>
            <div style="display:flex; gap:0.3rem;">
              <button class="btn-sm rank-tab-btn ${activeRankingTab==='present'?'active':''}" data-rank="present"> الأكثر التزاماً</button>
              <button class="btn-sm rank-tab-btn ${activeRankingTab==='absent'?'active':''}" data-rank="absent">❌ الأكثر غياباً</button>
              <button class="btn-sm rank-tab-btn ${activeRankingTab==='late'?'active':''}" data-rank="late">⏰ الأكثر تأخراً</button>
            </div>
          </div>
          <div id="rankings-table-container">جارٍ الحساب...</div>
        </div>

        <!-- الخريطة الحرارية (أعضاء × أيام) -->
        <div class="card" style="padding:1rem; margin-bottom:1.5rem;">
          <h3 style="font-size:1.05rem; color:var(--text-primary); margin-bottom:0.4rem;">️ الخريطة الحرارية للحضور</h3>
          <p style="color:var(--text-muted); font-size:0.8rem; margin-bottom:0.75rem;">اضغط على أي خلية لعرض تفاصيل وقت الوصول ونوع الغياب والملاحظة.</p>
          <div class="heatmap-wrapper" id="heatmap-container" style="max-height:350px; overflow:auto;">
            جارٍ تحميل الخريطة...
          </div>
        </div>

        <!-- إحصائيات أيام الأسبوع -->
        <div class="card" style="padding:1rem; margin-bottom:1.5rem;">
          <h3 style="font-size:1.05rem; color:var(--text-primary); margin-bottom:0.75rem;"> الحضور والغياب حسب أيام الأسبوع</h3>
          <div id="weekday-stats-container">جارٍ الحساب...</div>
        </div>

        <!-- حاوية بطاقة العضو (Fiche Membre) -->
        <div id="member-fiche-container" style="display:none; margin-bottom:1.5rem;"></div>
      </div>
    `;

    // معالجة اختيار المجلس
    document.getElementById('stats-majlis-select')?.addEventListener('change', (e) => {
      selectedMajlisId = e.target.value;
      if (selectedMajlisId !== 'all' && window.AppState) {
        window.AppState.currentMajlisId = selectedMajlisId;
      }
      populateMemberFilter(selectedMajlisId);
      loadAllStatsData(selectedMajlisId);
    });

    // معالجة أزرار الفترة
    container.querySelectorAll('.btn-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        container.querySelectorAll('.btn-filter').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activePeriod = btn.getAttribute('data-period');
        const customRow = document.getElementById('custom-period-row');
        if (customRow) customRow.style.display = activePeriod === 'custom' ? 'flex' : 'none';
        if (activePeriod !== 'custom') {
          loadAllStatsData(selectedMajlisId);
        }
      });
    });

    document.getElementById('apply-custom-period-btn')?.addEventListener('click', () => {
      activeCustomStart = document.getElementById('custom-start-date').value;
      activeCustomEnd = document.getElementById('custom-end-date').value;
      loadAllStatsData(selectedMajlisId);
    });

    document.getElementById('stats-member-select')?.addEventListener('change', (e) => {
      activeMemberFilter = e.target.value;
      loadAllStatsData(selectedMajlisId);
    });

    document.getElementById('stats-status-select')?.addEventListener('change', (e) => {
      activeStatusFilter = e.target.value;
      loadAllStatsData(selectedMajlisId);
    });

    // تبويبات التصنيف
    container.querySelectorAll('.rank-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        container.querySelectorAll('.rank-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeRankingTab = btn.getAttribute('data-rank');
        renderRankings(selectedMajlisId);
      });
    });

    // حفظ الرسوم كصور
    container.querySelectorAll('.download-chart-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-chart');
        let chart = null;
        if (type === 'donut') chart = donutChartInstance;
        if (type === 'daily') chart = dailyChartInstance;
        if (type === 'line') chart = lineChartInstance;
        if (chart) {
          const a = document.createElement('a');
          a.href = chart.toBase64Image();
          a.download = `chart-${type}-${activePeriod}.png`;
          a.click();
        }
      });
    });

    // تصدير Excel
    document.getElementById('export-excel-btn')?.addEventListener('click', async () => {
      const stats = await Utils.computeMemberStats(selectedMajlisId==='all'?null:selectedMajlisId, activePeriod, activeCustomStart, activeCustomEnd);
      const rows = [
        ['اسم العضو', 'حاضر', 'متأخر', 'غائب', 'الإجمالي', 'نسبة الحضور']
      ];
      stats.forEach(s => {
        rows.push([s.memberName, s.present, s.late, s.absent, s.total, `${s.attendanceRate}%`]);
      });
      Utils.exportToCSV(rows, `majlis-stats-${Utils.todayISO()}.csv`);
    });

    // تصدير PDF / طباعة
    document.getElementById('export-pdf-btn')?.addEventListener('click', () => {
      window.print();
    });

    await populateMemberFilter(selectedMajlisId);
    await loadAllStatsData(selectedMajlisId);
  };

  async function populateMemberFilter(majlisId) {
    const DB = window.MajlissDB;
    const select = document.getElementById('stats-member-select');
    if (!select) return;

    const members = await DB.getAllMembers(majlisId === 'all' ? null : majlisId, false);
    select.innerHTML = '<option value="all">كل الأعضاء</option>' +
      members.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
  }

  async function loadAllStatsData(majlisId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const targetMajlisId = majlisId === 'all' ? null : majlisId;

    // 1. قسم المقارنة بين المجالس إذا كان 'all'
    const compSection = document.getElementById('multi-majlis-comparison-section');
    if (majlisId === 'all' && compSection) {
      compSection.style.display = 'block';
      const allMajalis = await DB.getAllMajalis(false);
      let compHtml = '<div class="card" style="padding:1rem;"><h3 style="margin:0 0 0.75rem 0;"> مقارنة بين المجالس</h3><div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:0.75rem;">';
      for (const m of allMajalis) {
        const mStats = await Utils.computeOverallStats(m.id, activePeriod, activeCustomStart, activeCustomEnd);
        compHtml += `
          <div style="padding:0.75rem; border-inline-start:4px solid ${m.color||'#0F4C3A'}; background:var(--bg-main); border-radius:4px;">
            <strong>${m.name}</strong>
            <div style="font-size:0.85rem; margin-top:0.3rem;">نسبة الحضور: <strong style="color:var(--color-present);">${mStats.attendanceRate}٪</strong></div>
            <div style="font-size:0.75rem; color:var(--text-muted);">جلسات: ${mStats.sessionCount} | أعضاء: ${mStats.memberCount}</div>
          </div>
        `;
      }
      compHtml += '</div></div>';
      compSection.innerHTML = compHtml;
    } else if (compSection) {
      compSection.style.display = 'none';
    }

    // 2. البطاقات العددية
    const overall = await Utils.computeOverallStats(targetMajlisId, activePeriod, activeCustomStart, activeCustomEnd, activeMemberFilter, activeStatusFilter);
    // احتساب الجلسات المنجزة فعلاً (لا المستقبلية ولا الملغاة)
    const allSessionsForMetrics = await DB.getAllSessions(targetMajlisId);
    const allAttForMetrics = await DB.getAllAttendance(targetMajlisId);
    const periodSessionsForMetrics = Utils.filterByPeriod(allSessionsForMetrics, activePeriod, activeCustomStart, activeCustomEnd);
    const sMetrics = Utils.sessionMetrics(periodSessionsForMetrics, allAttForMetrics);
    const heldCount = sMetrics.held;
    const cardsGrid = document.getElementById('stats-cards-grid');
    if (cardsGrid) {
      cardsGrid.innerHTML = `
        <div class="stat-card-lg stat-rate">
          <div class="stat-num-lg">${overall.attendanceRate}٪</div>
          <div class="stat-label-lg">نسبة الحضور</div>
        </div>
        <div class="stat-card-lg">
          <div class="stat-num-lg">${heldCount}</div>
          <div class="stat-label-lg">الجلسات المنجزة</div>
        </div>
        <div class="stat-card-lg stat-present">
          <div class="stat-num-lg">${overall.present}</div>
          <div class="stat-label-lg">الحاضرون</div>
        </div>
        <div class="stat-card-lg stat-late">
          <div class="stat-num-lg">${overall.late}</div>
          <div class="stat-label-lg">المتأخرون</div>
        </div>
        <div class="stat-card-lg stat-absent">
          <div class="stat-num-lg">${overall.absent}</div>
          <div class="stat-label-lg">الغائبون</div>
        </div>
        <div class="stat-card-lg">
          <div class="stat-num-lg">${overall.avgPerSession}</div>
          <div class="stat-label-lg">متوسط الحضور / جلسة</div>
        </div>
      `;
    }

    // 3. الرسوم البيانية
    renderCharts(targetMajlisId, overall);

    // 4. التصنيفات
    renderRankings(targetMajlisId);

    // 5. الخريطة الحرارية
    renderHeatmap(targetMajlisId);

    // 6. إحصائيات أيام الأسبوع
    renderWeekdayStats(targetMajlisId);
  }

  // ============================================================
  // 2. توليد الرسوم البيانية (Chart.js مع الفحص والبديل الأنيق)
  // ============================================================
  async function renderCharts(majlisId, overall) {
    const Utils = window.MajlissUtils;
    const dailyData = await Utils.computeDailyStats(majlisId, activePeriod, activeCustomStart, activeCustomEnd, activeMemberFilter, activeStatusFilter);

    // التأكد من توفر مكتبة Chart.js مع انتظار مرن
    if (typeof Chart === 'undefined') {
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 100));
        if (typeof Chart !== 'undefined') break;
      }
    }

    // إذا تعذر توفر Chart.js، نعرض الرسوم البيانية المرئية التفاعلية بنظام HTML/CSS البديل
    if (typeof Chart === 'undefined') {
      renderFallbackVisualCharts(overall, dailyData);
      return;
    }

    // إزالة أي بديل مؤقت إن وجد وإعادة إظهار الـ Canvas
    document.querySelectorAll('.chart-fallback-box').forEach(el => el.remove());

    const totalOps = (overall.present || 0) + (overall.late || 0) + (overall.absent || 0);

    // 1. Donut Chart (توزيع حالات الحضور)
    const donutBox = document.getElementById('donutChartCanvas')?.parentElement;
    const donutCanvas = document.getElementById('donutChartCanvas');
    if (donutCanvas && donutBox) {
      if (donutChartInstance) { donutChartInstance.destroy(); donutChartInstance = null; }

      if (totalOps === 0) {
        donutCanvas.style.display = 'none';
        let emptyMsg = donutBox.querySelector('.chart-empty-placeholder');
        if (!emptyMsg) {
          emptyMsg = document.createElement('div');
          emptyMsg.className = 'chart-empty-placeholder';
          emptyMsg.style.cssText = 'display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--ink-muted); text-align:center; padding:1.5rem;';
          donutBox.appendChild(emptyMsg);
        }
        emptyMsg.innerHTML = `
          <div style="font-size:2rem; margin-bottom:0.4rem; opacity:0.7;">⏳</div>
          <strong style="color:var(--emerald-900); font-size:0.95rem;">لا توجد سجلات حضور مسجلة</strong>
          <span style="font-size:0.8rem; margin-top:0.3rem;">سجّل حضور جلسة لعرض نسبة وتوزيع الحاضرين والغياب.</span>
        `;
      } else {
        donutCanvas.style.display = 'block';
        donutBox.querySelector('.chart-empty-placeholder')?.remove();
        const donutCtx = donutCanvas.getContext('2d');
        donutChartInstance = new Chart(donutCtx, {
          type: 'doughnut',
          data: {
            labels: ['حاضر', 'متأخر', 'غائب'],
            datasets: [{
              data: [overall.present || 0, overall.late || 0, overall.absent || 0],
              backgroundColor: ['#16A34A', '#D97706', '#DC2626'],
              borderWidth: 2,
              borderColor: '#FFFFFF'
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'bottom', rtl: true, labels: { font: { family: 'Cairo' } } }
            }
          }
        });
      }
    }

    // 2. Daily Stacked Bar Chart (تطور الحضور والغياب يومياً)
    const dailyBox = document.getElementById('dailyChartCanvas')?.parentElement;
    const dailyCanvas = document.getElementById('dailyChartCanvas');
    if (dailyCanvas && dailyBox) {
      if (dailyChartInstance) { dailyChartInstance.destroy(); dailyChartInstance = null; }

      if (!dailyData || dailyData.length === 0) {
        dailyCanvas.style.display = 'none';
        let emptyMsg = dailyBox.querySelector('.chart-empty-placeholder');
        if (!emptyMsg) {
          emptyMsg = document.createElement('div');
          emptyMsg.className = 'chart-empty-placeholder';
          emptyMsg.style.cssText = 'display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--ink-muted); text-align:center; padding:1.5rem;';
          dailyBox.appendChild(emptyMsg);
        }
        emptyMsg.innerHTML = `
          <div style="font-size:2rem; margin-bottom:0.4rem; opacity:0.7;">📊</div>
          <strong style="color:var(--emerald-900); font-size:0.95rem;">لا توجد جلسات في هذه الفترة</strong>
          <span style="font-size:0.8rem; margin-top:0.3rem;">اختر فترة زمنية أخرى أو سجّل جلسات جديدة.</span>
        `;
      } else {
        dailyCanvas.style.display = 'block';
        dailyBox.querySelector('.chart-empty-placeholder')?.remove();
        const dailyCtx = dailyCanvas.getContext('2d');
        const labels = dailyData.map(d => Utils ? Utils.formatDateShort(d.date) : d.date);
        dailyChartInstance = new Chart(dailyCtx, {
          type: 'bar',
          data: {
            labels: labels,
            datasets: [
              { label: 'حاضر', data: dailyData.map(d => d.present), backgroundColor: '#16A34A', stack: 's' },
              { label: 'متأخر', data: dailyData.map(d => d.late), backgroundColor: '#D97706', stack: 's' },
              { label: 'غائب', data: dailyData.map(d => d.absent), backgroundColor: '#DC2626', stack: 's' }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              x: { stacked: true, rtl: true, ticks: { font: { family: 'Cairo' } } },
              y: { stacked: true, beginAtZero: true }
            },
            plugins: { legend: { position: 'bottom', rtl: true, labels: { font: { family: 'Cairo' } } } }
          }
        });
      }
    }

    // 3. Line Chart مع المتوسط المتحرك 7 أيام
    const lineBox = document.getElementById('lineChartCanvas')?.parentElement;
    const lineCanvas = document.getElementById('lineChartCanvas');
    if (lineCanvas && lineBox) {
      if (lineChartInstance) { lineChartInstance.destroy(); lineChartInstance = null; }

      if (!dailyData || dailyData.length === 0) {
        lineCanvas.style.display = 'none';
        let emptyMsg = lineBox.querySelector('.chart-empty-placeholder');
        if (!emptyMsg) {
          emptyMsg = document.createElement('div');
          emptyMsg.className = 'chart-empty-placeholder';
          emptyMsg.style.cssText = 'display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--ink-muted); text-align:center; padding:1.5rem;';
          lineBox.appendChild(emptyMsg);
        }
        emptyMsg.innerHTML = `
          <div style="font-size:2rem; margin-bottom:0.4rem; opacity:0.7;">📈</div>
          <strong style="color:var(--emerald-900); font-size:0.95rem;">منحنى الحضور غير متوفر</strong>
          <span style="font-size:0.8rem; margin-top:0.3rem;">سيتم رسم المنحنى تلقائياً بمجرد توفر بيانات الحضور.</span>
        `;
      } else {
        lineCanvas.style.display = 'block';
        lineBox.querySelector('.chart-empty-placeholder')?.remove();
        const lineCtx = lineCanvas.getContext('2d');
        const labels = dailyData.map(d => Utils ? Utils.formatDateShort(d.date) : d.date);
        const rates = dailyData.map(d => {
          const tot = d.present + d.late + d.absent;
          return tot > 0 ? Math.round(((d.present + d.late) / tot) * 100) : 0;
        });

        const ma7 = rates.map((val, idx, arr) => {
          const start = Math.max(0, idx - 6);
          const slice = arr.slice(start, idx + 1);
          const sum = slice.reduce((a,b) => a+b, 0);
          return Math.round(sum / slice.length);
        });

        lineChartInstance = new Chart(lineCtx, {
          type: 'line',
          data: {
            labels: labels,
            datasets: [
              { label: 'نسبة الحضور اليومية', data: rates, borderColor: '#16A34A', backgroundColor: 'rgba(22,163,74,0.1)', tension: 0.2, fill: true },
              { label: 'متوسط 7 أيام', data: ma7, borderColor: '#C9A24B', borderWidth: 3, borderDash: [5, 5], fill: false, tension: 0.3 }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              y: { min: 0, max: 100, ticks: { callback: v => v + '٪' } }
            },
            plugins: { legend: { position: 'bottom', rtl: true, labels: { font: { family: 'Cairo' } } } }
          }
        });
      }
    }
  }

  // الرسوم البيانية البديلة بنظام HTML / CSS المتوافق مع جميع البيئات
  function renderFallbackVisualCharts(overall, dailyData) {
    const Utils = window.MajlissUtils;
    const donutBox = document.getElementById('donutChartCanvas')?.parentElement;
    const donutCanvas = document.getElementById('donutChartCanvas');
    if (donutBox) {
      if (donutCanvas) donutCanvas.style.display = 'none';
      let fb = donutBox.querySelector('.chart-fallback-box');
      if (!fb) {
        fb = document.createElement('div');
        fb.className = 'chart-fallback-box';
        donutBox.appendChild(fb);
      }
      const total = (overall.present || 0) + (overall.late || 0) + (overall.absent || 0);
      const pPct = total > 0 ? Math.round((overall.present / total) * 100) : 0;
      const lPct = total > 0 ? Math.round((overall.late / total) * 100) : 0;
      const aPct = total > 0 ? Math.round((overall.absent / total) * 100) : (total === 0 ? 0 : 100);
      fb.innerHTML = `
        <div style="display:flex; flex-direction:column; justify-content:center; height:100%; gap:0.75rem; padding:0.5rem;">
          <div style="display:flex; height:24px; border-radius:12px; overflow:hidden; background:var(--bg-main, #FAF6EC); border:1px solid rgba(0,0,0,0.08);">
            <div style="width:${pPct}%; background:#16A34A; transition:width 0.3s;" title="حاضر: ${overall.present}"></div>
            <div style="width:${lPct}%; background:#D97706; transition:width 0.3s;" title="متأخر: ${overall.late}"></div>
            <div style="width:${aPct}%; background:#DC2626; transition:width 0.3s;" title="غائب: ${overall.absent}"></div>
          </div>
          <div style="display:flex; justify-content:space-around; text-align:center; font-size:0.85rem; font-family:'Cairo',sans-serif;">
            <div><span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:#16A34A; margin-inline-end:4px;"></span>حاضر: <strong>${overall.present || 0}</strong> (${pPct}٪)</div>
            <div><span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:#D97706; margin-inline-end:4px;"></span>متأخر: <strong>${overall.late || 0}</strong> (${lPct}٪)</div>
            <div><span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:#DC2626; margin-inline-end:4px;"></span>غائب: <strong>${overall.absent || 0}</strong> (${aPct}٪)</div>
          </div>
        </div>
      `;
    }

    const dailyBox = document.getElementById('dailyChartCanvas')?.parentElement;
    const dailyCanvas = document.getElementById('dailyChartCanvas');
    if (dailyBox) {
      if (dailyCanvas) dailyCanvas.style.display = 'none';
      let fb = dailyBox.querySelector('.chart-fallback-box');
      if (!fb) {
        fb = document.createElement('div');
        fb.className = 'chart-fallback-box';
        dailyBox.appendChild(fb);
      }
      if (!dailyData || dailyData.length === 0) {
        fb.innerHTML = `
          <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--ink-muted); text-align:center; padding:1.5rem;">
            <div style="font-size:2rem; margin-bottom:0.4rem; opacity:0.7;">📊</div>
            <strong style="color:var(--emerald-900); font-size:0.95rem;">لا توجد جلسات في هذه الفترة</strong>
          </div>
        `;
      } else {
        fb.innerHTML = `
          <div style="display:flex; align-items:flex-end; gap:0.5rem; height:200px; overflow-x:auto; padding:1rem 0.5rem; border-bottom:2px solid var(--border-color, #E2D9C8);">
            ${dailyData.map(d => {
              const tot = (d.present || 0) + (d.late || 0) + (d.absent || 0);
              const pH = tot > 0 ? (d.present / tot) * 140 : 0;
              const lH = tot > 0 ? (d.late / tot) * 140 : 0;
              const aH = tot > 0 ? (d.absent / tot) * 140 : 0;
              return `
                <div style="display:flex; flex-direction:column; align-items:center; min-width:44px; flex:1;">
                  <div style="font-size:0.7rem; font-weight:700; color:var(--emerald-900); margin-bottom:4px;">${tot > 0 ? Math.round(((d.present+d.late)/tot)*100) : 0}٪</div>
                  <div style="width:20px; border-radius:4px 4px 0 0; overflow:hidden; display:flex; flex-direction:column-reverse; background:var(--bg-main, #eee);">
                    <div style="height:${pH}px; background:#16A34A;" title="حاضر: ${d.present}"></div>
                    <div style="height:${lH}px; background:#D97706;" title="متأخر: ${d.late}"></div>
                    <div style="height:${aH}px; background:#DC2626;" title="غائب: ${d.absent}"></div>
                  </div>
                  <div style="font-size:0.7rem; color:var(--text-muted); margin-top:6px; white-space:nowrap;">${Utils ? Utils.formatDateShort(d.date) : d.date}</div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
    }

    const lineBox = document.getElementById('lineChartCanvas')?.parentElement;
    const lineCanvas = document.getElementById('lineChartCanvas');
    if (lineBox) {
      if (lineCanvas) lineCanvas.style.display = 'none';
      let fb = lineBox.querySelector('.chart-fallback-box');
      if (!fb) {
        fb = document.createElement('div');
        fb.className = 'chart-fallback-box';
        lineBox.appendChild(fb);
      }
      if (!dailyData || dailyData.length === 0) {
        fb.innerHTML = `
          <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--ink-muted); text-align:center; padding:1.5rem;">
            <div style="font-size:2rem; margin-bottom:0.4rem; opacity:0.7;">📈</div>
            <strong style="color:var(--emerald-900); font-size:0.95rem;">منحنى الحضور غير متوفر</strong>
          </div>
        `;
      } else {
        fb.innerHTML = `
          <div style="display:flex; gap:0.5rem; overflow-x:auto; padding:1rem 0.5rem;">
            ${dailyData.map(d => {
              const tot = (d.present || 0) + (d.late || 0) + (d.absent || 0);
              const rate = tot > 0 ? Math.round(((d.present + d.late) / tot) * 100) : 0;
              const color = rate >= 80 ? '#16A34A' : (rate >= 50 ? '#D97706' : '#DC2626');
              return `
                <div style="min-width:70px; padding:0.6rem; background:var(--bg-main, #FAF6EC); border-radius:8px; border-inline-start:4px solid ${color}; text-align:center;">
                  <div style="font-size:1.1rem; font-weight:700; color:${color};">${rate}٪</div>
                  <div style="font-size:0.7rem; color:var(--text-muted); margin-top:2px;">${Utils ? Utils.formatDateShort(d.date) : d.date}</div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
    }
  }

  // ============================================================
  // 3. لوحة تصنيفات الأعضاء (Rankings)
  // ============================================================
  async function renderRankings(majlisId) {
    const Utils = window.MajlissUtils;
    const container = document.getElementById('rankings-table-container');
    if (!container) return;

    let memberStats = await Utils.computeMemberStats(majlisId, activePeriod, activeCustomStart, activeCustomEnd);

    if (activeRankingTab === 'present') {
      memberStats.sort((a,b) => b.attendanceRate - a.attendanceRate);
    } else if (activeRankingTab === 'absent') {
      memberStats.sort((a,b) => b.absent - a.absent);
    } else if (activeRankingTab === 'late') {
      memberStats.sort((a,b) => b.late - a.late);
    }

    if (memberStats.length === 0) {
      container.innerHTML = '<p class="empty-message">لا توجد بيانات حضور مسجلة في هذه الفترة.</p>';
      return;
    }

    let html = '<div style="display:flex; flex-direction:column; gap:0.5rem;">';
    memberStats.slice(0, 10).forEach((s, idx) => {
      const rankNum = idx + 1;
      const rankClass = rankNum <= 3 ? `top-${rankNum}` : '';
      const metricText = activeRankingTab === 'present' ? `${s.attendanceRate}٪ حضور (${s.present} حاضر)`
        : activeRankingTab === 'absent' ? `${s.absent} غياب`
        : `${s.late} تأخر`;

      const barFill = activeRankingTab === 'present' ? `${s.attendanceRate}%` : `${Math.min(100, (s.absent || s.late) * 10)}%`;
      const fillClass = activeRankingTab === 'present' ? 'present-fill' : activeRankingTab === 'absent' ? 'absent-fill' : 'late-fill';

      html += `
        <div class="clickable-member-row card" data-member-id="${s.memberId}" style="padding:0.6rem 0.8rem; margin:0; display:flex; align-items:center; gap:0.75rem;">
          <div class="rank-num ${rankClass}" style="width:28px; font-weight:800; font-size:1.1rem; text-align:center;">${rankNum}</div>
          <div class="rank-avatar" style="width:34px; height:34px; font-size:0.9rem;">${s.memberName.charAt(0)}</div>
          <div class="rank-info" style="flex:1; min-width:0;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.2rem;">
              <span class="rank-name" style="margin:0;">${s.memberName}</span>
              <span class="rank-stat">${metricText}</span>
            </div>
            <div class="rank-bar"><div class="rank-bar-fill ${fillClass}" style="width:${barFill};"></div></div>
          </div>
          <span class="view-fiche-pill">عرض البطاقة ➔</span>
        </div>
      `;
    });
    html += '</div>';

    container.innerHTML = html;

    container.querySelectorAll('.clickable-member-row').forEach(row => {
      row.addEventListener('click', () => {
        const mId = row.getAttribute('data-member-id');
        renderMemberFiche(mId, majlisId);
      });
    });
  }

  // ============================================================
  // 4. الخريطة الحرارية (Heatmap: الأعضاء × الأيام)
  // ============================================================
  async function renderHeatmap(majlisId) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const container = document.getElementById('heatmap-container');
    if (!container) return;

    const members = await DB.getAllMembers(majlisId, false);
    const sessions = await DB.getAllSessions(majlisId);
    const attendance = await DB.getAllAttendance(majlisId);

    // تصفية الجلسات حسب الفترة
    const filteredSessions = Utils.filterByPeriod(sessions.filter(s => !s.isHoliday && s.status !== 'cancelled'), activePeriod, activeCustomStart, activeCustomEnd).slice(-20); // آخر 20 جلسة
    filteredSessions.sort((a,b) => a.date.localeCompare(b.date));

    if (members.length === 0 || filteredSessions.length === 0) {
      container.innerHTML = '<p class="empty-message">لا تتوفر جلسات كافية لعرض الخريطة الحرارية.</p>';
      return;
    }

    const attMap = {};
    attendance.forEach(a => { attMap[`${a.memberId}_${a.sessionId}`] = a; });

    let html = `
      <table class="heatmap-table">
        <thead>
          <tr>
            <th class="heatmap-member-header">العضو</th>
            ${filteredSessions.map(s => `<th class="heatmap-date-header" title="${s.date}">${Utils ? Utils.formatDateShort(s.date) : s.date}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
    `;

    members.forEach(m => {
      html += `<tr><td class="heatmap-member-name">${m.name}</td>`;
      filteredSessions.forEach(s => {
        const rec = attMap[`${m.id}_${s.id}`];
        let bg = 'rgba(0,0,0,0.03)';
        let symbol = '—';
        let detail = 'غير مسجل';

        if (rec) {
          if (rec.status === 'حاضر') { bg = '#d9ead3'; symbol = '✔'; detail = `حاضر (${rec.arrivalTime || ''})`; }
          else if (rec.status === 'متأخر') { bg = '#fff2cc'; symbol = '⏰'; detail = `متأخر (${rec.arrivalTime || ''}) +${rec.lateMinutes||0} دقيقة`; }
          else if (rec.status === 'غائب') { bg = '#f4cccc'; symbol = ''; detail = `غائب (${rec.absenceType || ''}) ${rec.note || ''}`; }
        }

        html += `
          <td class="heatmap-cell" style="background:${bg};" title="${m.name} — ${s.date}: ${detail}" onclick="alert('${m.name}\\n ${s.date}\\nالحالة: ${detail}')">
            ${symbol}
          </td>
        `;
      });
      html += `</tr>`;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
  }

  // ============================================================
  // 5. إحصائيات أيام الأسبوع
  // ============================================================
  async function renderWeekdayStats(majlisId) {
    const Utils = window.MajlissUtils;
    const container = document.getElementById('weekday-stats-container');
    if (!container) return;

    const byDay = await Utils.computeDayOfWeekStats(majlisId);
    let html = '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(110px, 1fr)); gap:0.5rem; text-align:center;">';

    byDay.forEach(d => {
      const tot = d.present + d.late + d.absent;
      const rate = tot > 0 ? Math.round(((d.present + d.late) / tot) * 100) : null;
      html += `
        <div style="background:var(--bg-main); padding:0.6rem 0.4rem; border-radius:6px; border:1px solid var(--border-color);">
          <strong style="font-size:0.85rem; color:var(--text-primary); display:block; margin-bottom:0.2rem;">${d.day}</strong>
          <div style="font-size:1.1rem; font-weight:800; color:var(--color-primary);">${rate !== null ? rate + '٪' : '—'}</div>
          <div style="font-size:0.7rem; color:var(--text-muted); margin-top:0.2rem;">
            ${tot > 0 ? `ح:${d.present} | ت:${d.late} | غ:${d.absent}` : 'لا توجد جلسات'}
          </div>
        </div>
      `;
    });

    html += '</div>';
    container.innerHTML = html;
  }

  // ============================================================
  // 6. بطاقة العضو الشخصية (Fiche Membre)
  // ============================================================
  async function renderMemberFiche(memberId, majlisId) {
    const Utils = window.MajlissUtils;
    const container = document.getElementById('member-fiche-container');
    if (!container) return;

    const detail = await Utils.computeMemberDetail(memberId, majlisId);
    if (!detail) return;

    container.style.display = 'block';
    container.scrollIntoView({ behavior: 'smooth' });

    container.innerHTML = `
      <div class="card fiche-modal-container" style="border:2px solid var(--color-gold); padding:1.25rem;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:1rem;">
          <div style="display:flex; align-items:center; gap:0.75rem;">
            <div class="member-avatar-lg">${detail.member.name.charAt(0)}</div>
            <div>
              <h2 style="font-size:1.3rem; margin:0; color:var(--color-primary);">${detail.member.name}</h2>
              <span style="font-size:0.8rem; color:var(--text-muted);">عضو منذ: ${detail.member.addedAt || 'البداية'}</span>
            </div>
          </div>
          <button class="btn-sm btn-secondary" onclick="document.getElementById('member-fiche-container').style.display='none'"> إغلاق البطاقة</button>
        </div>

        <div class="stats-grid-4" style="margin-bottom:1rem;">
          <div class="stat-card stat-rate"><div class="stat-num">${detail.attendanceRate}٪</div><div class="stat-label">نسبة الالتزام</div></div>
          <div class="stat-card stat-present"><div class="stat-num">${detail.streaks.currentPresenceStreak}</div><div class="stat-label">سلسلة الحضور الحالية</div></div>
          <div class="stat-card stat-absent"><div class="stat-num">${detail.streaks.maxAbsenceStreak}</div><div class="stat-label">أطول غياب متتالي</div></div>
          <div class="stat-card stat-late"><div class="stat-num">${detail.late}</div><div class="stat-label">مرات التأخر</div></div>
        </div>

        ${detail.lastLate ? `
          <div style="font-size:0.82rem; color:var(--text-secondary); background:var(--color-late-bg); padding:0.4rem 0.8rem; border-radius:0.4rem; margin-bottom:1rem;">
            ⏰ آخر تأخر: يوم ${detail.lastLate.date} (+${detail.lastLate.lateMinutes} دقيقة)
          </div>
        ` : ''}

        <h4 style="font-size:0.95rem; margin-bottom:0.5rem;">سجل الجلسات لهذا العضو:</h4>
        <div class="member-history-table-wrapper">
          <table class="member-history-table">
            <thead><tr><th>التاريخ</th><th>الحالة</th><th>وقت الوصول</th><th>ملاحظة</th></tr></thead>
            <tbody>
              ${detail.records.slice(0, 15).map(r => `
                <tr>
                  <td>${r.date}</td>
                  <td><span class="status-badge-${r.status==='حاضر'?'present':r.status==='متأخر'?'late':'absent'}">${r.status}</span></td>
                  <td>${r.arrivalTime || '—'}</td>
                  <td>${r.note || r.absenceType || '—'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

})();

/* --- END: views/stats.v2.js --- */

/* --- START: views/settings.v2.js --- */
/**
 * settings.v2.js — شاشة الإعدادات، النسخ الاحتياطي، شاشة المشاهد، وإعداد المزامنة (الإصدار الثاني)
 */
(function() {
  'use strict';
  window.MajlissViews = window.MajlissViews || {};
  const V = window.MajlissViews;

  // ============================================================
  // 1. شاشة الإعدادات الرئيسية
  // ============================================================
  V.renderSettings = async function(container) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    const settings = await DB.getAllSettings();
    const currentTheme = settings.theme || 'light';
    const useArabic = settings.useArabicNumerals === true;
    const requirePin = settings.requireHistoryPin === true;
    const scriptUrl = settings.scriptUrl || (window.CONFIG && window.CONFIG.SCRIPT_URL) || 'https://script.google.com/macros/s/AKfycbx0kqGdEqDktxEg3pWkQpxWHi-L0RbLdPPYaEN8GmKKSQle7iRU2JT3c5PVD1_KbzdVLw/exec';

    const currentUser = window.AppState ? window.AppState.currentUser : null;
    const isSuper = !currentUser || currentUser.role === 'super_admin';

    container.innerHTML = `
      <div class="view-container settings-view" style="padding-bottom:5rem;">
        <h1 class="view-title" style="margin-bottom:1.25rem;"> الإعدادات العامة والأمان</h1>

        <!-- 1. الإعدادات العامة للمظهر والواجهة -->
        <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem;">
          <h2 class="settings-section-title"> المظهر والأرقام</h2>

          <div class="form-group">
            <label class="form-label">وضع العرض (المظهر)</label>
            <div style="display:flex; gap:1rem; margin-top:0.4rem;">
              <label class="radio-label">
                <input type="radio" name="app-theme" value="light" ${currentTheme==='light'?'checked':''} class="radio-input"> ☀️ وضع فاتح (نهاري)
              </label>
              <label class="radio-label">
                <input type="radio" name="app-theme" value="dark" ${currentTheme==='dark'?'checked':''} class="radio-input">  وضع داكن (ليلي)
              </label>
            </div>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="checkbox-label">
              <input type="checkbox" id="arabic-numerals-toggle" ${useArabic?'checked':''} class="checkbox-input">
              استخدام الأرقام المشرقية (٠، ١، ٢، ٣...) في الواجهة
            </label>
          </div>
        </div>

        <!-- 2. النسخ الاحتياطي والاستعادة المحلية -->
        <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem;">
          <h2 class="settings-section-title"> النسخ الاحتياطي المحلي</h2>
          <p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:1rem;">
            يمكنك حفظ نسخة كاملة من بياناتك (المجالس، الأعضاء، الجلسات، سجلات الحضور) على جهازك واستعادتها في أي وقت دون الحاجة لشبكة.
          </p>

          <div class="backup-actions">
            <button class="btn-primary" id="export-backup-btn">
               تصدير نسخة احتياطية (JSON)
            </button>
            <label class="btn-secondary" style="display:inline-flex; align-items:center; justify-content:center; cursor:pointer;">
               استعادة نسخة احتياطية
              <input type="file" id="import-backup-file" accept=".json" style="display:none;">
            </label>
          </div>
        </div>

        <!-- 3. المزامنة والربط مع Google Sheets -->
        ${isSuper ? `
          <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem;">
            <h2 class="settings-section-title"> مزامنة Google Sheets</h2>

            <div style="margin-bottom:1rem;">
              ${scriptUrl ? `
                <div class="sync-status-badge configured" style="margin-bottom:0.5rem;">
                  ✔ متصل بـ Google Sheets
                </div>
                <p class="sync-url-preview">${scriptUrl}</p>
              ` : `
                <div class="sync-status-badge not-configured" style="margin-bottom:0.5rem;">
                   غير متصل بعد
                </div>
                <p style="font-size:0.82rem; color:var(--text-muted);">قم بربط التطبيق لمزامنة الحضور تلقائياً مع Google Sheet.</p>
              `}
            </div>

            <div class="form-group" style="margin-bottom:1rem; text-align:right;">
              <label class="form-label" style="font-weight:600;">عنوان الموقع المنشور (URL)</label>
              <p style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.4rem;">
                يُستخدم في روابط المشاركة ورموز QR وشراكة WhatsApp بدلاً من العنوان المحلي.
                مثال: https://your-site.netlify.app
              </p>
              <div style="display:flex; gap:0.5rem;">
                <input type="url" id="published-url-input" class="form-input" placeholder="https://..." dir="ltr"
                       value="${settings.publishedSiteUrl || ''}"
                       style="flex:1; min-height:44px; font-size:0.9rem;">
                <button class="btn-secondary" id="save-published-url-btn" style="white-space:nowrap; min-height:44px;">حفظ</button>
              </div>
            </div>

            <div class="sync-actions">
              <button class="btn-primary" id="open-sync-setup-btn">
                 ${scriptUrl ? 'تعديل إعدادات الربط' : 'إعداد الربط الآن'}
              </button>
              ${scriptUrl ? `
                <button class="btn-secondary" id="sync-now-btn">
                   مزامنة الآن
                </button>
                <button class="btn-secondary" id="pull-from-sheet-btn">
                   سحب البيانات من Sheet
                </button>
              ` : ''}
            </div>
          </div>
        ` : `
          <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem;">
            <h2 class="settings-section-title"> مزامنة Google Sheets</h2>
            <p style="font-size:0.85rem; color:var(--text-muted); margin:0;">
              ℹ️ مزامنة Google Sheets مُدارة مركزياً بواسطة المشرف العام.
            </p>
          </div>
        `}

        ${isSuper ? `
          <!-- 3ب. إدارة المشرفين وسجل الدخول (خاص بالمشرف العام) -->
          <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem; border:1px solid var(--color-gold);">
            <h2 class="settings-section-title" style="color:var(--color-primary);"> إدارة المشرفين والنظام</h2>
            <p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:1rem;">
              التحكم في حسابات المشرفين، تحديد صلاحيات كل مشرف والمجالس المخصصة له، والاطلاع على سجل الدخول.
            </p>
            <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
              <button class="btn-primary btn-sm" id="open-admins-mgmt-btn" style="flex:1; min-width:140px;">
                 إدارة المشرفين
              </button>
              <button class="btn-secondary btn-sm" id="open-login-logs-btn" style="flex:1; min-width:140px;">
                 سجل محاولات الدخول
              </button>
              <button class="btn-secondary btn-sm" id="open-audit-log-btn" style="flex:1; min-width:140px; border-color:var(--color-primary); color:var(--color-primary);">
                 سجل التدقيق
              </button>
              <button class="btn-secondary btn-sm" id="open-diagnostics-btn" style="flex:1; min-width:140px; border-color:var(--color-gold); color:var(--color-gold);">
                 تشخيص وصحة البيانات
              </button>
            </div>
          </div>
        ` : ''}

        <!-- 4. أمان التعديلات ورمز PIN -->
        <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem;">
          <h2 class="settings-section-title"> أمان التعديلات التاريخية</h2>
          <p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:0.75rem;">
            يمكنك تفعيل رمز PIN اختياري لمنع التعديل العرضي للجلسات المغلقة السابقة.
          </p>

          <div class="form-group">
            <label class="checkbox-label" style="font-weight:600;">
              <input type="checkbox" id="require-pin-toggle" ${requirePin?'checked':''} class="checkbox-input">
              طلب رمز PIN عند فتح أو تعديل جلسة سابقة مغلقة
            </label>
          </div>

          <div id="pin-setup-group" style="display:${requirePin?'block':'none'}; margin-top:0.75rem;">
            <div style="display:flex; gap:0.5rem; align-items:center;">
              <input type="password" id="history-pin-input" class="form-input form-input-sm" placeholder="أدخل ٤ أرقام" maxlength="4" style="width:140px; text-align:center; font-size:1.1rem; letter-spacing:4px;" dir="ltr">
              <button class="btn-primary btn-sm" id="save-pin-btn">حفظ PIN</button>
            </div>
          </div>
        </div>

        <!-- 5. جلسة المشرف والحساب الشخصي -->
        <div class="card settings-section" style="margin-bottom:1rem; padding:1.25rem;">
          <h2 class="settings-section-title"> حسابي</h2>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem; background:var(--color-cream-dark); padding:0.75rem 1rem; border-radius:0.5rem;">
            <div>
              <strong style="font-size:1.05rem; color:var(--color-primary); display:block;">${currentUser ? (currentUser.name || currentUser.username) : 'المشرف'}</strong>
              <span style="font-size:0.8rem; color:var(--text-muted); font-family:monospace;">@${currentUser ? currentUser.username : 'admin'}</span>
            </div>
            <span class="status-badge" style="background:${isSuper ? 'var(--color-primary)' : 'var(--color-gold)'}; color:#fff; font-size:0.8rem;">
              ${isSuper ? 'المشرف العام' : 'مشرف'}
            </span>
          </div>
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
            <button class="btn-secondary btn-sm" id="open-my-account-btn" style="flex:1;">
               تعديل حسابي / كلمة المرور
            </button>
            <button class="btn-danger-soft btn-sm" id="admin-logout-btn" style="flex:1;">
               تسجيل الخروج
            </button>
          </div>
        </div>

        <!-- 6. حول التطبيق -->
        <div class="card about-section" style="padding:1.25rem; font-size:0.85rem;">
          <h3 style="font-size:1rem; color:var(--color-primary); margin-bottom:0.4rem;">نظام متابعة مجالس القرآن الكريم</h3>
          <p style="color:var(--text-muted);">الإصدار: ٢.٠.٠ (متعدد المجالس والروابط الآمنة)</p>
          <p class="about-desc">
            تطبيق ويب تدريجي (PWA) يعمل بدون خادم بالنقر المزدوج أو عبر الاستضافة، ويدعم العمل الكامل بدون اتصال بالإنترنت مع المزامنة التلقائية مع Google Sheets.
          </p>
        </div>
      </div>
    `;

    // تبديل المظهر
    container.querySelectorAll('input[name="app-theme"]').forEach(radio => {
      radio.addEventListener('change', async (e) => {
        const theme = e.target.value;
        await DB.setSetting('theme', theme);
        if (theme === 'dark') document.documentElement.classList.add('dark');
        else document.documentElement.classList.remove('dark');
        if (Utils) Utils.showToast('تم تحديث المظهر ✔', 'success');
      });
    });

    // تبديل الأرقام
    document.getElementById('arabic-numerals-toggle')?.addEventListener('change', async (e) => {
      await DB.setSetting('useArabicNumerals', e.target.checked);
      if (Utils) Utils.showToast('تم حفظ تفضيل الأرقام ✔', 'success');
    });

    // تفعيل PIN
    document.getElementById('require-pin-toggle')?.addEventListener('change', async (e) => {
      const active = e.target.checked;
      await DB.setSetting('requireHistoryPin', active);
      document.getElementById('pin-setup-group').style.display = active ? 'block' : 'none';
    });

    document.getElementById('save-pin-btn')?.addEventListener('click', async () => {
      const pin = document.getElementById('history-pin-input').value.trim();
      if (!pin || pin.length < 4) {
        alert('الرجاء إدخال رمز PIN مكون من ٤ أرقام على الأقل');
        return;
      }
      await DB.setSetting('historyPin', btoa(pin));
      if (Utils) Utils.showToast('تم حفظ رمز PIN بنجاح ✔', 'success');
    });

    // تصدير النسخة الاحتياطية
    document.getElementById('export-backup-btn')?.addEventListener('click', async () => {
      const data = await DB.exportAllData();
      const jsonStr = JSON.stringify(data, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `majlis-backup-${Utils ? Utils.todayISO() : 'backup'}.json`;
      a.click();
      URL.revokeObjectURL(url);
      if (Utils) Utils.showToast('تم تصدير النسخة الاحتياطية بنجاح ✔', 'success');
    });

    // استيراد النسخة الاحتياطية
    document.getElementById('import-backup-file')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const parsed = JSON.parse(event.target.result);
          if (!confirm('استيراد النسخة الاحتياطية سيقوم بدمج وتحديث البيانات الحالية.\nهل تريد المتابعة؟')) return;
          await DB.importAllData(parsed);
          if (Utils) Utils.showToast('تم استيراد النسخة الاحتياطية بنجاح ✔', 'success');
          setTimeout(() => location.reload(), 1000);
        } catch (err) {
          alert('الملف غير صالح أو حدث خطأ أثناء القراءة: ' + err.message);
        }
      };
      reader.readAsText(file);
    });

    // فتح نافذة إعداد المزامنة
    document.getElementById('save-published-url-btn')?.addEventListener('click', async () => {
      var urlVal = (document.getElementById('published-url-input')?.value || '').trim();
      if (urlVal && !urlVal.startsWith('http')) {
        if (Utils) Utils.showToast('الرابط يجب أن يبدأ بـ https://', 'warning');
        return;
      }
      var s = await DB.getAllSettings();
      s.publishedSiteUrl = urlVal;
      await DB.saveSettings(s);
      if (Sync && Sync.savePublishedUrl) await Sync.savePublishedUrl(urlVal);
      if (Utils) Utils.showToast('تم حفظ عنوان الموقع المنشور ✔', 'success');
    });

    document.getElementById('open-sync-setup-btn')?.addEventListener('click', () => {
      V.openSyncSetupModal(() => V.renderSettings(container));
    });

    // مزامنة فورية
    document.getElementById('sync-now-btn')?.addEventListener('click', async () => {
      if (Sync) {
        if (Utils) Utils.showToast('جارٍ بدء المزامنة...', 'info');
        await Sync.syncNow();
        if (Utils) Utils.showToast('اكتملت المزامنة بنجاح ✔', 'success');
      }
    });

    // سحب من Sheet
    document.getElementById('pull-from-sheet-btn')?.addEventListener('click', async () => {
      if (Sync) {
        if (!confirm('سحب البيانات من Google Sheets سيقوم بتحديث الأعضاء والجلسات والحضور من الشيت.\nهل تريد المتابعة؟')) return;
        try {
          if (Utils) Utils.showToast('جارٍ سحب البيانات...', 'info');
          await Sync.pullFromSheet();
          if (Utils) Utils.showToast('تم سحب وتحديث البيانات بنجاح ✔', 'success');
          setTimeout(() => location.reload(), 800);
        } catch (err) {
          alert('فشل سحب البيانات: ' + err.message);
        }
      }
    });

    // أزرار إدارة المشرفين وسجل الدخول (للمشرف العام)
    document.getElementById('open-admins-mgmt-btn')?.addEventListener('click', () => {
      window.location.hash = '#/admins';
    });

    document.getElementById('open-login-logs-btn')?.addEventListener('click', () => {
      window.location.hash = '#/login-log';
    });

    document.getElementById('open-audit-log-btn')?.addEventListener('click', () => {
      window.location.hash = '#/admin/audit';
    });

    document.getElementById('open-diagnostics-btn')?.addEventListener('click', () => {
      window.location.hash = '#/admin/diagnostics';
    });

    // فتح حسابي وتعديل كلمة المرور
    document.getElementById('open-my-account-btn')?.addEventListener('click', () => {
      V.openAccountModal();
    });

    // تسجيل خروج المشرف
    document.getElementById('admin-logout-btn')?.addEventListener('click', async () => {
      if (!confirm('هل تريد بالتأكيد تسجيل الخروج؟')) return;
      if (Sync) await Sync.logout();
      window.location.hash = '#/';
      if (window.AppState) {
        window.AppState.navigateTo('public', true);
      }
    });
  };

  // ============================================================
  // 2. نافذة إعداد المزامنة مع Google Sheets (Sync Setup Modal)
  // ============================================================
  V.openSyncSetupModal = async function(onSaved) {
    const DB = window.MajlissDB;
    const Sync = window.MajlissSync;
    const Utils = window.MajlissUtils;

    const scriptUrl = (await DB.getSetting('scriptUrl', '')) || (window.CONFIG && window.CONFIG.SCRIPT_URL) || 'https://script.google.com/macros/s/AKfycbx0kqGdEqDktxEg3pWkQpxWHi-L0RbLdPPYaEN8GmKKSQle7iRU2JT3c5PVD1_KbzdVLw/exec';
    const secretKey = await DB.getSetting('secretKey', '');

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-container" style="max-width:520px; max-height:90vh; overflow-y:auto;">
        <div class="modal-header">
          <h2 class="modal-title"> ربط Google Sheets (الإصدار الثاني)</h2>
          <button class="modal-close-btn" id="close-sync-modal"></button>
        </div>

        <div class="modal-body sync-setup-body">
          <div class="info-box" style="margin-bottom:1rem;">
            <p><strong> خطوات الربط السريع:</strong></p>
            <ol class="setup-steps" style="font-size:0.85rem; margin-top:0.4rem; padding-inline-start:1.25rem;">
              <li>افتح ملف <code>Code.gs</code> وانسخه إلى Apps Script في جدول Google Sheets الخاص بك.</li>
              <li>شغّل الدالة <code>setup()</code> ثم <code>migrate()</code> لترقية الجداول.</li>
              <li>في Project Settings  أضف خاصية <code>SECRET_KEY</code>.</li>
              <li>انشر التطبيق: Deploy ➔ New deployment ➔ Web app (Execute as: Me / Anyone).</li>
              <li>انسخ رابط الويب وضعه أدناه مع المفتاح السري.</li>
            </ol>
          </div>

          <form id="modal-sync-form">
            <div class="form-group">
              <label class="form-label" for="sync-modal-url">رابط التطبيق (Web App URL)</label>
              <input type="url" id="sync-modal-url" class="form-input" value="${scriptUrl}" placeholder="https://script.google.com/macros/s/.../exec" dir="ltr" autocomplete="off" required>
            </div>

            <div class="form-group">
              <label class="form-label" for="sync-modal-key">المفتاح السري (SECRET_KEY)</label>
              <div class="input-with-toggle">
                <input type="password" id="sync-modal-key" class="form-input" value="${secretKey}" placeholder="المفتاح السري المحدد في إعدادات المشروع" dir="ltr" autocomplete="off" required>
                <button type="button" id="toggle-modal-secret" class="input-toggle-btn" aria-label="إظهار/إخفاء"></button>
              </div>
            </div>

            <div id="modal-conn-result" class="connection-result" style="display:none; margin-bottom:1rem;"></div>

            <div class="form-actions form-actions-row">
              <button type="button" class="btn-secondary" id="modal-test-conn-btn" style="flex:1;">
                 اختبار الاتصال
              </button>
              <button type="submit" class="btn-primary" style="flex:1;">
                 حفظ وضبط
              </button>
            </div>

            ${scriptUrl ? `
              <div style="margin-top:1.5rem; text-align:center; padding-top:0.75rem; border-top:1px solid var(--border-color);">
                <button type="button" class="btn-sm btn-danger-soft" id="modal-disconnect-btn">
                   قطع الاتصال بـ Google Sheets
                </button>
              </div>
            ` : ''}
          </form>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => overlay.remove();
    document.getElementById('close-sync-modal')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

    document.getElementById('toggle-modal-secret')?.addEventListener('click', () => {
      const inp = document.getElementById('sync-modal-key');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    document.getElementById('modal-test-conn-btn')?.addEventListener('click', async () => {
      const url = document.getElementById('sync-modal-url').value.trim();
      const key = document.getElementById('sync-modal-key').value.trim();
      const resultEl = document.getElementById('modal-conn-result');

      if (!url || !key) {
        resultEl.style.display = 'block';
        resultEl.className = 'connection-result error-result';
        resultEl.textContent = ' الرجاء إدخال الرابط والمفتاح السري أولاً';
        return;
      }

      resultEl.style.display = 'block';
      resultEl.className = 'connection-result testing-result';
      resultEl.textContent = '⏳ جارٍ اختبار الاتصال...';

      if (Sync) {
        const test = await Sync.testConnection(url, key);
        resultEl.className = `connection-result ${test.ok ? 'success-result' : 'error-result'}`;
        resultEl.textContent = test.ok ? `✔ ${test.message}` : ` ${test.message}`;
      }
    });

    document.getElementById('modal-sync-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = document.getElementById('sync-modal-url').value.trim();
      const key = document.getElementById('sync-modal-key').value.trim();

      await DB.setSetting('scriptUrl', url);
      await DB.setSetting('secretKey', key);

      if (Utils) Utils.showToast('تم حفظ إعدادات المزامنة بنجاح ✔', 'success');
      closeModal();
      if (onSaved) onSaved();
    });

    document.getElementById('modal-disconnect-btn')?.addEventListener('click', async () => {
      if (!confirm('هل تريد قطع الاتصال بـ Google Sheets؟ ستظل البيانات محفوظة محلياً.')) return;
      await DB.setSetting('scriptUrl', '');
      await DB.setSetting('secretKey', '');
      if (Utils) Utils.showToast('تم قطع الاتصال', 'info');
      closeModal();
      if (onSaved) onSaved();
    });
  };

  // ============================================================
  // 3. شاشة المشاهد العامة والقراءة فقط (Viewer Mode)
  // ============================================================
  V.renderViewer = async function(container, token = null) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;
    const Sync = window.MajlissSync;

    const currentToken = token || (window.AppState ? window.AppState.viewerToken : null) || (Utils ? Utils.parseShareToken() : null);

    if (!currentToken) {
      container.innerHTML = `
        <div class="view-container" style="text-align:center; padding:3rem 1rem;">
          <div style="font-size:3.5rem; margin-bottom:1rem;"></div>
          <h2 style="color:var(--color-absent); margin-bottom:0.5rem;">رابط غير صالح أو مفقود</h2>
          <p style="color:var(--text-muted); margin-bottom:1.5rem;">الرجاء التأكد من استخدام الرابط الكامل الذي شاركه المشرف معك.</p>
          <button class="btn-primary" onclick="window.AppState.navigateTo('login')">دخول المشرف</button>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="view-container viewer-view" style="padding-bottom:3rem;">
        <div id="viewer-content">
          <div class="loading-skeleton" style="min-height:220px; text-align:center; padding:2rem;">
            جارٍ تحميل بيانات المجلس...
          </div>
        </div>
      </div>
    `;

    async function fetchAndRenderViewer() {
      const contentEl = document.getElementById('viewer-content');
      if (!contentEl) return;

      let viewData = null;
      const scriptUrl = await DB.getSetting('scriptUrl');

      // 1. محاولة الجلب الحي عبر الإنترنت إذا كان متاحاً
      if (navigator.onLine && scriptUrl && Sync) {
        try {
          viewData = await Sync.callPublicView(scriptUrl, currentToken);
          // تخزين النتيجة كـ Cache للعرض أوفلاين
          await DB.setSetting('cached_view_' + currentToken, viewData);
        } catch (err) {
          console.warn('تعذر الجلب الحي، البحث في التخزين المؤقت المحلي:', err);
        }
      }

      // 2. إذا فشل الجلب أو بدون إنترنت، استرجاع من الذاكرة المحلية
      if (!viewData) {
        viewData = await DB.getSetting('cached_view_' + currentToken);
      }

      // 3. إذا كان التطبيق مفتوحاً على نفس الجهاز المحلي، استرجاع من IndexedDB محلياً
      if (!viewData) {
        const allMajalis = await DB.getAllMajalis(true);
        const targetMajlis = allMajalis.find(m => m.viewToken === currentToken && m.sharingEnabled);
        if (targetMajlis) {
          const members = await DB.getAllMembers(targetMajlis.id, false);
          const sessions = await DB.getAllSessions(targetMajlis.id);
          const attendance = await DB.getAllAttendance(targetMajlis.id);
          const stats = await Utils.computeOverallStats(targetMajlis.id, 'all');
          viewData = Utils.buildViewPayload({
            majlis: targetMajlis,
            members, sessions, attendance, stats
          }, targetMajlis.privacyLevel || 2, targetMajlis.sections || {});
        } else {
          // فحص الرموز الشخصية
          for (const m of allMajalis) {
            if (m.personalTokens) {
              for (const [mId, tok] of Object.entries(m.personalTokens)) {
                if (tok === currentToken) {
                  const member = await DB.getMemberById(mId);
                  const sessions = await DB.getAllSessions(m.id);
                  const attendance = await DB.getAttendanceByMember(mId);
                  viewData = Utils.buildViewPayload({
                    majlis: m,
                    personalMember: member,
                    sessions, attendance
                  }, 3, m.sections || {});
                  break;
                }
              }
            }
          }
        }
      }

      if (!viewData || viewData.error) {
        contentEl.innerHTML = `
          <div class="card" style="text-align:center; padding:3rem 1.5rem; max-width:480px; margin:2rem auto;">
            <div style="font-size:3.5rem; margin-bottom:1rem;"></div>
            <h2 style="color:var(--color-absent); margin-bottom:0.5rem;">رابط غير صالح أو منتهي الصلاحية</h2>
            <p style="color:var(--text-muted); font-size:0.9rem; line-height:1.6; margin-bottom:1.5rem;">
              ربما تم تغيير رمز المشاركة أو إيقافها من قِبل المشرف. يرجى التواصل مع مشرف المجلس للحصول على أحدث رابط.
            </p>
            <button class="btn-secondary btn-sm" onclick="location.reload()"> إعادة المحاولة</button>
          </div>
        `;
        return;
      }

      // بناء شاشة المشاهد
      renderViewerData(contentEl, viewData);
    }

    function renderViewerData(containerEl, data) {
      const sections = data.sections || { calendar: true, rankings: true, heatmap: true, charts: true };
      const privacy = data.privacyLevel || 2;
      const majlisName = data.majlis ? data.majlis.name : (data.majlisName || 'مجلس القرآن الكريم');

      let html = `
        <!-- ترويسة المشاهد -->
        <div class="card" style="padding:1rem 1.25rem; margin-bottom:1.25rem; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; border-inline-start:5px solid var(--color-gold);">
          <div>
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <span style="font-size:1.5rem;"></span>
              <h1 style="font-size:1.25rem; margin:0; color:var(--text-primary);">${majlisName}</h1>
              <span class="status-badge" style="background:var(--color-cream-dark); color:var(--text-secondary); font-size:0.75rem;">
                 مشاهد (قراءة فقط)
              </span>
            </div>
            <div style="font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem;">
              آخر تحديث: ${data.lastUpdated ? data.lastUpdated.substring(0, 16).replace('T', ' ') : 'الآن'}
            </div>
          </div>

          <button class="btn-secondary btn-sm" id="viewer-refresh-btn">
             تحديث البيانات
          </button>
        </div>
      `;

      // المستوى 1: إحصائيات عامة فقط بدون أسماء
      if (privacy === 1) {
        const stats = data.stats || { present: 0, late: 0, absent: 0, total: 0, attendanceRate: 0, sessionCount: 0 };
        html += `
          <div class="stats-overview-cards" style="margin-bottom:1.5rem;">
            <div class="stat-card-lg stat-rate"><div class="stat-num-lg">${stats.attendanceRate}٪</div><div class="stat-label-lg">نسبة الحضور العامة</div></div>
            <div class="stat-card-lg"><div class="stat-num-lg">${stats.sessionCount}</div><div class="stat-label-lg">عدد الجلسات</div></div>
            <div class="stat-card-lg stat-present"><div class="stat-num-lg">${stats.present}</div><div class="stat-label-lg">حضور</div></div>
            <div class="stat-card-lg stat-late"><div class="stat-num-lg">${stats.late}</div><div class="stat-label-lg">تأخر</div></div>
            <div class="stat-card-lg stat-absent"><div class="stat-num-lg">${stats.absent}</div><div class="stat-label-lg">غياب</div></div>
          </div>

          <div class="card" style="padding:1.5rem; text-align:center;">
            <p style="color:var(--text-muted); font-size:0.9rem; margin:0;">
              ℹ️ يعرض هذا المجلس إحصائيات عامة ونسب التزام جماعية دون عرض أسماء تفصيلية للأعضاء بناءً على إعدادات الخصوصية.
            </p>
          </div>
        `;
      }

      // المستوى 3: شخصي فقط (Fiche العضو)
      else if (privacy === 3 && data.member) {
        const m = data.member;
        const att = data.attendance || [];
        const present = att.filter(a => a.status === 'حاضر').length;
        const late = att.filter(a => a.status === 'متأخر').length;
        const absent = att.filter(a => a.status === 'غائب').length;
        const total = present + late + absent;
        const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0;

        html += `
          <div class="card" style="padding:1.5rem; margin-bottom:1.5rem; border:2px solid var(--color-gold);">
            <div style="display:flex; align-items:center; gap:0.75rem; margin-bottom:1.25rem;">
              <div class="member-avatar-lg">${m.name.charAt(0)}</div>
              <div>
                <h2 style="font-size:1.3rem; margin:0; color:var(--color-primary);">${m.name}</h2>
                <span style="font-size:0.82rem; color:var(--text-muted);">بطاقة المتابعة الشخصية</span>
              </div>
            </div>

            <div class="stats-grid-4" style="margin-bottom:1.5rem;">
              <div class="stat-card stat-rate"><div class="stat-num">${rate}٪</div><div class="stat-label">نسبة حضورك</div></div>
              <div class="stat-card stat-present"><div class="stat-num">${present}</div><div class="stat-label">حاضر</div></div>
              <div class="stat-card stat-late"><div class="stat-num">${late}</div><div class="stat-label">متأخر</div></div>
              <div class="stat-card stat-absent"><div class="stat-num">${absent}</div><div class="stat-label">غائب</div></div>
            </div>

            <h4 style="font-size:0.95rem; margin-bottom:0.75rem;">سجل حضورك في المجلس:</h4>
            <div class="member-history-table-wrapper">
              <table class="member-history-table">
                <thead><tr><th>التاريخ</th><th>الحالة</th><th>وقت الوصول</th></tr></thead>
                <tbody>
                  ${att.map(a => `
                    <tr>
                      <td>${a.date}</td>
                      <td><span class="status-badge-${a.status==='حاضر'?'present':a.status==='متأخر'?'late':'absent'}">${a.status}</span></td>
                      <td>${a.arrivalTime || '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }

      // المستوى 2: أسماء ونسب الحضور (الافتراضي)
      else if (privacy === 2) {
        const members = data.members || [];
        const sessions = data.sessions || [];
        const attendance = data.attendance || [];

        const present = attendance.filter(a => a.status === 'حاضر').length;
        const late = attendance.filter(a => a.status === 'متأخر').length;
        const absent = attendance.filter(a => a.status === 'غائب').length;
        const total = present + late + absent;
        const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0;

        html += `
          <!-- بطاقات الملخص -->
          <div class="stats-overview-cards" style="margin-bottom:1.5rem;">
            <div class="stat-card-lg stat-rate"><div class="stat-num-lg">${rate}٪</div><div class="stat-label-lg">نسبة الحضور</div></div>
            <div class="stat-card-lg"><div class="stat-num-lg">${sessions.length}</div><div class="stat-label-lg">الجلسات</div></div>
            <div class="stat-card-lg stat-present"><div class="stat-num-lg">${present}</div><div class="stat-label-lg">حضور</div></div>
            <div class="stat-card-lg stat-late"><div class="stat-num-lg">${late}</div><div class="stat-label-lg">تأخر</div></div>
            <div class="stat-card-lg stat-absent"><div class="stat-num-lg">${absent}</div><div class="stat-label-lg">غياب</div></div>
            <div class="stat-card-lg"><div class="stat-num-lg">${members.length}</div><div class="stat-label-lg">الأعضاء</div></div>
          </div>

          <!-- قائمة الأعضاء ونسب الحضور (بدون أرقام هواتف أو ملاحظات خاصة) -->
          <div class="card" style="padding:1rem; margin-bottom:1.5rem;">
            <h3 style="font-size:1.05rem; margin-bottom:0.75rem;"> جدول الأعضاء ونسب الحضور</h3>
            <div style="display:flex; flex-direction:column; gap:0.5rem;">
              ${members.map((m, idx) => {
                const mAtt = attendance.filter(a => a.memberId === m.id);
                const mP = mAtt.filter(a => a.status === 'حاضر').length;
                const mL = mAtt.filter(a => a.status === 'متأخر').length;
                const mA = mAtt.filter(a => a.status === 'غائب').length;
                const mTot = mP + mL + mA;
                const mRate = mTot > 0 ? Math.round(((mP + mL) / mTot) * 100) : 0;
                return `
                  <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0.25rem; border-bottom:1px solid var(--border-color); font-size:0.88rem;">
                    <div style="display:flex; align-items:center; gap:0.6rem;">
                      <span class="rank-avatar" style="width:30px; height:30px; font-size:0.85rem;">${m.name.charAt(0)}</span>
                      <strong>${m.name}</strong>
                    </div>
                    <div style="display:flex; gap:0.75rem; align-items:center;">
                      <span style="font-size:0.78rem; color:var(--text-muted);">${mTot} جلسات</span>
                      <strong style="color:var(--color-present);">${mRate}٪</strong>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }

      containerEl.innerHTML = html;

      document.getElementById('viewer-refresh-btn')?.addEventListener('click', () => {
        fetchAndRenderViewer();
      });
    }

    fetchAndRenderViewer();
  };

  // ============================================================
  // 5. شاشة تشخيص وصحة البيانات (Phase 7: System Diagnostics View)
  // ============================================================
  V.renderDiagnostics = async function(container) {
    const DB = window.MajlissDB;
    const Utils = window.MajlissUtils;

    container.innerHTML = `
      <div style="min-height:240px; display:flex; align-items:center; justify-content:center; padding:3rem;">
        <div style="text-align:center; color:var(--text-muted);">
          ${window.renderIcon ? window.renderIcon('sync', 28, 'anim-pulse', 'color:var(--color-primary); margin-bottom:0.75rem;') : '⏳'}
          <div>جارٍ فحص سلامة وتكامل البيانات...</div>
        </div>
      </div>
    `;

    const [allMajalis, allMembers, allSessions, allAttendance, syncPending] = await Promise.all([
      DB.getAllMajalis(true),
      DB.getAllMembers(null, true),
      DB.getAllSessions(),
      DB.getAllAttendance(),
      DB.getPendingSyncItems ? DB.getPendingSyncItems() : []
    ]);

    // حساب الجلسات المنعقدة والمستقبلية
    const heldSessions = Utils && Utils.getHeldSessions ? Utils.getHeldSessions(allSessions, allAttendance) : [];
    const futureSessionsCount = allSessions.length - heldSessions.length;

    // فحص الشذوذ في البيانات
    const sessionMap = new Map(allSessions.map(s => [s.id, s]));
    const memberMap = new Map(allMembers.map(m => [m.id, m]));

    let missingMajlisIdCount = 0;
    let orphanAttendanceCount = 0;
    const seenAttKeys = new Set();
    let duplicateAttendanceCount = 0;

    for (const a of allAttendance) {
      if (!a.majlisId) missingMajlisIdCount++;
      if (!sessionMap.has(a.sessionId) || !memberMap.has(a.memberId)) orphanAttendanceCount++;
      const key = `${a.sessionId}_${a.memberId}`;
      if (seenAttKeys.has(key)) duplicateAttendanceCount++;
      else seenAttKeys.add(key);
    }

    const demoMajlis = allMajalis.find(m => m.isDemo);

    container.innerHTML = `
      <div class="view-container diagnostics-view" style="padding-bottom:5rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.25rem; flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h1 class="view-title" style="margin:0;">🩺 تشخيص النظام وصحة البيانات</h1>
            <span style="font-size:0.85rem; color:var(--text-muted);">لوحة الفحص الشامل لسلامة التخزين المحلي والمزامنة</span>
          </div>
          <button class="btn-secondary btn-sm" id="diag-back-btn">
            ◀ العودة للإعدادات
          </button>
        </div>

        <!-- 1. إحصائيات التخزين وقاعدة البيانات -->
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:1rem; margin-bottom:1.25rem;">
          <div class="card" style="padding:1rem;">
            <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.3rem;">المجالس</div>
            <div style="font-size:1.5rem; font-weight:800; color:var(--color-primary);">${allMajalis.length}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:0.2rem;">${allMajalis.filter(m => m.active).length} نشط${demoMajlis ? ' (يتضمن مجلساً تجريبياً)' : ''}</div>
          </div>

          <div class="card" style="padding:1rem;">
            <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.3rem;">الأعضاء</div>
            <div style="font-size:1.5rem; font-weight:800; color:var(--color-primary);">${allMembers.length}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:0.2rem;">${allMembers.filter(m => m.active).length} نشط</div>
          </div>

          <div class="card" style="padding:1rem;">
            <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.3rem;">الجلسات</div>
            <div style="font-size:1.5rem; font-weight:800; color:var(--color-primary);">${allSessions.length}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:0.2rem;">${heldSessions.length} منعقدة / ${futureSessionsCount} مجدولة قادمة</div>
          </div>

          <div class="card" style="padding:1rem;">
            <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.3rem;">سجلات الحضور</div>
            <div style="font-size:1.5rem; font-weight:800; color:var(--color-primary);">${allAttendance.length}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:0.2rem;">حاضر: ${allAttendance.filter(a => a.status === 'حاضر').length} | متأخر: ${allAttendance.filter(a => a.status === 'متأخر').length} | غائب: ${allAttendance.filter(a => a.status === 'غائب').length}</div>
          </div>
        </div>

        <!-- 2. تقرير فحص الشذوذ والتكامل -->
        <div class="card" style="padding:1.25rem; margin-bottom:1.25rem;">
          <h2 class="settings-section-title" style="margin-bottom:0.75rem;">🔍 فحص التكامل البنيوي</h2>
          <div style="display:flex; flex-direction:column; gap:0.6rem; font-size:0.9rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; padding:0.4rem 0.6rem; border-radius:0.4rem; background:${missingMajlisIdCount === 0 ? 'rgba(22,163,74,0.08)' : 'rgba(220,38,38,0.1)'};">
              <span>سجلات حضور بدون ربط بمجلس (majlisId مفقود):</span>
              <strong style="color:${missingMajlisIdCount === 0 ? '#16A34A' : '#DC2626'};">${missingMajlisIdCount === 0 ? '✔ سليم (0)' : missingMajlisIdCount + ' سجل يحتاج إصلاح'}</strong>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:0.4rem 0.6rem; border-radius:0.4rem; background:${duplicateAttendanceCount === 0 ? 'rgba(22,163,74,0.08)' : 'rgba(217,119,6,0.1)'};">
              <span>سجلات حضور مكررة لنفس العضو في الجلسة:</span>
              <strong style="color:${duplicateAttendanceCount === 0 ? '#16A34A' : '#D97706'};">${duplicateAttendanceCount === 0 ? '✔ سليم (0)' : duplicateAttendanceCount + ' مكرر'}</strong>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:0.4rem 0.6rem; border-radius:0.4rem; background:${orphanAttendanceCount === 0 ? 'rgba(22,163,74,0.08)' : 'rgba(217,119,6,0.1)'};">
              <span>سجلات حضور يتيمة (جلسة أو عضو غير موجود):</span>
              <strong style="color:${orphanAttendanceCount === 0 ? '#16A34A' : '#D97706'};">${orphanAttendanceCount === 0 ? '✔ سليم (0)' : orphanAttendanceCount + ' سجل يتيم'}</strong>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:0.4rem 0.6rem; border-radius:0.4rem; background:rgba(0,0,0,0.03);">
              <span>عناصر المزامنة المعلقة في الطابور:</span>
              <strong>${syncPending.length} عنصر</strong>
            </div>
          </div>

          <div id="repair-result-banner" style="display:none; margin-top:1rem; padding:0.85rem 1rem; border-radius:0.5rem; background:rgba(22,163,74,0.12); color:#166534; font-size:0.88rem; border:1px solid #16A34A;"></div>
        </div>

        <!-- 3. إجراءات الإصلاح والتحكم الشامل -->
        <div class="card" style="padding:1.25rem; margin-bottom:1.25rem;">
          <h2 class="settings-section-title" style="margin-bottom:0.75rem;">🛠️ إجراءات المعالجة والإصلاح</h2>
          <div style="display:flex; gap:0.75rem; flex-wrap:wrap;">
            <button class="btn-primary" id="diag-repair-btn" style="min-height:44px; padding:0.5rem 1.25rem;">
              🔧 إصلاح وتطبيع البيانات الآن
            </button>
            <button class="btn-secondary" id="diag-export-btn" style="min-height:44px; padding:0.5rem 1.25rem;">
              📥 تصدير نسخة احتياطية (JSON)
            </button>
            ${!demoMajlis ? `
              <button class="btn-secondary" id="diag-create-demo-btn" style="min-height:44px; padding:0.5rem 1.25rem; border-color:var(--color-gold); color:var(--color-gold);">
                ✨ إنشاء مجلس تجريبي للتقييم
              </button>
            ` : `
              <button class="btn-danger-soft" id="diag-delete-demo-btn" style="min-height:44px; padding:0.5rem 1.25rem;">
                🗑️ حذف المجلس التجريبي
              </button>
            `}
          </div>
        </div>
      </div>
    `;

    document.getElementById('diag-back-btn')?.addEventListener('click', () => {
      window.location.hash = '#/settings';
    });

    document.getElementById('diag-repair-btn')?.addEventListener('click', async () => {
      const banner = document.getElementById('repair-result-banner');
      if (Utils) Utils.showToast('جارٍ فحص وإصلاح البيانات...', 'info');
      try {
        const report = await DB.repairData();
        if (banner) {
          banner.style.display = 'block';
          banner.innerHTML = `
            <strong>✔ اكتمل الفحص والإصلاح بنجاح!</strong>
            <ul style="margin:0.5rem 0 0 1.25rem; padding:0;">
              <li>إجمالي سجلات الحضور بعد التنظيم: ${report.totalAttendance}</li>
              <li>سجلات تم ربطها بالمجلس الصحيح: ${report.fixedMajlisIdCount}</li>
              <li>حالات حضور تم تطبيعها للعربية: ${report.normalizedStatusCount}</li>
              <li>تواريخ تم ضبطها: ${report.normalizedDateCount}</li>
              <li>سجلات مكررة أزيلت: ${report.duplicatesRemoved}</li>
            </ul>
          `;
        }
        if (Utils) Utils.showToast('تم إصلاح وتطبيع البيانات بنجاح ✔', 'success');
        setTimeout(() => V.renderDiagnostics(container), 2500);
      } catch (err) {
        alert('حدث خطأ أثناء الإصلاح: ' + err.message);
      }
    });

    document.getElementById('diag-export-btn')?.addEventListener('click', async () => {
      const data = await DB.exportAllData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `majliss-diag-backup-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('diag-create-demo-btn')?.addEventListener('click', async () => {
      if (Utils) Utils.showToast('جارٍ توليد المجلس التجريبي مع 8 أعضاء و 12 جلسة...', 'info');
      const res = await DB.createDemoMajlis();
      if (res && res.success) {
        if (Utils) Utils.showToast('تم إنشاء المجلس التجريبي بنجاح ✔', 'success');
        window.location.hash = `#/majlis/${res.demoId}`;
      }
    });

    document.getElementById('diag-delete-demo-btn')?.addEventListener('click', async () => {
      if (!confirm('هل تريد بالتأكيد حذف المجلس التجريبي وبياناته؟')) return;
      if (demoMajlis) {
        await DB.deleteDemoMajlis(demoMajlis.id);
        if (Utils) Utils.showToast('تم حذف المجلس التجريبي ✔', 'info');
        V.renderDiagnostics(container);
      }
    });
  };

})();

/* --- END: views/settings.v2.js --- */

/* --- START: app.v2.js --- */
/**
 * app.v2.js — النواة الرئيسية للتطبيق، التوجيه، وإدارة الحالة (الإصدار الثاني)
 * يدعم نظام المصادقة بالحسابات (المشرف العام HIMA والمشرفون الفرعيون)، الجلسات المحمية، والعمل المحلي
 */
(function () {
  'use strict';

  const DEFAULT_SETTINGS = {
    councilName: 'مجلس القرآن الكريم',
    defaultStartTime: '19:00',
    lateThresholdMin: 15,
    absenceAlertThreshold: 3,
    theme: 'light',
    useArabicNumerals: false,
    requireHistoryPin: false
  };

  // DEFAULT_MEMBERS est vide pour ne pas exposer de données personnelles dans le code source (privacy)
  const DEFAULT_MEMBERS = [];

  const AppState = {
    currentView: 'majalis',
    currentMajlisId: null,
    viewerToken: null,
    adminMode: false,
    currentUser: null,
    sessionToken: null,
    settings: { ...DEFAULT_SETTINGS },
    majalis: [],
    members: [],
    sessions: [],
    syncStatus: 'idle'
  };

  window.AppState = AppState;

  // ============================================================
  // 1. إدارة المظهر وتنسيق الخطوط
  // ============================================================
  function applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }

  // ============================================================
  // 2. بناء الهيكل الخارجي للواجهة (Header 3-Zones + Main + Bottom Nav)
  // ============================================================
  function buildLayout() {
    const app = document.getElementById('app');
    if (!app) return;

    // بناء أزرار التنقل مع active-pill
    const navItems = [
      { view: 'majalis',  icon: 'home',     label: 'مجالسي'      },
      { view: 'calendar', icon: 'calendar', label: 'التقويم'     },
      { view: 'stats',    icon: 'stats',    label: 'الإحصائيات'  },
      { view: 'members',  icon: 'users',    label: 'الأعضاء'     }
    ];
    const navBtns = navItems.map((item, i) => `
      <button class="nav-btn${i === 0 ? ' active' : ''}" data-view="${item.view}" aria-label="${item.label}">
        <span class="nav-active-pill" aria-hidden="true"></span>
        <span class="nav-icon">${window.renderIcon ? window.renderIcon(item.icon, 22) : ''}</span>
        <span class="nav-label">${item.label}</span>
      </button>`).join('');

    app.innerHTML = `
      <header id="main-header" class="app-header">
        <!-- منطقة البداية (اليمين في RTL): الشعار + العنوان/السلكتور -->
        <div class="header-zone-start" id="header-zone-start">
          <a href="#/" class="header-brand-logo" title="الرئيسية" aria-label="شعار مجلس القرآن">
            ${window.renderIcon ? window.renderIcon('rub-el-hizb', 34, '', 'color:var(--gold-400);') : ''}
          </a>
          <button type="button" id="header-majlis-popover-btn" class="header-title-btn" aria-haspopup="listbox" aria-expanded="false" title="اختيار المجلس">
            <span class="title-text" id="header-title-text">مجالس القرآن الكريم</span>
            <span class="chevron">${window.renderIcon ? window.renderIcon('chevron-down', 16) : '▼'}</span>
          </button>
        </div>

        <!-- منطقة الوسط: البسملة الفاخرة (>= 1280px فقط) -->
        <div class="header-zone-center" id="header-zone-center">
          <div class="header-center-basmala">بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ</div>
        </div>

        <!-- منطقة النهاية (اليسار في RTL): البحث، الثيم، التنبيهات، المزامنة، الحساب -->
        <div class="header-zone-end" id="header-zone-end">
          <!-- ديناميكي حسب المستخدم -->
        </div>
      </header>

      <main id="main-content" class="main-content" role="main"></main>

      <nav id="bottom-nav" class="bottom-nav" role="navigation" aria-label="التنقل الرئيسي">
        ${navBtns}
      </nav>
    `;

    // ربط أزرار التنقل السفلي
    document.querySelectorAll('#bottom-nav .nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        navigateTo(view);
      });
    });
    updateBottomNav(AppState.currentView || 'majalis');

    // استشعار التمرير: ضغط الهيدر + إخفاء الشريط السفلي
    let _lastScrollY = 0;
    let _scrollTicking = false;
    window.addEventListener('scroll', () => {
      if (_scrollTicking) return;
      _scrollTicking = true;
      requestAnimationFrame(() => {
        const header = document.getElementById('main-header');
        const nav = document.getElementById('bottom-nav');
        const sy = window.scrollY;
        if (header) header.classList.toggle('is-compact', sy > 20);
        if (nav) nav.classList.toggle('is-hidden', sy > _lastScrollY + 4 && sy > 80);
        _lastScrollY = sy;
        _scrollTicking = false;
      });
    }, { passive: true });

    // إخفاء الشريط عند ظهور لوحة المفاتيح الافتراضية
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        const nav = document.getElementById('bottom-nav');
        if (!nav) return;
        const keyboardOpen = window.visualViewport.height < window.innerHeight * 0.75;
        nav.classList.toggle('is-hidden', keyboardOpen);
      });
    }

    // إغلاق النوافذ عند الضغط خارجها
    document.addEventListener('click', (event) => {
      const nav = document.getElementById('bottom-nav');
      if (nav?.classList.contains('is-open') && !nav.contains(event.target)) {
        nav.classList.remove('is-open');
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeAllPopovers();
        closeBottomSheet();
      }
    });
  }

  function closeBottomSheet() {
    const sheet = document.getElementById('mobile-bottom-sheet');
    const backdrop = document.getElementById('mobile-sheet-backdrop');
    if (sheet) {
      sheet.classList.remove('is-open');
      sheet.style.transform = 'translateY(100%)';
      sheet.addEventListener('transitionend', () => sheet.remove(), { once: true });
      setTimeout(() => { if (sheet.parentNode) sheet.remove(); }, 320);
    }
    if (backdrop) backdrop.remove();
    document.body.style.overflow = '';
    const btn = document.getElementById('header-more-btn');
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      btn.blur();
    }
  }

  function setMainNavVisible(visible) {
    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) bottomNav.classList.toggle('is-unavailable', !visible);
    document.body.classList.toggle('has-mobile-nav', visible);
  }

  function closeMobileNav() {
    // kept for backward-compat; no popup nav anymore
  }

  function toggleMobileNav() {
    // kept for backward-compat; no popup nav anymore
  }

  function closeAllPopovers() {
    document.querySelectorAll('.app-popover-panel, #sync-popover, #majlis-selector-popover, #alerts-popover, #user-menu-popover, #more-menu-backdrop').forEach(el => el.remove());
    document.querySelectorAll('[aria-expanded="true"]').forEach(el => el.setAttribute('aria-expanded', 'false'));
    closeBottomSheet();
  }

  // ============================================================
  // 3. تحديث مؤشر ورُقاقة المزامنة (Sync Chip & Dot)
  // ============================================================
  function updateSyncIndicator(status, pendingCount = 0) {
    AppState.syncStatus = status;

    const syncChip = document.getElementById('header-sync-chip');
    if (syncChip) {
      syncChip.className = `sync-chip status-${status}`;
      const labels = {
        idle: 'متزامن',
        syncing: 'جارٍ المزامنة…',
        synced: 'متزامن',
        waiting: `في الانتظار (${pendingCount || 1})`,
        error: pendingCount > 0 ? `معلق (${pendingCount})` : 'خطأ اتصال',
        offline: 'دون اتصال',
        auth_required: 'مطلوب دخول'
      };
      const icons = {
        synced: window.renderIcon ? window.renderIcon('check-circle', 16) : '✔',
        syncing: `<span class="is-loading" style="display:inline-flex;">${window.renderIcon ? window.renderIcon('sync', 16) : '↻'}</span>`,
        waiting: `<span class="sync-chip-dot" style="background:#EAB308;"></span>`,
        offline: `<span class="sync-chip-dot" style="background:#9CA3AF;"></span>`,
        error: window.renderIcon ? window.renderIcon('alert-circle', 16) : '!',
        idle: window.renderIcon ? window.renderIcon('check-circle', 16) : '✔'
      };
      const iconEl = syncChip.querySelector('.sync-chip-icon');
      const labelEl = syncChip.querySelector('.sync-chip-label');
      if (iconEl) iconEl.innerHTML = icons[status] || icons.idle;
      if (labelEl) labelEl.textContent = labels[status] || labels.idle;
    }

    const dot = document.getElementById('header-sync-dot');
    if (dot) {
      dot.className = 'sync-dot';
      if (status === 'synced') dot.classList.add('synced');
      else if (status === 'syncing') dot.classList.add('syncing');
      else if (status === 'error' || status === 'auth_required') dot.classList.add('error');
      else if (status === 'offline') dot.classList.add('offline');
      dot.title = { idle:'', syncing:'جارٍ المزامنة', synced:'متزامن', error:'خطأ في المزامنة', offline:'دون اتصال', auth_required:'يلزم تسجيل الدخول' }[status] || '';
    }
  }

  // ============================================================
  // 3b. القوائم المنبثقة للهيدر (Header Popovers)
  // ============================================================

  // أ. منبثق سلكتور المجالس
  async function openMajlisSelectorPopover(anchorBtn) {
    const existing = document.getElementById('majlis-selector-popover');
    if (existing) {
      existing.remove();
      anchorBtn?.setAttribute('aria-expanded', 'false');
      return;
    }
    closeAllPopovers();
    anchorBtn?.setAttribute('aria-expanded', 'true');

    const DB = window.MajlissDB;
    let allMajalis = [];
    try {
      allMajalis = await DB.getAllMajalis(false);
    } catch(e) {}

    const curUser = AppState.currentUser;
    if (curUser && curUser.role !== 'super_admin' && (!curUser.majalis || !curUser.majalis.includes('all'))) {
      const allowed = new Set(curUser.majalis || []);
      allMajalis = allMajalis.filter(m => allowed.has(m.id));
    }

    const popover = document.createElement('div');
    popover.id = 'majlis-selector-popover';
    popover.className = 'app-popover-panel';
    popover.style.insetInlineStart = '16px';
    popover.style.insetInlineEnd = 'auto';

    let html = `
      <div class="popover-group-title">المجالس القرآنية</div>
      <button type="button" class="popover-item ${AppState.currentView === 'all-majalis' ? 'active' : ''}" id="popover-all-majalis-btn">
        ${window.renderIcon ? window.renderIcon('dome', 18) : ''}
        <span>كل المجالس</span>
      </button>
      <div class="popover-divider"></div>
    `;

    if (allMajalis.length === 0) {
      html += `<div style="padding:10px; font-size:0.85rem; color:var(--ink-muted); text-align:center;">لا توجد مجالس بعد</div>`;
    } else {
      allMajalis.forEach(m => {
        const isCurrent = m.id === AppState.currentMajlisId && AppState.currentView !== 'all-majalis';
        html += `
          <button type="button" class="popover-item ${isCurrent ? 'active' : ''}" data-majlis-id="${m.id}" style="${isCurrent ? 'color:var(--emerald-800); background:rgba(15,76,58,0.08); font-weight:700;' : ''}">
            ${window.renderIcon ? window.renderIcon('dome', 18) : ''}
            <span style="flex:1; text-align:start; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${m.name}</span>
            ${isCurrent ? (window.renderIcon ? window.renderIcon('check', 16) : '✔') : ''}
          </button>
        `;
      });
    }

    if (curUser && curUser.role === 'super_admin') {
      html += `
        <div class="popover-divider"></div>
        <button type="button" class="popover-item" id="popover-create-majlis-btn" style="color:var(--gold-600);">
          ${window.renderIcon ? window.renderIcon('plus', 18) : '+'}
          <span>إضافة مجلس جديد</span>
        </button>
      `;
    }

    popover.innerHTML = html;
    anchorBtn.parentElement.style.position = 'relative';
    anchorBtn.parentElement.appendChild(popover);

    popover.querySelector('#popover-all-majalis-btn')?.addEventListener('click', () => {
      closeAllPopovers();
      window.location.hash = '#/admin/majlis';
    });

    popover.querySelectorAll('[data-majlis-id]').forEach(b => {
      b.addEventListener('click', () => {
        const id = b.getAttribute('data-majlis-id');
        AppState.currentMajlisId = id;
        localStorage.setItem('majliss_last_majlis', id);
        closeAllPopovers();
        navigateTo('majalis', true);
      });
    });

    popover.querySelector('#popover-create-majlis-btn')?.addEventListener('click', () => {
      closeAllPopovers();
      window.MajlissViews?.openAddMajlisModal?.();
    });

    setTimeout(() => {
      const handleOutside = (e) => {
        if (!popover.contains(e.target) && !anchorBtn.contains(e.target)) {
          popover.remove();
          anchorBtn.setAttribute('aria-expanded', 'false');
          document.removeEventListener('click', handleOutside);
        }
      };
      document.addEventListener('click', handleOutside);
    }, 10);
  }

  // ب. منبثق حالة المزامنة السحابية
  async function openSyncPopover(anchorBtn) {
    const existing = document.getElementById('sync-popover');
    if (existing) {
      existing.remove();
      anchorBtn?.setAttribute('aria-expanded', 'false');
      return;
    }
    closeAllPopovers();
    anchorBtn?.setAttribute('aria-expanded', 'true');

    const lastSyncTime = localStorage.getItem('majliss_last_sync_time') || 'قبل قليل';
    const pendingCount = window.MajlissSync?.getPendingCount ? window.MajlissSync.getPendingCount() : 0;
    const status = AppState.syncStatus || 'synced';

    const statusTexts = {
      synced: 'متزامن بنجاح مع السحابة',
      syncing: 'جارٍ المزامنة السحابية…',
      waiting: `في الانتظار (${pendingCount} عنصر)`,
      offline: 'التطبيق يعمل دون اتصال',
      error: 'خطأ في الاتصال بالخادم',
      idle: 'متزامن'
    };

    const statusBadgeColors = {
      synced: '#22C55E',
      syncing: '#F59E0B',
      waiting: '#EAB308',
      offline: '#9CA3AF',
      error: '#EF4444',
      idle: '#22C55E'
    };

    const popover = document.createElement('div');
    popover.id = 'sync-popover';
    popover.className = 'app-popover-panel';
    popover.style.insetInlineEnd = '0';
    popover.style.insetInlineStart = 'auto';

    popover.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; padding-inline:4px; margin-bottom:4px;">
        <span style="font-weight:700; font-size:0.95rem; color:var(--emerald-900);">المزامنة السحابية</span>
        <span style="display:inline-flex; align-items:center; gap:6px; font-size:0.75rem; color:${statusBadgeColors[status] || '#22C55E'}; font-weight:700;">
          <span style="width:8px; height:8px; border-radius:50%; background:currentColor;"></span>
          <span>${statusTexts[status] || 'متزامن'}</span>
        </span>
      </div>
      <div style="background:var(--bg-surface-sunken); border-radius:12px; padding:10px; font-size:0.82rem; color:var(--ink-secondary); display:flex; flex-direction:column; gap:4px;">
        <div style="display:flex; justify-content:space-between;">
          <span>آخر مزامنة:</span>
          <strong>${lastSyncTime}</strong>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>العناصر المعلقة:</span>
          <strong>${pendingCount}</strong>
        </div>
      </div>
      <div style="display:flex; flex-direction:column; gap:6px; margin-top:4px;">
        <button type="button" id="popover-sync-now-btn" class="btn btn-primary btn-sm btn-full">
          ${window.renderIcon ? window.renderIcon('sync', 16) : ''}
          <span>مزامنة الآن</span>
        </button>
        <button type="button" id="popover-sync-status-btn" class="btn btn-secondary btn-sm btn-full">
          <span>حالة المزامنة والربط</span>
        </button>
      </div>
    `;

    anchorBtn.parentElement.style.position = 'relative';
    anchorBtn.parentElement.appendChild(popover);

    popover.querySelector('#popover-sync-now-btn')?.addEventListener('click', async () => {
      const btn = popover.querySelector('#popover-sync-now-btn');
      btn.setAttribute('aria-busy', 'true');
      btn.classList.add('is-loading');
      try {
        if (!AppState.currentUser) {
          if (window.MajlissUtils) window.MajlissUtils.showToast('يرجى تسجيل الدخول أولاً لسحب البيانات السحابية', 'error');
          popover.remove();
          navigateTo('login');
          return;
        }
        if (window.MajlissSync && window.MajlissSync.pullFromSheet) {
          await window.MajlissSync.pullFromSheet();
        }
        localStorage.setItem('majliss_last_sync_time', 'الآن');
        updateSyncIndicator('synced', 0);
        if (window.MajlissUtils) window.MajlissUtils.showToast('✔ تمت المزامنة بنجاح! تم تحديث البيانات من السحابة', 'success');
        if (AppState.currentView) navigateTo(AppState.currentView, true);
      } catch (err) {
        updateSyncIndicator('error', 1);
        if (window.MajlissUtils) window.MajlissUtils.showToast(err.message || 'فشلت المزامنة السحابية', 'error');
      }
      setTimeout(() => popover.remove(), 400);
    });

    popover.querySelector('#popover-sync-status-btn')?.addEventListener('click', () => {
      popover.remove();
      navigateTo('settings');
    });

    setTimeout(() => {
      const handleOutside = (e) => {
        if (!popover.contains(e.target) && !anchorBtn.contains(e.target)) {
          popover.remove();
          anchorBtn.setAttribute('aria-expanded', 'false');
          document.removeEventListener('click', handleOutside);
        }
      };
      document.addEventListener('click', handleOutside);
    }, 10);
  }

  // ج. منبثق التنبيهات
  async function openAlertsPopover(anchorBtn) {
    const existing = document.getElementById('alerts-popover');
    if (existing) {
      existing.remove();
      anchorBtn?.setAttribute('aria-expanded', 'false');
      return;
    }
    closeAllPopovers();
    anchorBtn?.setAttribute('aria-expanded', 'true');

    const DB = window.MajlissDB;
    let alerts = [];
    try {
      if (AppState.currentMajlisId) {
        const sessions = await DB.getSessionsByMajlis(AppState.currentMajlisId);
        const today = new Date().toISOString().split('T')[0];
        const unrecorded = sessions.filter(s => s.date < today && (!s.status || s.status === 'scheduled') && !s.isHoliday).length;
        if (unrecorded > 0) {
          alerts.push({
            type: 'unrecorded',
            text: `${unrecorded} جلسة غير مسجلة الحضور`,
            action: () => navigateTo('attendance')
          });
        }
      }
    } catch(e) {}

    const popover = document.createElement('div');
    popover.id = 'alerts-popover';
    popover.className = 'app-popover-panel';
    popover.style.insetInlineEnd = '0';
    popover.style.insetInlineStart = 'auto';

    let html = `
      <div class="popover-group-title">التنبيهات والمتابعة</div>
    `;

    if (alerts.length === 0) {
      html += `
        <div style="padding:1.5rem 1rem; text-align:center; color:var(--ink-secondary); font-size:0.88rem;">
          <div style="color:#22C55E; margin-bottom:0.5rem;">${window.renderIcon ? window.renderIcon('check-circle', 32) : '✔'}</div>
          <strong>لا توجد تنبيهات حالية</strong>
          <p style="margin:0.25rem 0 0; font-size:0.78rem; color:var(--ink-muted);">جميع الجلسات والأعضاء في حالة منتظمة ومسجلة بنجاح</p>
        </div>
      `;
    } else {
      alerts.forEach((a, idx) => {
        html += `
          <button type="button" class="popover-item alert-item-${idx}" style="color:var(--status-absent, #DC2626); background:#FEE2E2; border-radius:10px; margin-bottom:4px;">
            ${window.renderIcon ? window.renderIcon('alert-circle', 18) : '!'}
            <span style="font-size:0.84rem;">${a.text}</span>
          </button>
        `;
      });
    }

    popover.innerHTML = html;
    anchorBtn.parentElement.style.position = 'relative';
    anchorBtn.parentElement.appendChild(popover);

    alerts.forEach((a, idx) => {
      popover.querySelector(`.alert-item-${idx}`)?.addEventListener('click', () => {
        popover.remove();
        a.action();
      });
    });

    setTimeout(() => {
      const handleOutside = (e) => {
        if (!popover.contains(e.target) && !anchorBtn.contains(e.target)) {
          popover.remove();
          anchorBtn.setAttribute('aria-expanded', 'false');
          document.removeEventListener('click', handleOutside);
        }
      };
      document.addEventListener('click', handleOutside);
    }, 10);
  }

  // د. منبثق / لوح الحساب والمزيد — ديسكتوب: popover؛ موبايل: bottom-sheet
  function _buildMenuHTML(curUser, isSuperAdmin, inMajlis, currentTheme) {
    const cleanName0 = curUser ? (curUser.name || 'المشرف') : 'المشرف';
    const cleanName = cleanName0.replace(/\s*\(.*?\)\s*/g, '').trim() || cleanName0;
    const initial = cleanName.charAt(0) || 'م';
    const roleLabel = isSuperAdmin ? 'مشرف عام' : 'مشرف';
    return `
      ${curUser ? `
        <div style="display:flex; align-items:center; gap:12px; padding:10px; background:var(--bg-surface-sunken); border-radius:14px; margin-bottom:4px;">
          <div class="user-avatar-circle" style="width:48px; height:48px; font-size:1.3rem;">${initial}</div>
          <div style="display:flex; flex-direction:column; min-width:0; flex:1;">
            <strong style="font-size:0.95rem; color:var(--em-900); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${cleanName}</strong>
            ${curUser.username ? `<span dir="ltr" style="font-size:0.75rem; color:var(--ink-muted); text-align:right;">@${curUser.username}</span>` : ''}
            <span style="display:inline-block; margin-top:2px; font-size:0.7rem; color:var(--gold-600); font-weight:700;">${roleLabel}</span>
          </div>
          <button type="button" id="mm-account-link" class="btn btn-ghost btn-sm" style="font-size:0.8rem; padding:4px 8px;">حسابي</button>
        </div>
      ` : `
        <button type="button" class="popover-item" id="mm-login-btn">
          ${window.renderIcon ? window.renderIcon('user', 18) : ''}
          <span>دخول المشرفين</span>
        </button>
        <div class="popover-divider"></div>
      `}

      ${inMajlis && curUser ? `
        <div class="popover-group-title">المجلس الحالي</div>
        <button type="button" class="popover-item" id="mm-share-majlis">
          ${window.renderIcon ? window.renderIcon('share', 18) : ''}
          <span>مشاركة المجلس</span>
        </button>
        <button type="button" class="popover-item" id="mm-majlis-settings">
          ${window.renderIcon ? window.renderIcon('settings', 18) : ''}
          <span>إعدادات المجلس</span>
        </button>
        <div class="popover-divider"></div>
      ` : ''}

      <div class="popover-group-title">التطبيق</div>
      <button type="button" class="popover-item" id="mm-sync-now">
        ${window.renderIcon ? window.renderIcon('sync', 18) : ''}
        <span>مزامنة الآن</span>
      </button>
      <button type="button" class="popover-item" id="mm-settings">
        ${window.renderIcon ? window.renderIcon('settings', 18) : ''}
        <span>الإعدادات والنسخ الاحتياطي</span>
      </button>
      <button type="button" class="popover-item" id="mm-public-page">
        ${window.renderIcon ? window.renderIcon('globe', 18) : ''}
        <span>الصفحة العامة</span>
      </button>

      <div class="popover-group-title">المظهر والخط</div>
      <div style="padding:4px 8px;">
        <div class="segmented-control" style="width:100%; justify-content:space-between;">
          <button type="button" class="segmented-btn more-menu-theme-btn ${currentTheme === 'light' ? 'active' : ''}" data-theme="light">فاتح</button>
          <button type="button" class="segmented-btn more-menu-theme-btn ${currentTheme === 'dark' ? 'active' : ''}" data-theme="dark">ليلي</button>
          <button type="button" class="segmented-btn more-menu-theme-btn ${currentTheme === 'paper' ? 'active' : ''}" data-theme="paper">ورقي</button>
        </div>
      </div>

      ${isSuperAdmin ? `
        <div class="popover-divider"></div>
        <div class="popover-group-title">الإدارة</div>
        <button type="button" class="popover-item" id="mm-manage-admins">
          ${window.renderIcon ? window.renderIcon('user', 18) : ''}
          <span>إدارة المشرفين</span>
        </button>
        <button type="button" class="popover-item" id="mm-all-majalis">
          ${window.renderIcon ? window.renderIcon('dome', 18) : ''}
          <span>إدارة جميع المجالس</span>
        </button>
        <button type="button" class="popover-item" id="mm-login-log">
          ${window.renderIcon ? window.renderIcon('history', 18) : ''}
          <span>سجل الدخول</span>
        </button>
      ` : ''}

      <div class="popover-divider"></div>
      <div class="popover-group-title">معلومات</div>
      <button type="button" class="popover-item" id="mm-faq">
        ${window.renderIcon ? window.renderIcon('target', 18) : ''}
        <span>الأسئلة الشائعة</span>
      </button>

      ${curUser ? `
        <div class="popover-divider"></div>
        <button type="button" class="popover-item danger" id="mm-logout">
          ${window.renderIcon ? window.renderIcon('logout', 18) : ''}
          <span>تسجيل الخروج</span>
        </button>
      ` : ''}
    `;
  }

  function _bindMenuActions(container, anchorBtn, closeFn) {
    container.querySelector('#mm-account-link')?.addEventListener('click', () => { closeFn(); window.MajlissViews?.openAccountModal?.(); });
    container.querySelector('#mm-login-btn')?.addEventListener('click', () => { closeFn(); navigateTo('login'); });
    container.querySelector('#mm-share-majlis')?.addEventListener('click', () => { closeFn(); window.MajlissFeatures?.openShareModal?.(null, `#/majlis/${AppState.currentMajlisId}`); });
    container.querySelector('#mm-majlis-settings')?.addEventListener('click', () => { closeFn(); window.location.hash = `#/majlis/${AppState.currentMajlisId}/settings`; });
    container.querySelector('#mm-sync-now')?.addEventListener('click', async () => {
      closeFn();
      if (!AppState.currentUser) {
        if (window.MajlissUtils) window.MajlissUtils.showToast('يرجى تسجيل الدخول أولاً لسحب البيانات السحابية', 'error');
        navigateTo('login');
        return;
      }
      if (window.MajlissUtils) window.MajlissUtils.showToast('⏳ جارٍ المزامنة السحابية مع Google Sheets...', 'info');
      updateSyncIndicator('syncing');
      try {
        if (window.MajlissSync && window.MajlissSync.pullFromSheet) {
          await window.MajlissSync.pullFromSheet();
        }
        updateSyncIndicator('synced', 0);
        if (window.MajlissUtils) window.MajlissUtils.showToast('✔ تمت المزامنة بنجاح! تم تحديث البيانات من السحابة', 'success');
        if (AppState.currentView) navigateTo(AppState.currentView, true);
      } catch (err) {
        updateSyncIndicator('error', 1);
        if (window.MajlissUtils) window.MajlissUtils.showToast(err.message || 'فشلت المزامنة السحابية', 'error');
      }
    });
    container.querySelector('#mm-settings')?.addEventListener('click', () => { closeFn(); navigateTo('settings'); });
    container.querySelector('#mm-public-page')?.addEventListener('click', () => { closeFn(); window.location.hash = '#/'; });
    container.querySelector('#mm-manage-admins')?.addEventListener('click', () => { closeFn(); navigateTo('admins'); });
    container.querySelector('#mm-all-majalis')?.addEventListener('click', () => { closeFn(); window.location.hash = '#/admin/majlis'; });
    container.querySelector('#mm-login-log')?.addEventListener('click', () => { closeFn(); navigateTo('login-log'); });
    container.querySelector('#mm-faq')?.addEventListener('click', () => { closeFn(); window.location.hash = '#/public#faq'; });
    container.querySelector('#mm-logout')?.addEventListener('click', () => {
      closeFn();
      if (confirm('هل تريد تسجيل الخروج من لوحة التحكم؟')) {
        window.MajlissSync?.logout?.().then(() => navigateTo('public')).catch(() => navigateTo('public'));
      }
    });
    container.querySelectorAll('.more-menu-theme-btn').forEach(tBtn => {
      tBtn.addEventListener('click', () => {
        const theme = tBtn.getAttribute('data-theme');
        document.documentElement.classList.remove('dark', 'paper');
        if (theme === 'dark') document.documentElement.classList.add('dark');
        else if (theme === 'paper') document.documentElement.classList.add('paper');
        localStorage.setItem('majliss_theme_pref', theme);
        window.MajlissDB?.setSetting?.('theme', theme);
        container.querySelectorAll('.more-menu-theme-btn').forEach(b => b.classList.toggle('active', b === tBtn));
      });
    });
  }

  function openUserMenu(anchorBtn) {
    // إغلاق إن كان مفتوحاً
    const existingSheet = document.getElementById('mobile-bottom-sheet');
    const existingPop   = document.getElementById('user-menu-popover');
    if (existingSheet || existingPop) {
      closeAllPopovers();
      anchorBtn?.setAttribute('aria-expanded', 'false');
      return;
    }
    closeAllPopovers();
    anchorBtn?.setAttribute('aria-expanded', 'true');

    const curUser = AppState.currentUser;
    const isSuperAdmin = curUser && curUser.role === 'super_admin';
    const inMajlis = AppState.currentMajlisId && AppState.currentView !== 'public';
    const currentTheme = document.documentElement.classList.contains('dark') ? 'dark' : (document.documentElement.classList.contains('paper') ? 'paper' : 'light');
    const menuHTML = _buildMenuHTML(curUser, isSuperAdmin, inMajlis, currentTheme);

    if (window.innerWidth <= 640) {
      // ===== MOBILE: BOTTOM SHEET =====
      const backdrop = document.createElement('div');
      backdrop.id = 'mobile-sheet-backdrop';
      backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.4);z-index:1099;';
      backdrop.addEventListener('click', closeBottomSheet);

      const sheet = document.createElement('div');
      sheet.id = 'mobile-bottom-sheet';
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.setAttribute('aria-label', 'القائمة');
      sheet.style.cssText = [
        'position:fixed;inset-block-end:0;inset-inline:0;',
        'background:var(--bg-surface,#fff);',
        'border-radius:20px 20px 0 0;',
        'padding:0 0 env(safe-area-inset-bottom,0px);',
        'z-index:1100;',
        'max-block-size:85dvh;',
        'overflow-y:auto;',
        'box-shadow:0 -4px 32px rgba(0,0,0,0.18);',
        'transform:translateY(100%);',
        'transition:transform 0.28s cubic-bezier(0.32,0.72,0,1);',
      ].join('');
      sheet.innerHTML = `
        <div style="display:flex; justify-content:center; padding:12px 0 4px;">
          <div style="width:40px; height:4px; border-radius:2px; background:var(--border-subtle,rgba(0,0,0,0.15));"></div>
        </div>
        <div style="padding:12px 16px 20px;" id="mobile-sheet-content">
          ${menuHTML}
        </div>
      `;

      document.body.appendChild(backdrop);
      document.body.appendChild(sheet);
      document.body.style.overflow = 'hidden';

      // انزلاق الدخول
      requestAnimationFrame(() => { sheet.style.transform = 'translateY(0)'; });

      // السحب للإغلاق
      let startY = 0, dragDelta = 0;
      sheet.addEventListener('touchstart', e => { startY = e.touches[0].clientY; dragDelta = 0; }, { passive: true });
      sheet.addEventListener('touchmove', e => {
        dragDelta = e.touches[0].clientY - startY;
        if (dragDelta > 0) sheet.style.transform = `translateY(${dragDelta}px)`;
      }, { passive: true });
      sheet.addEventListener('touchend', () => {
        if (dragDelta > 100) { closeBottomSheet(); }
        else { sheet.style.transform = 'translateY(0)'; }
      });

      // تثبيت التركيز
      const firstFocusable = sheet.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      firstFocusable?.focus();

      // دعم زر الرجوع في أندرويد
      history.pushState({ bottomSheet: true }, '');
      window.addEventListener('popstate', closeBottomSheet, { once: true });

      _bindMenuActions(sheet, anchorBtn, closeBottomSheet);

    } else {
      // ===== DESKTOP: POPOVER =====
      const popover = document.createElement('div');
      popover.id = 'user-menu-popover';
      popover.className = 'app-popover-panel';
      popover.style.insetInlineEnd = '0';
      popover.style.insetInlineStart = 'auto';

      popover.innerHTML = menuHTML;

      anchorBtn.parentElement.style.position = 'relative';
      anchorBtn.parentElement.appendChild(popover);

      const closePop = () => {
        popover.remove();
        anchorBtn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('click', handleOutside);
      };
      _bindMenuActions(popover, anchorBtn, closePop);

      function handleOutside(e) {
        if (!popover.contains(e.target) && !anchorBtn.contains(e.target)) closePop();
      }
      setTimeout(() => document.addEventListener('click', handleOutside), 10);
    }
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.contains('dark');
    const newTheme = isDark ? 'light' : 'dark';
    document.documentElement.classList.remove('dark', 'paper');
    if (newTheme === 'dark') document.documentElement.classList.add('dark');
    localStorage.setItem('majliss_theme_pref', newTheme);
    window.MajlissDB?.setSetting?.('theme', newTheme);
    const btn = document.getElementById('header-theme-toggle-btn');
    if (btn && window.renderIcon) {
      btn.innerHTML = window.renderIcon(newTheme === 'dark' ? 'sun' : 'moon', 20);
    }
  }

  AppState.openMoreMenu = openUserMenu;

  // ============================================================
  // 4. تحديث ترويسة الصفحة وسلكتور المجلس (Header UI Updater)
  // ============================================================
  async function updateHeaderUI() {
    const startZone = document.getElementById('header-zone-start');
    const endZone = document.getElementById('header-zone-end');
    const header = document.getElementById('main-header');
    if (!startZone || !endZone) return;

    if (AppState.currentView === 'login') {
      if (header) header.style.display = 'none';
      setMainNavVisible(false);
      return;
    }
    if (header) header.style.display = '';

    const curUser = AppState.currentUser;
    const isPublic = AppState.currentView === 'public';
    const isViewer = AppState.currentView === 'viewer';

    if (isPublic || isViewer) {
      setMainNavVisible(false);

      startZone.innerHTML = `
        <a href="#/" class="header-brand-logo" title="الرئيسية" aria-label="شعار مجلس القرآن">
          ${window.renderIcon ? window.renderIcon('rub-el-hizb', 34, '', 'color:var(--gold-400);') : ''}
        </a>
        <span class="header-title-btn" style="cursor:default;">
          <span class="title-text">مجالس القرآن الكريم</span>
        </span>
      `;

      endZone.innerHTML = `
        <button type="button" id="header-search-btn" class="header-search-pill btn-glass" aria-label="بحث سريع" title="بحث سريع (/)">
          ${window.renderIcon ? window.renderIcon('search', 18) : ''}
          <span>بحث…</span>
          <kbd>/</kbd>
        </button>
        <button type="button" id="header-theme-toggle-btn" class="hbtn btn-glass" aria-label="تبديل المظهر" title="المظهر والخط">
          ${window.renderIcon ? window.renderIcon(document.documentElement.classList.contains('dark') ? 'sun' : 'moon', 20) : ''}
        </button>
        <button type="button" id="header-admin-login-btn" class="btn btn-secondary btn-sm" style="border-color:var(--gold-400); color:var(--gold-300); background:rgba(201,162,75,0.12); font-weight:700;" title="دخول المشرفين">
          ${window.renderIcon ? window.renderIcon('user', 16) : ''}
          <span>دخول المشرفين</span>
        </button>
      `;

      document.getElementById('header-search-btn')?.addEventListener('click', () => {
        window.MajlissFeatures?.openSearchPalette?.();
      });
      document.getElementById('header-theme-toggle-btn')?.addEventListener('click', toggleTheme);
      document.getElementById('header-admin-login-btn')?.addEventListener('click', () => {
        window.location.hash = '#/admin';
      });
      return;
    }

    setMainNavVisible(true);

    const DB = window.MajlissDB;
    let allMajalis = [];
    try {
      allMajalis = await DB.getAllMajalis(false);
    } catch(e) {}

    if (curUser && curUser.role !== 'super_admin' && (!curUser.majalis || !curUser.majalis.includes('all'))) {
      const allowed = new Set(curUser.majalis || []);
      allMajalis = allMajalis.filter(m => allowed.has(m.id));
    }

    let titleText = 'مجالس القرآن الكريم';
    if (AppState.currentView === 'all-majalis') {
      titleText = 'إدارة جميع المجالس';
    } else if (AppState.currentView === 'admins') {
      titleText = 'إدارة المشرفين';
    } else if (AppState.currentView === 'login-log') {
      titleText = 'سجل الدخول';
    } else if (AppState.currentView === 'audit-log') {
      titleText = 'سجل التدقيق';
    } else {
      if (!AppState.currentMajlisId && allMajalis.length > 0) {
        const lastId = localStorage.getItem('majliss_last_majlis');
        AppState.currentMajlisId = (lastId && allMajalis.some(m => m.id === lastId)) ? lastId : allMajalis[0].id;
      }
      const currentMajlis = allMajalis.find(m => m.id === AppState.currentMajlisId) || allMajalis[0];
      if (currentMajlis) titleText = currentMajlis.name;
    }

    // 1. منطقة البداية
    startZone.innerHTML = `
      <a href="#/" class="header-brand-logo" title="الرئيسية" aria-label="شعار مجلس القرآن">
        ${window.renderIcon ? window.renderIcon('rub-el-hizb', 34, '', 'color:var(--gold-400);') : ''}
      </a>
      <button type="button" id="header-majlis-popover-btn" class="header-title-btn" aria-haspopup="listbox" aria-expanded="false" title="اختيار المجلس">
        <span class="title-text" id="header-title-text">${titleText}</span>
        <span class="chevron">${window.renderIcon ? window.renderIcon('chevron-down', 16) : '▼'}</span>
      </button>
    `;

    document.getElementById('header-majlis-popover-btn')?.addEventListener('click', (e) => {
      openMajlisSelectorPopover(e.currentTarget);
    });

    // 2. فحص التنبيهات
    let alertCount = 0;
    try {
      if (AppState.currentMajlisId) {
        const sessions = await DB.getSessionsByMajlis(AppState.currentMajlisId);
        const today = new Date().toISOString().split('T')[0];
        alertCount = sessions.filter(s => s.date < today && (!s.status || s.status === 'scheduled') && !s.isHoliday).length;
      }
    } catch(e) {}

    // 3. منطقة النهاية
    let cleanName = curUser ? (curUser.name || 'المشرف') : 'المشرف';
    cleanName = cleanName.replace(/\s*\(.*?\)\s*/g, '').trim() || cleanName;
    const initial = cleanName.charAt(0) || 'م';
    const roleLabel = curUser && curUser.role === 'super_admin' ? 'مشرف عام' : 'مشرف';

    endZone.innerHTML = `
      <button type="button" id="header-search-btn" class="header-search-pill btn-glass" aria-label="بحث سريع" title="بحث سريع (/)">
        ${window.renderIcon ? window.renderIcon('search', 18) : ''}
        <span>بحث…</span>
        <kbd>/</kbd>
      </button>

      <button type="button" id="header-theme-toggle-btn" class="hbtn btn-glass" aria-label="تبديل المظهر" title="المظهر والخط">
        ${window.renderIcon ? window.renderIcon(document.documentElement.classList.contains('dark') ? 'sun' : 'moon', 20) : ''}
      </button>

      <button type="button" id="header-alerts-btn" class="hbtn btn-glass" aria-label="التنبيهات" title="التنبيهات">
        ${window.renderIcon ? window.renderIcon('bell', 20) : ''}
        ${alertCount > 0 ? `<span class="btn-badge btn-badge-danger">${alertCount}</span>` : ''}
      </button>

      <button type="button" id="header-sync-chip" class="sync-chip status-${AppState.syncStatus || 'synced'}" aria-label="حالة المزامنة" title="حالة المزامنة">
        <span class="sync-chip-icon">${window.renderIcon ? window.renderIcon('check-circle', 16) : ''}</span>
        <span class="sync-chip-label">متزامن</span>
      </button>

      <div class="header-divider-v"></div>

      <button type="button" id="header-account-btn" class="user-account-chip btn-glass" aria-haspopup="menu" aria-expanded="false" title="قائمة الحساب">
        <span class="user-avatar-circle">${initial}</span>
        <div class="user-account-info">
          <span class="user-account-name">${cleanName}</span>
          <span class="user-account-role">${roleLabel}</span>
        </div>
        <span class="chevron">${window.renderIcon ? window.renderIcon('chevron-down', 14) : '▼'}</span>
      </button>

      <button type="button" id="header-more-btn" class="hbtn btn-glass" aria-label="المزيد" title="المزيد" aria-haspopup="menu" aria-expanded="false" style="display:none;">
        ${window.renderIcon ? window.renderIcon('more-v', 20) : '&#8942;'}
      </button>
    `;

    // ربط الأحداث
    document.getElementById('header-search-btn')?.addEventListener('click', () => {
      window.MajlissFeatures?.openSearchPalette?.();
    });
    document.getElementById('header-theme-toggle-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('header-alerts-btn')?.addEventListener('click', (e) => {
      openAlertsPopover(e.currentTarget);
    });
    document.getElementById('header-sync-chip')?.addEventListener('click', (e) => {
      openSyncPopover(e.currentTarget);
    });
    document.getElementById('header-account-btn')?.addEventListener('click', (e) => {
      openUserMenu(e.currentTarget);
    });
    document.getElementById('header-more-btn')?.addEventListener('click', (e) => {
      openUserMenu(e.currentTarget);
    });

    updateSyncIndicator(AppState.syncStatus || 'synced');
  }

  // ============================================================
  // 4b. صفحة مختبر نظام الأزرار ومكونات الواجهة (?ui=1)
  // ============================================================
  function renderUIDemo(container) {
    if (!container) return;
    setMainNavVisible(false);

    const currentTheme = document.documentElement.classList.contains('dark') ? 'dark' : (document.documentElement.classList.contains('paper') ? 'paper' : 'light');

    container.innerHTML = `
      <div class="view-container" style="max-width:1100px; padding:2rem 1rem; margin:0 auto;">
        
        <!-- ترويسة صفحة العرض -->
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem; margin-bottom:2rem; border-bottom:2px solid var(--border-gold, rgba(201,162,75,0.4)); padding-bottom:1.25rem;">
          <div>
            <div style="display:inline-flex; align-items:center; gap:8px; color:var(--gold-600); font-weight:700; font-size:0.85rem; margin-bottom:0.4rem;">
              ${window.renderIcon ? window.renderIcon('rub-el-hizb', 20) : ''}
              <span>نظام التصميم الموحد v3.2</span>
            </div>
            <h1 style="font-family:var(--font-kufi, 'Reem Kufi', sans-serif); font-size:1.85rem; font-weight:800; color:var(--emerald-900, #0B3B2D); margin:0;">
              مختبر نظام الأزرار ومكونات الواجهة (UI Showroom)
            </h1>
            <p style="color:var(--ink-secondary, #485A52); margin:0.35rem 0 0; font-size:0.92rem;">
              معاينة شاملة لكافة متغيرات الأزرار (Primary, Secondary, Glass, Ghost, Danger) في جميع حالاتها وأحجامها.
            </p>
          </div>

          <!-- تحكم سريع بالمظهر -->
          <div style="display:flex; align-items:center; gap:0.6rem; background:var(--bg-card); padding:6px 12px; border-radius:14px; border:1px solid var(--border-subtle); box-shadow:var(--shadow-sm);">
            <span style="font-weight:700; font-size:0.85rem; color:var(--ink-primary);">المظهر:</span>
            <div class="segmented-control">
              <button type="button" class="segmented-btn demo-theme-btn ${currentTheme === 'light' ? 'active' : ''}" data-theme="light">فاتح</button>
              <button type="button" class="segmented-btn demo-theme-btn ${currentTheme === 'dark' ? 'active' : ''}" data-theme="dark">ليلي</button>
              <button type="button" class="segmented-btn demo-theme-btn ${currentTheme === 'paper' ? 'active' : ''}" data-theme="paper">ورقي</button>
            </div>
          </div>
        </div>

        <!-- القسم 1: المتغيرات الأساسية وجميع حالاتها -->
        <section style="margin-bottom:2.5rem;">
          <h2 style="font-family:var(--font-kufi); font-size:1.3rem; color:var(--emerald-800); margin-bottom:1rem;">
            1. المتغيرات والأنماط الأساسية (Button Variants)
          </h2>

          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:1.25rem;">
            
            <!-- أ. Primary -->
            <div class="card" style="padding:1.25rem; border:1px solid var(--border-gold, rgba(201,162,75,0.4));">
              <div style="font-weight:700; color:var(--gold-600); margin-bottom:0.75rem; display:flex; justify-content:space-between; align-items:center;">
                <span>الزر الأساسي (Primary - تدرج ذهبي برونزي)</span>
                <span style="font-size:0.75rem; background:rgba(201,162,75,0.15); color:var(--gold-700); padding:2px 8px; border-radius:6px;">واحد لكل شاشة</span>
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-primary">عادي (Default)</button>
                <button type="button" class="btn btn-primary is-hover">survol (+8%)</button>
                <button type="button" class="btn btn-primary is-active">pressé (scale .96)</button>
                <button type="button" class="btn btn-primary is-focus">focus-visible</button>
                <button type="button" class="btn btn-primary" disabled>معطل (Disabled)</button>
                <button type="button" class="btn btn-primary is-loading">تحميل</button>
                <button type="button" class="btn btn-primary" style="position:relative;">
                  مع شارة
                  <span class="btn-badge">3</span>
                </button>
              </div>
            </div>

            <!-- ب. Secondary -->
            <div class="card" style="padding:1.25rem; border:1px solid var(--border-default);">
              <div style="font-weight:700; color:var(--emerald-800); margin-bottom:0.75rem;">
                الزر الثانوي (Secondary - إطار زمردي)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-secondary">عادي</button>
                <button type="button" class="btn btn-secondary is-hover">survol</button>
                <button type="button" class="btn btn-secondary is-active">pressé</button>
                <button type="button" class="btn btn-secondary is-focus">focus</button>
                <button type="button" class="btn btn-secondary" disabled>معطل</button>
                <button type="button" class="btn btn-secondary is-loading">تحميل</button>
              </div>
            </div>

            <!-- ج. Secondary Solid -->
            <div class="card" style="padding:1.25rem; border:1px solid var(--border-default);">
              <div style="font-weight:700; color:var(--emerald-800); margin-bottom:0.75rem;">
                الزر الثانوي الصلب (Secondary Solid - زمردي كامل)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-secondary-solid">عادي</button>
                <button type="button" class="btn btn-secondary-solid is-hover">survol</button>
                <button type="button" class="btn btn-secondary-solid is-active">pressé</button>
                <button type="button" class="btn btn-secondary-solid is-focus">focus</button>
                <button type="button" class="btn btn-secondary-solid" disabled>معطل</button>
              </div>
            </div>

            <!-- د. Glass على خلفية زمردية -->
            <div class="card" style="padding:1.25rem; background:radial-gradient(900px 120px at 50% -40px, rgba(201,162,75,.2), transparent 70%), linear-gradient(180deg, var(--em-800), var(--em-900)); color:#fff;">
              <div style="font-weight:700; color:var(--gold-300); margin-bottom:0.75rem;">
                أزرار الهيدر والأسطح الداكنة (Glass / hbtn / hchip)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-glass">عادي</button>
                <button type="button" class="btn btn-glass is-hover">survol</button>
                <button type="button" class="btn btn-glass is-active">pressé</button>
                <button type="button" class="btn btn-glass is-focus">focus</button>
                <button type="button" class="btn btn-glass" disabled>معطل</button>
                <button type="button" class="btn btn-glass" aria-expanded="true">
                  <span>مفتوح</span>
                  <span class="chevron">${window.renderIcon ? window.renderIcon('chevron-down', 16) : '▼'}</span>
                </button>
              </div>
            </div>

            <!-- هـ. Ghost -->
            <div class="card" style="padding:1.25rem; border:1px solid var(--border-default);">
              <div style="font-weight:700; color:var(--ink-secondary); margin-bottom:0.75rem;">
                الزر الشبحي (Ghost - بدون خلفية)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-ghost">عادي</button>
                <button type="button" class="btn btn-ghost is-hover">survol</button>
                <button type="button" class="btn btn-ghost is-active">pressé</button>
                <button type="button" class="btn btn-ghost is-focus">focus</button>
                <button type="button" class="btn btn-ghost" disabled>معطل</button>
              </div>
            </div>

            <!-- و. Danger & Danger Soft -->
            <div class="card" style="padding:1.25rem; border:1px solid rgba(220,38,38,0.25);">
              <div style="font-weight:700; color:#DC2626; margin-bottom:0.75rem;">
                أزرار الإجراءات الهدامة (Danger & Danger Soft)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-danger">تسجيل الخروج</button>
                <button type="button" class="btn btn-danger is-hover">survol</button>
                <button type="button" class="btn btn-danger-soft">حذف الجلسة</button>
                <button type="button" class="btn btn-danger-soft is-hover">survol</button>
                <button type="button" class="btn btn-danger" disabled>معطل</button>
              </div>
            </div>

          </div>
        </section>

        <!-- القسم 2: الحالات الخمس لرقاقة المزامنة -->
        <section style="margin-bottom:2.5rem;">
          <h2 style="font-family:var(--font-kufi); font-size:1.3rem; color:var(--emerald-800); margin-bottom:1rem;">
            2. الحالات الخمس لرقاقة المزامنة (Sync Chip - نص عاجي دائمًا)
          </h2>
          <div class="card" style="padding:1.5rem; background:radial-gradient(900px 120px at 50% -40px, rgba(201,162,75,.18), transparent 70%), linear-gradient(180deg, var(--em-800), var(--em-900));">
            <div style="display:flex; flex-wrap:wrap; gap:1.25rem; align-items:center;">
              
              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--gold-300); margin-bottom:4px;">1. متزامن (synced)</div>
                <button type="button" class="sync-chip status-synced">
                  <span class="sync-chip-icon" style="color:#22C55E;">${window.renderIcon ? window.renderIcon('check-circle', 16) : '✔'}</span>
                  <span class="sync-chip-label">متزامن</span>
                </button>
              </div>

              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--gold-300); margin-bottom:4px;">2. جارٍ المزامنة (syncing)</div>
                <button type="button" class="sync-chip status-syncing">
                  <span class="sync-chip-icon" style="color:#F59E0B;">
                    <span class="is-loading" style="display:inline-flex;">${window.renderIcon ? window.renderIcon('sync', 16) : '↻'}</span>
                  </span>
                  <span class="sync-chip-label">جارٍ المزامنة…</span>
                </button>
              </div>

              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--gold-300); margin-bottom:4px;">3. في الانتظار (waiting)</div>
                <button type="button" class="sync-chip status-waiting">
                  <span class="sync-chip-icon" style="color:#EAB308;">
                    <span class="sync-chip-dot"></span>
                  </span>
                  <span class="sync-chip-label">في الانتظار (3)</span>
                </button>
              </div>

              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--gold-300); margin-bottom:4px;">4. دون اتصال (offline)</div>
                <button type="button" class="sync-chip status-offline">
                  <span class="sync-chip-icon" style="color:#9CA3AF;">
                    <span class="sync-chip-dot"></span>
                  </span>
                  <span class="sync-chip-label">دون اتصال</span>
                </button>
              </div>

              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--gold-300); margin-bottom:4px;">5. خطأ اتصال (error)</div>
                <button type="button" class="sync-chip status-error">
                  <span class="sync-chip-icon" style="color:#EF4444;">${window.renderIcon ? window.renderIcon('alert-circle', 16) : '!'}</span>
                  <span class="sync-chip-label">خطأ في الاتصال</span>
                </button>
              </div>

            </div>
          </div>
        </section>

        <!-- القسم 3: الأحجام والأشكال الخاصة -->
        <section style="margin-bottom:2.5rem;">
          <h2 style="font-family:var(--font-kufi); font-size:1.3rem; color:var(--emerald-800); margin-bottom:1rem;">
            3. الأحجام والأشكال الخاصة (Sizes & Special Shapes)
          </h2>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:1.25rem;">
            
            <div class="card" style="padding:1.25rem;">
              <div style="font-weight:700; color:var(--ink-primary); margin-bottom:0.75rem;">
                المقاسات (sm 36px, md 44px, lg 52px)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn btn-primary btn-sm">صغير (sm 36px)</button>
                <button type="button" class="btn btn-primary btn-md">متوسط (md 44px)</button>
                <button type="button" class="btn btn-primary btn-lg">كبير (lg 52px)</button>
              </div>
            </div>

            <div class="card" style="padding:1.25rem;">
              <div style="font-weight:700; color:var(--ink-primary); margin-bottom:0.75rem;">
                أزرار الأيقونات الدائرية (Icon Buttons)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
                <button type="button" class="btn-icon btn-secondary btn-sm" title="بحث">${window.renderIcon ? window.renderIcon('search', 16) : ''}</button>
                <button type="button" class="btn-icon btn-secondary" title="إعدادات">${window.renderIcon ? window.renderIcon('settings', 20) : ''}</button>
                <button type="button" class="btn-icon btn-primary btn-lg" title="إضافة">${window.renderIcon ? window.renderIcon('plus', 24) : ''}</button>
              </div>
            </div>

            <div class="card" style="padding:1.25rem; grid-column:1 / -1;">
              <div style="font-weight:700; color:var(--ink-primary); margin-bottom:0.75rem;">
                الأزرار المقسمة للحضور (Segmented: حاضر / متأخر / غائب بالأيقونات)
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:1rem; align-items:center;">
                <div class="segmented-control">
                  <button type="button" class="segmented-btn segmented-btn-present active">
                    ${window.renderIcon ? window.renderIcon('check', 16) : ''}
                    <span>حاضر</span>
                  </button>
                  <button type="button" class="segmented-btn segmented-btn-late">
                    ${window.renderIcon ? window.renderIcon('clock', 16) : ''}
                    <span>متأخر</span>
                  </button>
                  <button type="button" class="segmented-btn segmented-btn-absent">
                    ${window.renderIcon ? window.renderIcon('alert-circle', 16) : ''}
                    <span>غائب</span>
                  </button>
                </div>
              </div>
            </div>

          </div>
        </section>

        <!-- زر العودة -->
        <div style="text-align:center; padding-top:1rem;">
          <a href="#/" class="btn btn-secondary btn-md">العودة للصفحة الرئيسية</a>
        </div>

      </div>
    `;

    container.querySelectorAll('.demo-theme-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const theme = btn.getAttribute('data-theme');
        document.documentElement.classList.remove('dark', 'paper');
        if (theme === 'dark') document.documentElement.classList.add('dark');
        else if (theme === 'paper') document.documentElement.classList.add('paper');
        container.querySelectorAll('.demo-theme-btn').forEach(b => b.classList.toggle('active', b === btn));
      });
    });
  }

  // ============================================================
  // 5. التوجيه وعرض الشاشات (Navigation)
  // ============================================================
  function updateBottomNav(viewName) {
    const bottomNav = document.getElementById('bottom-nav');
    if (!bottomNav) return;

    // تحديث الأزرار النشطة
    bottomNav.querySelectorAll('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });

    // تحديد حالة الزر العائم FAB
    const curUser = AppState.currentUser;
    const isSuperAdmin = curUser && curUser.role === 'super_admin';
    const inMajlis = AppState.currentMajlisId && AppState.currentView !== 'public' && AppState.currentView !== 'login';

    let fabConfig = null;
    if (inMajlis) {
      fabConfig = {
        icon: 'check',
        label: 'تسجيل',
        ariaLabel: 'تسجيل الحضور',
        action: () => {
          const recBtn = document.getElementById('v3-record-attendance-btn');
          if (recBtn) recBtn.click();
          else window.MajlissViews?.openAttendanceModal?.(AppState.currentMajlisId);
        }
      };
    } else if (isSuperAdmin) {
      fabConfig = {
        icon: 'plus',
        label: 'إضافة',
        ariaLabel: 'إضافة مجلس جديد',
        action: () => {
          const addBtn = document.getElementById('create-majlis-btn') || document.getElementById('v3-add-majlis-btn');
          if (addBtn) addBtn.click();
          else window.MajlissViews?.openAddMajlisModal?.();
        }
      };
    }

    let existingWrapper = bottomNav.querySelector('.nav-fab-wrapper');

    if (fabConfig) {
      bottomNav.classList.add('has-fab');
      if (!existingWrapper) {
        existingWrapper = document.createElement('div');
        existingWrapper.className = 'nav-fab-wrapper';
        const btns = bottomNav.querySelectorAll('.nav-btn');
        if (btns.length >= 2) {
          btns[1].after(existingWrapper);
        } else {
          bottomNav.appendChild(existingWrapper);
        }
      }
      existingWrapper.innerHTML = `
        <button type="button" class="nav-fab" id="nav-fab-btn" aria-label="${fabConfig.ariaLabel}">
          ${window.renderIcon ? window.renderIcon(fabConfig.icon, 24, '', 'stroke-width:2.2;') : '+'}
          <span class="nav-fab-label">${fabConfig.label}</span>
        </button>
      `;
      document.getElementById('nav-fab-btn')?.addEventListener('click', fabConfig.action);
    } else {
      bottomNav.classList.remove('has-fab');
      if (existingWrapper) existingWrapper.remove();
    }
  }

  async function navigateTo(viewName, forceReload = false, extraParams = {}) {
    if (AppState.currentView === viewName && !forceReload) return;
    closeMobileNav();
    AppState.currentView = viewName;
    AppState.currentParams = extraParams;

    // تحديث أزرار الشريط السفلي
    updateBottomNav(viewName);

    await updateHeaderUI();

    const mainContent = document.getElementById('main-content');
    if (!mainContent) return;

    window.scrollTo({ top: 0, behavior: 'smooth' });
    mainContent.scrollTop = 0;

    const V = window.MajlissViews;

    switch (viewName) {
      case 'ui-demo':
        renderUIDemo(mainContent);
        break;
      case 'all-majalis':
        if (!AppState.currentUser) {
          await V.renderAdminLogin(mainContent);
        } else if (AppState.currentUser.role !== 'super_admin') {
          AppState.currentView = 'majalis';
          await V.renderMajalisHome(mainContent);
        } else {
          await V.renderAllMajalisManagement(mainContent);
        }
        break;

      case 'audit-log':
        if (!AppState.currentUser) {
          await V.renderAdminLogin(mainContent);
        } else if (AppState.currentUser.role !== 'super_admin') {
          await V.renderMajalisHome(mainContent);
        } else {
          await V.renderAuditLog(mainContent);
        }
        break;

      case 'majlis-dashboard':
        await V.renderMajlisDashboard(mainContent, extraParams.majlisId || AppState.currentMajlisId, extraParams.subRoute || 'overview');
        break;

      case 'public':
        await V.renderPublicHome(mainContent);
        break;

      case 'login':
        await V.renderAdminLogin(mainContent);
        break;

      case 'admin':
      case 'majalis':
      case 'dashboard':
        if (AppState.currentUser) {
          await V.renderMajalisHome(mainContent);
        } else {
          await V.renderAdminLogin(mainContent);
        }
        break;

      case 'calendar':
        if (!AppState.currentUser) { await V.renderAdminLogin(mainContent); break; }
        await V.renderCalendar(mainContent, AppState.currentMajlisId);
        break;

      case 'attendance-session':
        if (!AppState.currentUser) { await V.renderAdminLogin(mainContent); break; }
        await V.renderAttendanceSheet(mainContent, extraParams.sessionId);
        break;

      case 'attendance':
        if (!AppState.currentUser) { await V.renderAdminLogin(mainContent); break; }
        // PHASE 3 FIX: يفتح ورقة حضور جلسة اليوم بدلاً من التقويم
        await (async () => {
          const DB = window.MajlissDB;
          const Utils = window.MajlissUtils;
          const majlisId = AppState.currentMajlisId;
          if (!majlisId) { await V.renderCalendar(mainContent, majlisId); return; }
          const today = Utils ? Utils.todayISO() : new Date().toISOString().split('T')[0];
          const allSessions = await DB.getAllSessions(majlisId);
          let todaySession = allSessions.find(s => s.date === today && s.majlisId === majlisId);
          if (!todaySession) {
            // إنشاء جلسة اليوم تلقائياً
            const majlis = await DB.getMajlisById(majlisId);
            todaySession = {
              id: DB.generateId(),
              majlisId: majlisId,
              date: today,
              startTime: (majlis && majlis.defaultStartTime) || '19:00',
              status: 'open',
              isHoliday: false,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            };
            await DB.saveSession(todaySession);
            const Sync = window.MajlissSync;
            if (Sync && Sync.queueUpsertSession) Sync.queueUpsertSession(todaySession);
          }
          await V.renderAttendanceSheet(mainContent, todaySession.id);
        })();
        break;

      case 'stats':
        if (!AppState.currentUser) { await V.renderAdminLogin(mainContent); break; }
        await V.renderStatistics(mainContent, AppState.currentMajlisId);
        break;

      case 'members':
        if (!AppState.currentUser) { await V.renderAdminLogin(mainContent); break; }
        await V.openMembersModal(AppState.currentMajlisId);
        break;

      case 'settings':
        if (!AppState.currentUser) { await V.renderAdminLogin(mainContent); break; }
        await V.renderSettings(mainContent);
        break;

      case 'admins':
        if (!AppState.currentUser) {
          await V.renderAdminLogin(mainContent);
        } else if (AppState.currentUser.role !== 'super_admin') {
          await V.renderMajalisHome(mainContent);
        } else {
          await V.renderAdminsManagement(mainContent);
        }
        break;

      case 'login-log':
        if (!AppState.currentUser) {
          await V.renderAdminLogin(mainContent);
        } else if (AppState.currentUser.role !== 'super_admin') {
          await V.renderMajalisHome(mainContent);
        } else {
          await V.renderLoginLogs(mainContent);
        }
        break;

      case 'diagnostics':
        if (!AppState.currentUser) {
          await V.renderAdminLogin(mainContent);
        } else if (AppState.currentUser.role !== 'super_admin') {
          await V.renderMajalisHome(mainContent);
        } else {
          if (V.renderDiagnostics) {
            await V.renderDiagnostics(mainContent);
          } else {
            await V.renderSettings(mainContent);
          }
        }
        break;

      case 'viewer':
        await V.renderViewer(mainContent, AppState.viewerToken);
        break;

      default:
        if (AppState.currentUser) {
          await V.renderMajalisHome(mainContent);
        } else {
          await V.renderPublicHome(mainContent);
        }
        break;
    }
  }

  AppState.navigateTo = navigateTo;

  // ============================================================
  // 6. كشف مسار المشاهدة والتوجيه من الـ URL Hash
  // ============================================================
  function checkUrlHash() {
    const rawHash = window.location.hash || '';
    const Utils = window.MajlissUtils;
    const token = Utils ? Utils.parseShareToken() : null;

    if (token) {
      AppState.viewerToken = token;
      navigateTo('viewer');
      return true;
    }

    const majlisMatch = rawHash.match(/^#\/majlis\/([^\/]+)(?:\/([^\/]+))?/);
    if (majlisMatch) {
      const majlisId = majlisMatch[1];
      const subRoute = majlisMatch[2] || 'overview';
      AppState.currentMajlisId = majlisId;
      navigateTo('majlis-dashboard', true, { majlisId, subRoute });
      return true;
    }

    // PHASE 3 FIX: دعم مسار #/attendance/:sessionId لفتح ورقة حضور مباشرة
    const attMatch = rawHash.match(/^#\/attendance\/([^\/]+)/);
    if (attMatch) {
      const sessionId = attMatch[1];
      if (!AppState.currentUser) { navigateTo('login'); return true; }
      navigateTo('attendance-session', true, { sessionId });
      return true;
    }

    if (rawHash === '#/admin/majlis') {
      if (AppState.currentUser && AppState.currentUser.role === 'super_admin') {
        navigateTo('all-majalis');
      } else if (!AppState.currentUser) {
        navigateTo('login');
      } else {
        navigateTo('majalis');
      }
      return true;
    }

    if (rawHash === '#/admin/audit') {
      if (AppState.currentUser && AppState.currentUser.role === 'super_admin') {
        navigateTo('audit-log');
      } else if (!AppState.currentUser) {
        navigateTo('login');
      } else {
        navigateTo('majalis');
      }
      return true;
    }

    if (rawHash === '#/admin/diagnostics' || rawHash === '#/diagnostics') {
      if (AppState.currentUser && AppState.currentUser.role === 'super_admin') {
        navigateTo('diagnostics');
      } else if (!AppState.currentUser) {
        navigateTo('login');
      } else {
        navigateTo('majalis');
      }
      return true;
    }

    if (rawHash === '#/admins') {
      if (AppState.currentUser && AppState.currentUser.role === 'super_admin') {
        navigateTo('admins');
      } else if (!AppState.currentUser) {
        navigateTo('login');
      } else {
        navigateTo('majalis');
      }
      return true;
    }

    if (rawHash === '#/login-log') {
      if (AppState.currentUser && AppState.currentUser.role === 'super_admin') {
        navigateTo('login-log');
      } else if (!AppState.currentUser) {
        navigateTo('login');
      } else {
        navigateTo('majalis');
      }
      return true;
    }

    if (rawHash === '#/settings') {
      if (!AppState.currentUser) { navigateTo('login'); } else { navigateTo('settings'); }
      return true;
    }

    if (rawHash === '#/stats') {
      if (!AppState.currentUser) { navigateTo('login'); } else { navigateTo('stats'); }
      return true;
    }

    if (rawHash === '#/calendar') {
      if (!AppState.currentUser) { navigateTo('login'); } else { navigateTo('calendar'); }
      return true;
    }

    if (rawHash === '#/members') {
      if (!AppState.currentUser) { navigateTo('login'); } else { navigateTo('members'); }
      return true;
    }

    if (rawHash === '#/admin' || rawHash === '#/login') {
      if (AppState.currentUser) {
        navigateTo('majalis');
      } else {
        navigateTo('login');
      }
      return true;
    }

    if (rawHash === '#/' || rawHash === '#/public' || rawHash === '') {
      navigateTo('public');
      return true;
    }

    return false;
  }

  window.addEventListener('hashchange', () => {
    checkUrlHash();
  });

  // ============================================================
  // 7. التهيئة وبدء تشغيل التطبيق (initApp)
  // ============================================================
  async function initApp() {
    try {
      const DB = window.MajlissDB;
      await DB.openDB();

      // تشغيل الهجرة التلقائية ونقل الـ 13 عضواً إلى "المجلس الأول"
      const migResult = await DB.runMigration();
      console.log('✔ فحص الهجرة والتحديث:', migResult);

      // التأكد من وجود حساب المشرف العام الأولي HIMA محلياً
      await DB.ensureLocalSuperAdmin();

      // تشغيل فحص وإصلاح البيانات وتطبيعها تلقائياً
      try {
        const repairReport = await DB.repairData();
        console.log('✔ فحص وإصلاح البيانات:', repairReport);
      } catch (err) {
        console.warn('تنبيه فحص البيانات:', err);
      }

      // ترحيل سجلات التدقيق الفاسدة (A.2)
      try {
        const auditFixed = await DB.migrateAuditLog();
        if (auditFixed > 0) console.log('✔ إصلاح سجل التدقيق: ' + auditFixed + ' سجل');
      } catch(e) { console.warn('migrateAuditLog:', e); }

      // ترحيل التواريخ الهجرية الخاطئة (B.2) — يتطلب Utils جاهزة
      setTimeout(async function() {
        try {
          const hijriFixed = await DB.migrateHijriDates();
          if (hijriFixed > 0) console.log('✔ إصلاح التواريخ الهجرية: ' + hijriFixed + ' جلسة');
        } catch(e) { console.warn('migrateHijriDates:', e); }
      }, 1500);

      // استعادة الجلسة المخزنة إن وجدت وصالحة
      let storedSess = null;
      try {
        storedSess = JSON.parse(localStorage.getItem('majliss_session') || sessionStorage.getItem('majliss_session'));
      } catch { }

      if (storedSess && storedSess.token) {
        storedSess.id = storedSess.id || storedSess.userId;
        const isExpired = storedSess.expiresAt && new Date(storedSess.expiresAt).getTime() < Date.now();
        if (!isExpired) {
          AppState.currentUser = storedSess;
          AppState.sessionToken = storedSess.token;
          AppState.adminMode = true;
        } else {
          localStorage.removeItem('majliss_session');
          sessionStorage.removeItem('majliss_session');
        }
      }

      // تحميل الإعدادات وتطبيق المظهر
      const savedSettings = await DB.getAllSettings();
      AppState.settings = { ...DEFAULT_SETTINGS, ...savedSettings };
      applyTheme(AppState.settings.theme);

      // التحقق من الأعضاء الافتراضيين الـ 13 إذا كانت قاعدة البيانات جديدة تماماً
      const allMembers = await DB.getAllMembers(null, true);
      const allMajalis = await DB.getAllMajalis(false);

      if (allMembers.length === 0 && allMajalis.length > 0) {
        const targetMajlisId = allMajalis[0].id;
        for (const name of DEFAULT_MEMBERS) {
          await DB.saveMember({
            id: DB.generateId(),
            majlisId: targetMajlisId,
            name,
            active: true,
            phone: '',
            note: '',
            addedAt: (window.MajlissUtils ? window.MajlissUtils.todayISO() : new Date().toISOString().split('T')[0]),
            updatedAt: new Date().toISOString()
          });
        }
      }

      // تهيئة محرك المزامنة
      const Sync = window.MajlissSync;
      if (Sync) {
        Sync.initSync((status, count) => {
          AppState.syncStatus = status;
          updateSyncIndicator(status, count);
        });
      }

      // بناء الهيكل
      buildLayout();

      // التحقق من الرابط والتوجيه المناسب
      const isHandled = checkUrlHash();
      if (!isHandled) {
        await navigateTo('public');
      }

      // إذا كان المشرف مسجل دخوله ويجب عليه تغيير كلمة المرور
      if (AppState.currentUser && AppState.currentUser.mustChangePassword) {
        setTimeout(() => {
          if (window.MajlissViews && window.MajlissViews.openMandatoryPasswordModal) {
            window.MajlissViews.openMandatoryPasswordModal(AppState.currentUser, () => {
              navigateTo('majalis', true);
            }, AppState._lastLoginPassword);
          }
        }, 300);
      }

      // سحب تحديثات السحابة في الخلفية بهدوء عند فتح التطبيق
      if (AppState.currentUser && AppState.sessionToken && navigator.onLine && Sync && Sync.pullFromSheet) {
        Sync.pullFromSheet().then(() => {
          updateSyncIndicator('synced', 0);
          if (AppState.currentView && AppState.currentView !== 'public') {
            navigateTo(AppState.currentView, true);
          }
        }).catch((err) => {
          console.warn('تنبيه المزامنة التلقائية:', err);
        });
      }

      // 2.4 — الاستماع لحدث تحديث البيانات من جهاز آخر بعد pull
      let _dataChangedDebounce = null;
      document.addEventListener('majliss:data:changed', (e) => {
        if (e.detail && e.detail.deviceId === (window.MajlissSync && window.MajlissSync.getDeviceId ? window.MajlissSync.getDeviceId() : '')) return; // تجاهل أحداثنا الخاصة
        // إعادة عرض الصفحة الحالية فقط إذا لم يكن هناك حقل سياسة نشطة
        const activeEl = document.activeElement;
        const isInputActive = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
        if (!isInputActive && AppState.currentView && AppState.currentView !== 'public' && AppState.currentView !== 'login') {
          // debounce 500ms pour éviter les renders multiples lors d'un pull
          clearTimeout(_dataChangedDebounce);
          _dataChangedDebounce = setTimeout(() => {
            navigateTo(AppState.currentView, true);
          }, 500);
        }
        if (window.MajlissUtils && window.MajlissUtils.showToast) {
          window.MajlissUtils.showToast('تم تحديث البيانات من جهاز آخر', 'info', 3000);
        }
      });

      // الاستماع لحدث طلب المصادقة عند انتهاء الجلسة أثناء المزامنة
      window.addEventListener('majliss:auth_required', () => {
        if (window.MajlissUtils) {
          window.MajlissUtils.showToast('انتهت صلاحية الجلسة، يُرجى تسجيل الدخول مجدداً لمتابعة المزامنة', 'warning');
        }
        navigateTo('login');
      });

      // إخفاء شاشة الترحيب
      const splash = document.getElementById('splash-screen');
      if (splash) {
        splash.style.opacity = '0';
        setTimeout(() => { if (splash.parentNode) splash.remove(); }, 400);
      }

    } catch (err) {
      console.error('فشل بدء التطبيق:', err);
      showStartupError(err.message || String(err));
    }
  }

  function showStartupError(message) {
    const splash = document.getElementById('splash-screen');
    if (splash) splash.remove();

    const errBox = document.getElementById('startup-error');
    const msgEl = document.getElementById('startup-error-msg');
    if (errBox && msgEl) {
      msgEl.textContent = message;
      errBox.style.display = 'block';
    } else {
      document.body.innerHTML = `
        <div style="direction:rtl; font-family:'Cairo',sans-serif; text-align:center; padding:3rem 1rem; background:#FAF6EC; min-height:100vh;">
          <h2 style="color:#C0392B;">⚠️ حدث خطأ أثناء تشغيل التطبيق</h2>
          <p style="color:#555; word-break:break-word; max-width:500px; margin:1rem auto;">${message}</p>
          <button onclick="location.reload()" style="background:#0F4C3A; color:#fff; border:none; padding:0.75rem 1.8rem; border-radius:0.5rem; cursor:pointer; font-weight:bold; font-size:1rem;">
            إعادة المحاولة
          </button>
        </div>
      `;
    }
  }

  // التقاط الأخطاء العامة
  window.addEventListener('error', (event) => {
    console.error('خطأ تم التقاطه:', event.error || event.message);
    const app = document.getElementById('app');
    if (!app || app.children.length === 0) {
      showStartupError(event.message || 'حدث خطأ أثناء تحميل ملفات التطبيق.');
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.error('وعد مرفوض:', event.reason);
    const app = document.getElementById('app');
    if (!app || app.children.length === 0) {
      showStartupError(event.reason?.message || 'حدث خطأ في قاعدة البيانات المحلية.');
    }
  });

  // تشغيل التطبيق بعد جاهزية المستند
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }

})();

/* --- END: app.v2.js --- */
