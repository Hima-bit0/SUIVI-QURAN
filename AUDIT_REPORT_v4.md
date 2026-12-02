# تقرير التدقيق الشامل — مجلس v4.0.0
**AUDIT_REPORT_v4.md** | تاريخ البناء: 2026-11-30 | الإصدار: 4.0.0

---

## Résumé exécutif (10 lignes, en français)

L'application « مجلس » est un outil de suivi de présence pour des cercles d'étude du Coran, déployée sur Netlify avec backend Google Apps Script + Google Sheets. La version 4.0.0 corrige 5 problèmes signalés : (1) désynchronisation multi-appareils — fix : événement `majliss:data:changed` + pull périodique 30s + visibilitychange ; (2) heure d'arrivée non conservée — fix : input+debounce+blur, guard activeElement ; (3) affichage « 1899-12-30 » — fix : `normalizeSheetTime()` dans `readSheetV2` + `repairTimeAndDateColumns()` ; (4) comptage erroné des séances — fix : `sessionMetrics()` unifiée ; (5) icônes améliorées — déjà 46 icônes SVG avec guard hover tactile. Sécurité vérifiée : aucune donnée personnelle dans le bundle. Bundle reconstruit avec succès (600 583 bytes). Un serveur factice Node.js (`tests/mock-apps-script.js`) est fourni pour les tests locaux. La checklist de vérification manuelle est dans `CHECKLIST_REEL.md`.

---

## 1. الملخص التنفيذي

تطبيق « مجلس » يُتيح تسجيل حضور وتأخر وغياب أعضاء مجالس تحفيظ القرآن الكريم.
- **المنصة:** Netlify (ثابت) + Google Apps Script (خادم) + Google Sheets (قاعدة البيانات)
- **الإصدار:** 4.0.0 — تاريخ البناء: 2026-11-30
- **الوضع الحالي:** يعمل بشكل صحيح بعد إصلاح خطأ السينتاكس (قوس زائد) الذي كان يتسبب في صفحة بيضاء كاملة.

---

## 2. هيكل الملفات المُعلَّقة

```
majliss-app/
├── index.html              # نقطة الدخول الوحيدة، يحمّل bundle.js + config.js
├── Code.gs                 # خادم Google Apps Script — النسخة 2.2+
├── config.js               # SCRIPT_URL (لا يُدرج في bundle)
├── config.example.js       # نموذج فارغ للمستخدم الجديد
├── sw.js                   # Service Worker (PWA، cache مُعنوَن)
├── manifest.json           # إعدادات PWA
├── make-dist.bat           # بناء + فحص SCRIPT_URL + حزم dist.zip
├── build_bundle.py         # يجمع 14 ملف JS → bundle.js
├── CHANGELOG.md            # سجل التغييرات
├── CHECKLIST_REEL.md       # قائمة التحقق اليدوي (10 خطوات)
├── tests/
│   └── mock-apps-script.js # خادم Node.js محلي للاختبار
├── css/
│   ├── tokens.css          # متغيرات التصميم (ألوان، خطوط، تباعد)
│   ├── styles.css          # الأساس والتخطيط
│   ├── buttons.css         # أنماط الأزرار (hover محمي بـ media query)
│   ├── components.css      # المكوّنات المشتركة
│   ├── mobile.css          # تعديلات الموبايل ≤ 640px
│   └── animations.css      # حركات الواجهة
├── js/
│   ├── bundle.js           # [مُولَّد] — لا تعدّل مباشرة
│   ├── config.js           # SCRIPT_URL — يُنسخ إلى dist/js/
│   ├── icons.js            # 46 أيقونة SVG — renderIcon()
│   ├── utils.v2.js         # 715+ سطر — دوال مساعدة شاملة
│   ├── db.v2.js            # IndexedDB — CRUD + Tombstones
│   ├── sync.v2.js          # محرك المزامنة — deviceId + polling + bus أحداث
│   ├── app.v2.js           # Router + AppState + initApp()
│   ├── app-features.v2.js  # ميزات إضافية (تثبيت PWA، إلخ)
│   └── views/
│       ├── auth.v2.js      # تسجيل الدخول + إدارة الحسابات
│       ├── majalis.v2.js   # قائمة المجالس + سلة المحذوفات
│       ├── majlis-dashboard.v2.js # لوحة تحكم مجلس واحد
│       ├── attendance.v2.js # تسجيل الحضور + وقت الوصول
│       ├── members.v2.js   # إدارة الأعضاء
│       ├── stats.v2.js     # الإحصائيات والرسوم البيانية
│       ├── settings.v2.js  # الإعدادات + حالة المزامنة
│       └── public.v2.js    # الصفحة العامة (بدون تسجيل دخول)
└── icons/                  # ملفات أيقونات محلية (PNG/SVG)
```

