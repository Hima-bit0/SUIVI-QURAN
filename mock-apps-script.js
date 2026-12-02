/**
 * mock-apps-script.js — Serveur Node.js factice pour tests locaux (P2.9)
 * Simule exactement le protocole Google Apps Script de l'application مجلس
 * Usage: node tests/mock-apps-script.js
 * Accès: http://localhost:3001
 */

const http = require('http');
const PORT = 3001;

// ─── État en mémoire ───────────────────────────────────────────────────────
let rev = 0;
const store = {
  majalis: [],
  members: [],
  sessions: [],
  attendance: [],
  schedules: []
};
const users = [
  { id: 'u1', username: 'HIMA', password: '0000', role: 'super_admin', name: 'المشرف العام', mustChangePassword: true }
];
const tokens = {}; // token → userId
const processedOps = new Set(); // idempotency: opId set

function generateToken() {
  return 'mock_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

function getUserByToken(token) {
  const userId = tokens[token];
  return userId ? users.find(u => u.id === userId) : null;
}

function respond(res, data, status) {
  res.writeHead(status || 200, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

// ─── Gestionnaire des actions ──────────────────────────────────────────────
function handleAction(action, payload, token) {
  const user = getUserByToken(token);

  switch (action) {

    case 'ping':
      return { status: 'ok', rev, timestamp: new Date().toISOString() };

    case 'login': {
      const u = users.find(x =>
        x.username === payload.username && x.password === payload.password
      );
      if (!u) return { error: 'بيانات الدخول غير صحيحة', code: 401 };
      const t = generateToken();
      tokens[t] = u.id;
      return {
        status: 'ok',
        token: t,
        user: { id: u.id, username: u.username, role: u.role, name: u.name,
                mustChangePassword: u.mustChangePassword, permissions: {}, majalis: ['all'] }
      };
    }

    case 'logout':
      if (token) delete tokens[token];
      return { status: 'ok' };

    case 'whoami':
      if (!user) return { error: 'غير مصرح', code: 401 };
      return { status: 'ok', user: { id: user.id, username: user.username, role: user.role, name: user.name } };

    case 'pull': {
      if (!user) return { error: 'غير مصرح', code: 401 };
      const sinceRev = payload.sinceRev || 0;
      return {
        status: 'ok',
        rev,
        majalis: store.majalis,
        members: store.members,
        sessions: store.sessions,
        attendance: store.attendance,
        schedules: store.schedules,
        deletedMajalisIds: []
      };
    }

    case 'push': {
      if (!user) return { error: 'غير مصرح', code: 401 };
      const ops = payload.ops || [];
      const results = [];
      ops.forEach(op => {
        if (op.opId && processedOps.has(op.opId)) {
          results.push({ opId: op.opId, status: 'duplicate' });
          return;
        }
        if (op.opId) processedOps.add(op.opId);
        rev++;
        // Store the data
        const type = op.action || op.type;
        if (type && store[type + 's']) {
          const arr = store[type + 's'];
          const idx = arr.findIndex(x => x.id === op.payload?.id);
          if (idx >= 0) arr[idx] = { ...arr[idx], ...op.payload, rev };
          else arr.push({ ...op.payload, rev });
        }
        results.push({ opId: op.opId, status: 'ok', rev });
      });
      return { status: 'ok', rev, results };
    }

    case 'upsertAttendance': {
      if (!user) return { error: 'غير مصرح', code: 401 };
      const records = Array.isArray(payload) ? payload : [payload];
      records.forEach(r => {
        if (!r || !r.id) return;
        const idx = store.attendance.findIndex(x => x.id === r.id);
        rev++;
        if (idx >= 0) store.attendance[idx] = { ...r, rev };
        else store.attendance.push({ ...r, rev });
      });
      return { status: 'ok', updated: records.length, rev };
    }

    case 'upsertSession': {
      if (!user) return { error: 'غير مصرح', code: 401 };
      const s = payload.session || payload;
      if (!s || !s.id) return { error: 'بيانات الجلسة ناقصة' };
      const idx = store.sessions.findIndex(x => x.id === s.id);
      rev++;
      if (idx >= 0) store.sessions[idx] = { ...s, rev };
      else store.sessions.push({ ...s, rev });
      return { status: 'ok', session: s, rev };
    }

    case 'upsertMember': {
      if (!user) return { error: 'غير مصرح', code: 401 };
      const m = payload.member || payload;
      if (!m || !m.id) return { error: 'بيانات العضو ناقصة' };
      const idx = store.members.findIndex(x => x.id === m.id);
      rev++;
      if (idx >= 0) store.members[idx] = { ...m, rev };
      else store.members.push({ ...m, rev });
      return { status: 'ok', member: m, rev };
    }

    case 'changeMyPassword': {
      if (!user) return { error: 'غير مصرح', code: 401 };
      user.password = payload.newPassword;
      user.mustChangePassword = false;
      return { status: 'ok' };
    }

    case 'testCycle': {
      // Write a test record, read it back, delete it
      if (!user) return { error: 'غير مصرح', code: 401 };
      const testId = 'test_' + Date.now();
      store.sessions.push({ id: testId, _test: true, date: new Date().toISOString().split('T')[0], rev: ++rev });
      const found = store.sessions.find(x => x.id === testId);
      store.sessions.splice(store.sessions.findIndex(x => x.id === testId), 1);
      rev++;
      return { status: 'ok', testId, found: !!found, message: 'دورة الاختبار الكاملة نجحت ✔' };
    }

    default:
      return { error: 'action غير معروفة: ' + action, code: 400 };
  }
}

// ─── خادم HTTP ────────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    res.end();
    return;
  }

  let body = '';
  req.on('data', chunk => { body += chunk.toString(); });
  req.on('end', () => {
    let parsed = {};
    try { parsed = JSON.parse(body); } catch (e) {}

    const { action, payload = {}, token = '' } = parsed;

    console.log(`[${new Date().toISOString()}] ${action || 'GET'} | token:${token ? token.slice(0, 10) + '...' : 'none'}`);

    try {
      const result = handleAction(action, payload, token);
      respond(res, result, result.code === 401 ? 401 : 200);
    } catch (err) {
      console.error('Server error:', err);
      respond(res, { error: err.message || 'خطأ داخلي' }, 500);
    }
  });
});

server.listen(PORT, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════╗');
  console.log('  ║  Mock Apps Script Server — مجلس v4       ║');
  console.log(`  ║  http://localhost:${PORT}                   ║`);
  console.log('  ║  Ctrl+C to stop                          ║');
  console.log('  ╚══════════════════════════════════════════╝');
  console.log('');
  console.log('  Test: curl -X POST http://localhost:' + PORT + ' -d \'{"action":"ping"}\'');
  console.log('');
});
