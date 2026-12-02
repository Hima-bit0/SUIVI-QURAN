# CHANGELOG — مجلس v4.0.0

## [4.0.0] — 2026-11-30

### المشكلات المُصلَحة (بالترتيب)

#### P0 — نقطة بياض كاملة (Blank page)
- **[Fix]** `js/views/stats.v2.js` : حذف قوس إغلاق زائد في دالة `renderFallbackVisualCharts()` (كان يُحدث SyntaxError يُعطّل تشغيل كامل bundle.js)

#### P1 — الأرقام والتواريخ والتعداد العربي
- **[Already Fixed]** `Code.gs` : دوال `normalizeSheetTime()` و`normalizeSheetDate()` و`TIME_COLUMNS` / `DATE_COLUMNS` و`readSheetV2()` تُصحّح تلقائياً قيم Date من 1899
- **[Already Fixed]** `Code.gs` : دالة `repairTimeAndDateColumns()` لإصلاح البيانات الموجودة في Google Sheets
- **[Already Fixed]** `js/utils.v2.js` : `arPlural()`, `arMember()`, `arSession()`, `arDay()`, `arMinute()`
- **[Already Fixed]** `js/utils.v2.js` : `sessionMetrics()` تحسب فقط الجلسات المنعقدة
- **[Already Fixed]** `js/utils.v2.js` : `normalizeTime()`, `addMinutes()`, `diffMinutes()`
- **[Added]** `js/utils.v2.js` : `escapeHtml()` و`sanitizeCsvCell()` لأمان XSS وحقن CSV

#### P2 — التزامن متعدد الأجهزة
- **[Already Fixed]** `js/sync.v2.js` : `deviceId` دائم لكل جهاز
- **[Already Fixed]** `js/sync.v2.js` : `setInterval` كل 30 ثانية للمزامنة التلقائية
- **[Already Fixed]** `js/sync.v2.js` : `visibilitychange` listener لسحب التحديثات عند العودة للتبويب
- **[Already Fixed]** `js/sync.v2.js` : مؤشر `وضع محلي` (أصفر) عند SCRIPT_URL فارغ — لا يظهر أبداً `متزامن` خضراء
- **[Added]** `js/sync.v2.js` : إرسال حدث `majliss:data:changed` بعد كل pull ناجح
- **[Added]** `js/sync.v2.js` : `getDeviceId()` مُصدَّرة للاستخدام الخارجي
- **[Added]** `js/app.v2.js` : مستمع `majliss:data:changed` يُعيد عرض الصفحة الحالية بعد pull من جهاز آخر + Toast تنبيه
- **[Added]** `make-dist.bat` : فحص SCRIPT_URL في dist قبل الحزم + تنبيه واضح

#### P3 — وقت الوصول للمتأخر
- **[Already Fixed]** `js/views/attendance.v2.js` : أحداث `input` + debounce 400ms + `blur` + `change`
- **[Already Fixed]** `js/views/attendance.v2.js` : لا إعادة رسم للبطاقات إذا كان حقل الإدخال نشطاً
- **[Already Fixed]** `js/views/attendance.v2.js` : toast «تم حفظ وقت الوصول» بعد الحفظ

#### P4 — الأيقونات
- **[Already Fixed]** `js/icons.js` : مكتبة كاملة من 46 أيقونة SVG (شبكة 24px، خط 1.75px، نهايات مستديرة، currentColor)
- **[Already Fixed]** `css/buttons.css` : جميع قواعد `:hover` محمية بـ `@media (hover:hover) and (pointer:fine)`
- **[Already Fixed]** `css/mobile.css` : قواعد `:hover` محمية

#### P5 — الأمان
- **[Verified]** `js/bundle.js` : لا أسماء حقيقية للأعضاء، لا أرقام هاتف، لا بريد إلكتروني خاص
- **[Verified]** `config.example.js` : SCRIPT_URL فارغ
- **[Added]** `js/utils.v2.js` : `escapeHtml()` و`sanitizeCsvCell()`

#### P6 — بناء الحزمة
- **[Fixed]** تُحلّ أولاً مشكلة القوس الزائد → بناء ناجح لـ `bundle.js`

### ملفات الاختبار الجديدة
- `tests/mock-apps-script.js` : خادم Node.js محلي يُحاكي بروتوكول Google Apps Script

### البنية
- إصدار: **4.0.0**
- تاريخ البناء: 2026-11-30
- حجم bundle.js: ~639 KB

---

## [3.x] — 2026-11-23/24 (ما قبل v4)

### مُصلَح في الجلسات السابقة
- إصلاح نظام القبور (tombstones) لمنع إحياء المجالس المحذوفة
- إصلاح صفحة الإحصائيات (رسوم بيانية بديلة بـ HTML/CSS)
- إصلاح أعمدة الحضور في Code.gs
- واجهة مستخدم موبايل: بار التنقل السفلي، قائمة ⋮، زر الحضور المرتفع
- دعم PWA والعمل بدون إنترنت