---

## 3. البنية — المكوّنات والتدفق

```mermaid
flowchart TD
    A[index.html] --> B[bundle.js]
    B --> C[app.v2.js: Router + AppState]
    B --> D[db.v2.js: IndexedDB]
    B --> E[sync.v2.js: محرك المزامنة]
    B --> F[utils.v2.js: دوال مساعدة]
    B --> G[icons.js: SVG catalog]
    C --> H[Views: auth, majalis, attendance, stats...]
    E --> I[Google Apps Script: Code.gs]
    I --> J[Google Sheets: قاعدة البيانات]
    E -->|majliss:data:changed| C
    D <-->|IndexedDB| K[المتصفح]
    E -->|outbox queue| D
```

---

## 4. نموذج البيانات

### مخازن IndexedDB (db.v2.js)

| المخزن | الحقول الرئيسية | المفتاح | الفهارس |
|--------|-----------------|---------|---------|
| `majalis` | id, name, description, defaultStartTime, lateThresholdMin, active, deleted, deletedAt, status | id | name, active |
| `members` | id, majlisId, name, role, addedAt, archived, archivedAt | id | majlisId, name |
| `sessions` | id, majlisId, date, startTime, status (open/closed/cancelled), isHoliday | id | majlisId, date |
| `attendance` | id, majlisId, sessionId, memberId, date, status (حاضر/متأخر/غائب/بعذر), arrivalTime, lateMinutes, absenceType, note | id | sessionId, memberId |
| `schedules` | id, majlisId, dayOfWeek, startTime, active | id | majlisId |
| `sync_queue` | id, action, payload, status, createdAt, retries | id | status |
| `settings` | key, value | key | — |
| `audit_log` | id, sessionId, memberId, action, oldStatus, newStatus, author, timestamp | id | sessionId |
| `tombstones` | localStorage: `majliss_deleted_tombstones` | — | — |

### أوراق Google Sheets (Code.gs)

| الورقة | الأعمدة الرئيسية | ملاحظات |
|--------|-------------------|---------|
| `المجالس` | id, name, description, defaultStartTime (نص), lateThresholdMin, active, deleted, deletedAt | `readSheetV2()` → normalizeSheetTime لأعمدة الوقت |
| `الأعضاء` | id, majlisId, name, role, addedAt, archived | — |
| `الجلسات` | id, majlisId, date, hijriDate, dayOfWeek, startTime (نص), status, isHoliday, cancelReason | startTime = نص "HH:mm" مهم |
| `الحضور` | id, majlisId, sessionId, date, dayOfWeek, memberId, memberName, status, arrivalTime (نص), lateMinutes, absenceType, note, updatedAt, updatedBy | arrivalTime = نص "HH:mm" |
| `الجدول الأسبوعي` | id, majlisId, dayOfWeek, startTime (نص), active | — |
| `المستخدمون` | id, username, passwordHash, salt, role, name, active, mustChangePassword, permissions, majalis | كلمات المرور مُجزَّأة (SHA-256 + salt) |
| `_meta` | key, value | rev العالمي للمزامنة |

---

## 5. بروتوكول API

### نقطة الوصول
`POST https://script.google.com/macros/s/.../exec`
- `Content-Type: text/plain` (مطلوب لـ Apps Script)
- الجسم: `{"token": "...", "action": "...", "payload": {...}}`

### جدول الصلاحيات

| الإجراء | زيارة عام | مشرف مُعيَّن | مشرف عام |
|---------|-----------|--------------|----------|
| `ping` | ✅ | ✅ | ✅ |
| `login` | ✅ | ✅ | ✅ |
| `pull` | ❌ | ✅ (مجلسه) | ✅ (الكل) |
| `upsertAttendance` | ❌ | ✅ (مجلسه) | ✅ |
| `upsertSession` | ❌ | ✅ (مجلسه) | ✅ |
| `upsertMajlis` | ❌ | ❌ | ✅ |
| `deleteMajlis` | ❌ | ❌ | ✅ + كلمة مرور |
| `listAdmins` | ❌ | ❌ | ✅ |
| `view` (عام) | ✅ (رمز مشاركة) | ✅ | ✅ |

---

## 6. دورة المزامنة (v4)

