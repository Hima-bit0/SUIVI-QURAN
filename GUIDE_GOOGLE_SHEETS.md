# دليل ترقية وربط Google Sheets ونظام الحسابات (الإصدار v2.2)
## Guide de mise à jour et de déploiement Google Sheets & Système d'authentification

---

## 🇸🇦 الدليل باللغة العربية (خطوة بخطوة)

### 📌 مقدمة عن التحديث الجديد (v2.2)
يقدم هذا التحديث نظام حسابات وصلاحيات متكامل بدلاً من المفتاح السري الموحد القديم:
- **المشرف العام (Super Admin):** الحساب الأولي `HIMA` (كلمة مرور مؤقتة `0000` تُلزم بتغييرها عند أول دخول). يملك كامل الصلاحيات: إدارة المشرفين، ربط Google Sheets، حذف المجالس، ومتابعة سجلات الدخول. لا يمكن حذفه أو تخفيض رتبته.
- **المشرفون الفرعيون (Admins):** ينشئهم المشرف العام مع صلاحيات دقيقة (تسجيل الحضور، تعديل الأيام السابقة، إدارة الأعضاء، إدارة الجدول، المشاركة) ومجالس مخصصة محددة. لا يرون ولا يؤثرون إلا على ما خُصص لهم.
- **الزائر / العام (Public):** تصفح المجالس المفتوحة والقراءة فقط عبر `#/`.
- **العمل المحلي المستقل (Local Mode):** ملف `js/config.js` برابط فارغ `SCRIPT_URL: ""` يتيح للتطبيق العمل فوراً محلياً أوفلاين مع حساب `HIMA` مشفر محلياً.
- **أمان عالي:** تشفير كلمات المرور بـ SHA-256 مملح بـ 500 دورة، حظر هجمات القوة الغاشمة (5 محاولات خاطئة ➔ قفل 15 دقيقة)، وسجل تفصيلي لمحاولات الدخول.
- **دالة الطوارئ `resetSuperAdmin()`:** استعادة حساب HIMA في حال نسيان كلمة المرور مباشرة من محرر Apps Script.

---

### 1️⃣ ترقية جدول Google Sheets موجود مسبقاً (Mise à niveau)

إذا كان لديك جدول حالي يعمل من الإصدارات السابقة:
1. افتح جدول Google Sheets الخاص بك.
2. توجه إلى: **الإضافات (Extensions)** ← **Apps Script**.
3. استبدل محتوى المحرر بالكامل بكود الملف الجديد: [`Code.gs`](./Code.gs).
4. من قائمة الدوال العلوية، اختر الدالة **`setup()`** ثم اضغط **تشغيل (Run)**.
   > ستقوم الدالة تلقائياً بإنشاء الأوراق الجديدة: `المستخدمون`، `جلسات_الدخول`، `سجل_الدخول`، مع إنشاء حساب `HIMA` بكلمة مرور مؤقتة `0000` مع تفعيل طلب التغيير الإلزامي، **دون المساس بأي بيانات أعضاء أو جلسات أو حضور سابقة**.
5. من قائمة الدوال اختر **`migrate()`** واضغط **تشغيل (Run)** للتأكد من ربط جميع المجالس والجداول.
6. اضغط **نشر (Deploy)** ← **إدارة عمليات النشر (Manage deployments)**:
   - اضغط على أيقونة القلم ✏️ للتعديل.
   - اختر **نسخة جديدة (New version)**.
   - اضغط **نشر (Deploy)**.
7. ضع رابط تطبيق الويب (**Web App URL**) المنتهي بـ `/exec` داخل ملف `js/config.js` في المتغير:
   ```javascript
   window.CONFIG = {
     SCRIPT_URL: "https://script.google.com/macros/s/.../exec"
   };
   ```
   أو أدخله من شاشة الإعدادات داخل التطبيق.

---

### 2️⃣ التثبيت الجديد لأول مرة بجدول فارغ (Nouvelle installation)

1. أنشئ جدول Google Sheets جديد في حسابك على Google Drive.
2. افتح: **الإضافات (Extensions)** ← **Apps Script**.
3. الصق كود ملف [`Code.gs`](./Code.gs) كاملاً واحفظ المشروع (Ctrl+S).
4. اختر الدالة **`setup()`** من القائمة بالأعلى واضغط **تشغيل (Run)**، وامنح الصلاحيات المطلوبة لحسابك.
5. اضغط **Deploy** ← **New deployment**:
   - اضغط على الترس ⚙️ بجانب "Select type" واختر **Web app**.
   - في خانة Description: `v2.2`
   - في خانة **Execute as**: اختر **Me (حسابي)**.
   - في خانة **Who has access**: اختر **Anyone (أي شخص)**.
   - اضغط **Deploy**.
