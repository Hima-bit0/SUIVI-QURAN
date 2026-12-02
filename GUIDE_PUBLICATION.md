# دليل النشر والتشغيل السحابي — مجلس القرآن الكريم (الإصدار 3.0)

يقدم هذا الدليل خطوات نشر تطبيق **مجلس القرآن الكريم** على الإنترنت وربطه بخادم المزامنة وقاعدة بيانات Google Sheets بشكل آمن ومحكم.

---

## ١. خطوات إعداد وتفعيل خادم Google Apps Script

1. افتح جدول بيانات Google Sheets المخصص لحفظ بيانات المجالس.
2. من القائمة العلوية، اختر: **الامتدادات (Extensions)** ← **Apps Script**.
3. انسخ محتويات الملف `Code.gs` كاملاً والصقها في المحرر.
4. (اختياري) لتعيين كلمة مرور أولية مخصصة أو رابط الموقع المنشور:
   - من القائمة الجانبية في Apps Script اختر: **Project Settings (رمز الترس ⚙️)**.
   - في قسم **Script Properties**، أضف:
     - `INITIAL_ADMIN_PASSWORD`: كلمة المرور المؤقتة (الافتراضي: `0000`).
     - `SITE_URL`: رابط الموقع المنشور على الإنترنت (مثال: `https://majlis-quran.netlify.app`).
5. اختر دالة `setup()` أو `migrate()` من القائمة المنسدلة واضغط **تشغيل (Run)** لمنح الصلاحيات وبناء الجداول تلقائياً.
6. اضغط **نشر (Deploy)** ← **نشر جديد (New deployment)**:
   - نوع النشر: **تطبيق ويب (Web app)**.
   - الوصف: `مجلس القرآن v3`.
   - تنفيذ التطبيق باسم (Execute as): **حسابي (Me)**.
   - من يملك حق الوصول (Who has access): **أي شخص (Anyone)**.
7. انسخ **رابط تطبيق الويب (Web App URL)**.
8. الصق هذا الرابط داخل ملف `js/config.js` في سطر `SCRIPT_URL`:
   ```javascript
   window.CONFIG = {
     SCRIPT_URL: "https://script.google.com/macros/s/.../exec"
   };
   ```

---

## ٢. خيارات نشر واجهة التطبيق (Frontend)

تتضمن حزمة النشر الجاهزة المجلد `dist/` والملف المضغوط `dist.zip`. يمكنك النشر بإحدى الطرق التالية:

### أ. النشر عبر Netlify (الأسهل والأسرع)
1. سجل الدخول إلى [Netlify](https://app.netlify.com).
2. اسحب ملف `dist.zip` أو مجلد `dist/` وأفلته مباشرة في منطقة **Drop your site here**.
3. سيعمل الموقع فوراً خلال ثوانٍ مع تفعيل شهادة HTTPS وإعدادات التوجيه المدمجة في `netlify.toml`.

### ب. النشر عبر Cloudflare Pages
1. افتح لوحة تحكم [Cloudflare Pages](https://dash.cloudflare.com).
2. اختر **Create a project** ← **Direct Upload**.
3. ارفع مجلد `dist/` أو `dist.zip`.
4. الملف `_headers` المرفق سيضبط تلقائياً سياسات الأمان وCSP والتخزين المؤقت.

### ج. النشر عبر GitHub Pages
1. أنشئ مستودعاً (Repository) على GitHub وارفع محتويات مجلد `dist/`.
2. من إعدادات المستودع **Settings** ← **Pages**:
   - اختر الفرع `main` والمجلد `/ (root)`.
3. اضغط **Save** وسيتم نشر التطبيق مباشرة.

---

## ٣. التشغيل المحلي المباشر (file://)

- يعمل التطبيق بكفاءة كاملة بمجرد النقر المزدوج على `index.html` في جهاز الكمبيوتر بدون الحاجة لأي خادم محلي.
- يتم تخزين البيانات والأعضاء في IndexedDB المحلي مع إمكانية المزامنة فور ضبط `SCRIPT_URL`.

---

## 4. Résumé en Français (French Summary)

### Déploiement et Configuration

1. **Google Apps Script Backend** :
   - Coller le contenu de `Code.gs` dans l'éditeur Apps Script de votre Google Sheet.
   - Exécuter la fonction `setup()` pour initialiser les feuilles et le compte super-admin `HIMA`.
   - Déployer en tant que **Web App** (Exécuter en tant que : *Moi*, Accès : *Tous*).
   - Définir `INITIAL_ADMIN_PASSWORD` (défaut : `0000`) et `SITE_URL` dans les propriétés du script si souhaité.
   - Renseigner l'URL obtenue dans `js/config.js` (`SCRIPT_URL`).

2. **Frontend** :
   - Exécuter `make-dist.bat` pour générer le dossier optimisé `dist/` et l'archive `dist.zip`.
   - Déployer le contenu de `dist/` sur **Netlify**, **Cloudflare Pages** ou **GitHub Pages**.
   - Le fichier `_headers` et `netlify.toml` configurent automatiquement les CSP et le cache.
   - Fonctionne également en local complet sans serveur par double-clic sur `index.html` (`file://`).