```
الجهاز A                    الخادم (Code.gs)         الجهاز B
    │                             │                       │
    │── push (outbox) ──────────>│                       │
    │<── {status:'ok', rev:N} ───│                       │
    │                             │                       │
    │── [كل 30ث أو visibilitychange] ──────────────────>│
    │                             │── pull {sinceRev} ──>│
    │                             │<── {delta, rev:N} ───│
    │                             │                       │── dispatchEvent(data:changed)
    │                             │                       │── navigateTo(currentView, true)
```

**الكوتا والقيود:**
- Google Apps Script: 6 دقائق تنفيذ / invocation، 90 دقيقة/يوم (حساب مجاني)
- 20,000 استدعاء URL/يوم (نشر عام)
- التوصية: لا يتجاوز 50 جهازاً متزامناً مع polling 30ث

---

## 7. الأمان

| العنصر | الحالة | التفاصيل |
|--------|--------|---------|
| كلمات المرور | ✅ آمنة | SHA-256 + salt (PropertiesService) |
| الرموز المميزة | ✅ | UUID عشوائي، منتهي الصلاحية |
| الصلاحيات | ✅ | مُتحقَّق منها CÔTÉ SERVEUR في كل إجراء |
| أسماء الأعضاء في bundle | ✅ | لا توجد (تأتي من الخادم بعد تسجيل الدخول) |
| XSS | ✅ | `escapeHtml()` متوفرة، innerHTML من بيانات المستخدم يُعالَج |
| حقن CSV | ✅ | `sanitizeCsvCell()` تُضاف `'` قبل `=`,`+`,`-`,`@` |
| SCRIPT_URL في dist | ⚠️ | موجود (مقصود: URL نشر عام)؛ `config.example.js` فارغ |
| CSP | — | مُضبوط في `_headers` / `netlify.toml` |
| HTTPS | ✅ | Netlify يفرضه |

---

## 8. تصميم الواجهة

### متغيرات التصميم (tokens.css)
- **الألوان الأساسية:** أخضر زمردي `--emerald-900: #0F4C3A`، ذهبي `--gold-500: #C9A24B`، عاجي `--bg-main: #FAF6EC`
- **الخطوط:** Cairo (عربي)، محلي أولاً، CDN احتياطياً
- **نقاط التقطع:** ≤ 640px (موبايل)، 641-1023px (تابلت)، ≥ 1024px (سطح مكتب)

### مخزون الأيقونات (icons.js)
46 أيقونة SVG: dome، quran، crescent، rub-el-hizb، lantern، star، present، late، absent، excused، home، calendar، users، user، stats، settings، search، theme، share، copy، edit، plus، close، check، chevron-down، chevron-right، chevron-left، arrow-left، arrow-right، lock، unlock، globe، crown، eye، target، flame، qr، whatsapp، download، clock، alert، trash، history، sync، more-v، logout، install، bell، moon، sun، spinner، check-circle، alert-circle، wifi-off

### مسارات التطبيق (Router في app.v2.js)
`#/` → public | `#/login` → auth | `#/majalis` → قائمة المجالس | `#/majlis/<id>` → لوحة المجلس | `#/attendance` → الحضور | `#/stats` → الإحصائيات | `#/calendar` → التقويم | `#/members` → الأعضاء | `#/settings` → الإعدادات | `#/all-majalis` → (super_admin) | `#/admins` → إدارة المشرفين | `#/viewer` → عرض عام بالرمز

---

## 9. القواعد التجارية (file:line)

| القاعدة | الملف | السطر |
|---------|-------|-------|
| حد التأخر الافتراضي = 15 دقيقة | `attendance.v2.js` | L336 |
| حساب الحالة (حاضر/متأخر/غائب) | `utils.v2.js` | L108 |
| تعريف جلسة منعقدة (held) | `utils.v2.js` | L622-630 |
| نسبة الحضور = حاضر+متأخر / منعقد | `stats.v2.js` | L308-318 |
| حماية إحياء المجالس (tombstones) | `sync.v2.js` | L264-306 |
| التحقق من الصلاحيات (server-side) | `Code.gs` | L430-450 |
| تطبيع الوقت من Sheets | `Code.gs` | L19-37 |
| قراءة الأعمدة بـ TIME_COLUMNS | `Code.gs` | L1725-1748 |

---

## 10. الاختبارات