6. انسخ رابط تطبيق الويب (**Web app URL**) المنتهي بـ `/exec`.
7. ضعه في ملف `js/config.js`:
   ```javascript
   window.CONFIG = {
     SCRIPT_URL: "https://script.google.com/macros/s/AKfycb.../exec"
   };
   ```
8. افتح التطبيق في المتصفح، وسجل الدخول بالحساب الأولي:
   - **اسم المستخدم:** `HIMA`
   - **كلمة المرور:** `0000`
   - سيطلب منك التطبيق فوراً تعيين كلمة مرور شخصية جديدة لحسابك.

---

### 3️⃣ دالة الطوارئ لاستعادة المشرف العام (`resetSuperAdmin`)

إذا نسيت كلمة مرور المشرف العام أو أردت استعادة الوصول الكامل في أي وقت:
1. افتح مشروع Apps Script في جدول Google Sheets.
2. اختر من قائمة الدوال: **`resetSuperAdmin`**.
3. اضغط **تشغيل (Run)**.
4. ستتم إعادة تعيين كلمة مرور `HIMA` إلى `0000` مع إلزام اختيار كلمة مرور جديدة فور تسجيل الدخول التالي.

---

### 🛡️ بنية الأوراق في Google Sheet (v2.2)

1. **`المستخدمون`**: المعرف، الاسم، اسم المستخدم، الرتبة (`super_admin` / `admin`)، المجالس المخصصة (`["all"]` أو قائمة المعرفات)، الصلاحيات، الحالة (`نشط` / `معطّل`)، الملح (Salt)، تجزئة كلمة المرور (Hash)، تغيير إلزامي (`نعم`/`لا`)، تاريخ آخر دخول، تاريخ الإنشاء.
2. **`جلسات_الدخول`**: رمز الجلسة (Token)، معرّف المستخدم، اسم المستخدم، الرتبة، تاريخ انتهاء الصلاحية، تاريخ الإنشاء.
3. **`سجل_الدخول`**: المعرف، التاريخ والوقت، اسم المستخدم، الاسم، النتيجة والحالة (نجاح / فشل).
4. **`المجالس`**: معرّف المجلس، الاسم، اللون، الأيقونة، وقت البدء، حد التأخر، الحالة، تاريخ الإنشاء، آخر تعديل، رمز المشاهدة، المشاركة مفعّلة، مستوى الخصوصية، الأقسام، الظهور.
5. **`الأعضاء`**: المعرّف، معرّف المجلس، الاسم، الحالة، الهاتف، ملاحظة، تاريخ الإضافة، آخر تعديل، الرمز الشخصي، معرّف الأصل المنقول منه.
6. **`الجلسات`**: المعرّف، معرّف المجلس، التاريخ، اليوم، وقت البدء، العنوان، يوم عطلة، الحالة، نوع الجلسة.
7. **`الحضور`**: المعرّف، معرّف المجلس، معرّف الجلسة، التاريخ، اليوم، معرّف العضو، اسم العضو، الحالة، وقت الوصول، دقائق التأخر، نوع الغياب، ملاحظة، **اسم المشرف الكاتب (editorUsername)**.
8. **`الجدول الأسبوعي`**: معرّف المجلس، يوم الأسبوع، وقت البدء، العنوان، من تاريخ، إلى تاريخ، نشط.
9. **`سجل_التعديلات`**: سجل تدقيق كامل لجميع التغييرات التي تمت على الجلسات وسجلات الحضور مع توثيق الكاتب.

---

## 🇫🇷 Résumé en français

### Nouveautés de la version v2.2 :
- **Système multi-utilisateurs & RBAC :** Remplacement de la clé secrète globale par une authentification par nom d'utilisateur + mot de passe.
- **Super Administrateur `HIMA` :** Identifiants par défaut `HIMA` / `0000`. Changement obligatoire de mot de passe à la première connexion. Ce compte ne peut être ni supprimé ni rétrogradé.
- **Admins simples :** Créés par le Super Admin, assignés à des Majalis précis avec permissions granulaires (pointage, modification des dates passées, gestion des membres, emploi du temps, partage).
- **Mode local autonome :** Avec `window.CONFIG.SCRIPT_URL = ""` dans `js/config.js`, l'application fonctionne à 100% hors-ligne en double-clic `file://`.
- **Sécurité serveur renforcée :** Hachage SHA-256 avec sel aléatoire et 500 itérations, protection anti-brute force (5 échecs = 15 min de blocage), révocation immédiate des sessions en cas de désactivation, et fonction de secours `resetSuperAdmin()`.

### Procédure de mise à niveau :
1. Ouvrez Apps Script dans votre Google Sheet existant.
2. Collez le nouveau code [`Code.gs`](./Code.gs).
3. Exécutez `setup()` puis `migrate()`. Vos données existantes sont 100% préservées.
4. Déployez une **Nouvelle version** du Web App.
5. Renseignez l'URL Web App dans `js/config.js` ou dans l'écran Paramètres.
