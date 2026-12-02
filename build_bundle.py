import os

BUNDLE_FILES = [
    'db.v2.js',
    'utils.v2.js',
    'sync.v2.js',
    'icons.js',
    'app-features.v2.js',
    'views/auth.v2.js',
    'views/public.v2.js',
    'views/majalis.v2.js',
    'views/majlis-dashboard.v2.js',
    'views/attendance.v2.js',
    'views/members.v2.js',
    'views/stats.v2.js',
    'views/settings.v2.js',
    'app.v2.js'
]

base_dir = os.path.dirname(os.path.abspath(__file__))
js_dir = os.path.join(base_dir, 'js')
output_path = os.path.join(js_dir, 'bundle.js')

HEADER = (
    "/**\n"
    " * bundle.js – مجلس القرآن الكريم (الإصدار 4.0.3)\n"
    " * تجميع كلاسيكي كامل للعمل بدون خادم عبر file:// وأيضاً عبر http://\n"
    " */\n"
)

bundle_content = [HEADER]
for fname in BUNDLE_FILES:
    fpath = os.path.join(js_dir, fname)
    if not os.path.exists(fpath):
        raise FileNotFoundError(f"Missing file: {fpath}")
    with open(fpath, 'r', encoding='utf-8') as f:
        code = f.read()
    bundle_content.append(f"\n/* --- START: {fname} --- */\n")
    bundle_content.append(code)
    bundle_content.append(f"\n/* --- END: {fname} --- */\n")

final_code = "".join(bundle_content)

with open(output_path, 'w', encoding='utf-8') as f:
    f.write(final_code)

print(f"OK bundle.js rebuilt ({len(final_code):,} bytes) from {len(BUNDLE_FILES)} files.")