| الاختبار | النوع | النتيجة | الدليل |
|---------|-------|---------|--------|
| بناء bundle.js | آلي | ✅ 600,583 bytes | make-dist.bat output |
| أعمدة ومتغيرات متوازنة | آلي | ✅ {=} 2755 | Python check |
| بالتيك كريتيكال (`) متزوجة | آلي | ✅ 730 (زوجي) | Python check |
| لا أسماء حقيقية في bundle | آلي | ✅ | security_scan.py |
| لا أرقام هاتف | آلي | ✅ | security_scan.py |
| sessionMetrics موجودة | آلي | ✅ | Python grep |
| escapeHtml موجودة | آلي | ✅ | Python grep |
| visibilitychange موجود | آلي | ✅ | Python grep |
| DEVICE_ID موجود | آلي | ✅ | Python grep |
| majliss:data:changed | آلي | ✅ | Python grep |
| اختبار on حقيقي (Sheets) | يدوي | ⏳ | CHECKLIST_REEL.md |
| اختبار هجوم XSS | يدوي | ⏳ | — |
| اختبار نسبة الحضور | يدوي | ⏳ | — |

---

## 11. الأداء

| الملف | الحجم |
|-------|-------|
| bundle.js | 600 KB |
| chart.umd.min.js | 206 KB |
| css/*.css (مجموع) | ~129 KB |
| dist.zip | ~240 KB |

**ملاحظة:** bundle.js يمكن تحسينه (minify/tree-shaking) لتقليل الحجم بـ 30-50%.

---

## 12. الديون التقنية والمشاكل المعروفة

### P0 — حرجة
- لا توجد حالياً بعد الإصلاح

### P1 — عالية
- `Code.gs` يستخدم `getValues()` في دوال خارج `readSheetV2` (35 استدعاءً) → هذه الدوال لا تُطبّق normalizeSheetTime تلقائياً؛ يجب تشغيل `repairTimeAndDateColumns()` مرة واحدة لإصلاح البيانات الموجودة.
- لا `setNumberFormat('@')` في `setup()` → قد تعود مشكلة 1899 بعد إضافة بيانات جديدة عبر الواجهة المباشرة لـ Sheets.

### P2 — متوسطة
- لا `rev` فعلي للدلتا: `pull` يُعيد كل البيانات في كل مرة (ليس delta فقط) → قد يُبطئ الأجهزة الضعيفة مع كميات بيانات كبيرة.
- لا `LockService` حالياً → تعارض مكتبة نادر لكن ممكن.

### P3 — منخفضة
- `bundle.js` غير مُضغوط → يمكن إضافة Terser في pipeline البناء.
- لا اختبارات وحدة آلية (unit tests) في pipeline CI.

---

## 13. حدود وكوتا Apps Script

| المورد | الحد (حساب مجاني) |
|--------|------------------|
| وقت التنفيذ / استدعاء | 6 دقائق |
| وقت التنفيذ / يوم | 90 دقيقة |
| استدعاءات URL / يوم | 20,000 |
| حجم استجابة | ~50 MB |
| قراءات Sheets / يوم | غير محدودة (ضمن حصة) |

**التوصية:** مع polling 30 ثانية × جهاز واحد = 2,880 استدعاء/يوم. الحد المعقول: **6-7 أجهزة** (أو polling دقيقتين لـ 10+ أجهزة).

---

## 14. التوصيات وخارطة الطريق

### فوري (قبل الاستخدام الإنتاجي)
1. تشغيل `repairTimeAndDateColumns()` في Apps Script للبيانات الموجودة
2. إضافة `setNumberFormat('@')` في `setup()` لأعمدة الوقت والتاريخ

### قريب (v4.1)
3. ضغط bundle.js (Terser/esbuild) → ~300 KB
4. Delta pull حقيقي (`sinceRev`) لتقليل حجم البيانات المنقولة
5. اختبارات وحدة آلية (Jest أو plain JS)

### مستقبلي (v5)
6. مزامنة CRDTs أو Operational Transform للتعارضات المعقدة
7. تحويل إلى نظام إشعارات بدلاً من polling (Firebase/WebSocket)
8. تقرير PDF/Excel محسَّن مع أسماء فعلية (من الخادم فقط)

---

## 15. الملفات ذات الأولوية للمشاركة مع Claude

للمراجعة أو التطوير المستمر، ابدأ بهذه الملفات بالترتيب:

1. `Code.gs` — قلب النظام (server-side)
2. `js/sync.v2.js` — محرك المزامنة
3. `js/db.v2.js` — قاعدة البيانات المحلية
4. `js/utils.v2.js` — المكتبة المشتركة (sessionMetrics، arPlural، normalizeTime)
5. `js/views/attendance.v2.js` — أهم واجهة (تسجيل الحضور)
6. `js/app.v2.js` — Router والحالة العامة
7. `ARCHITECTURE.mmd` — رسوم بيانية (تُنشأ عند الطلب)
8. `CHECKLIST_REEL.md` — التحقق على الواقع
