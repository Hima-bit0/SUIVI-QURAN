"""
Contrôle complet de dist/ et dist.zip :
- Recherche des 13 noms de membres et de leurs variantes
- Recherche de localhost, 127.0.0.1, D:\
- Vérification de l'absence de Code.gs, tests, .md, sauvegardes
"""
import os
import zipfile
import re
import sys

DIST_DIR = r"d:\SUIVIE MAJLISS\dist"
DIST_ZIP = r"d:\SUIVIE MAJLISS\dist.zip"
MAJLISS_DIST = r"d:\SUIVIE MAJLISS\majliss-app\dist"
MAJLISS_ZIP = r"d:\SUIVIE MAJLISS\majliss-app\dist.zip"

NAMES_13 = [
    "إبراهيم فرحات شريف", "فرحات",
    "محمد أمل",
    "أمين جنان", "جنان",
    "أنس ماجد",
    "إبراهيم كسير", "كسير",
    "عزيز القاسمي", "القاسمي",
    "إسماعيل الجلالي", "الجلالي",
    "رضوان الشقر", "الشقر",
    "مجد السعيدي", "السعيدي",
    "أحمد أباضة", "أباضة",
    "محمد عفيف", "عفيف",
    "نور الدين اتبلا", "اتبلا",
    "أوعلي عثمان", "أوعلي"
]

FORBIDDEN_PATTERNS = [
    (r"localhost", "localhost"),
    (r"127\.0\.0\.1", "127.0.0.1"),
    (r"[dD]:\\", "Chemin absolu D:\\")
]

FORBIDDEN_FILE_EXTS = ['.gs', '.md', '.bat', '.py', '.map']
FORBIDDEN_FILENAMES = ['Code.gs', 'Code.v2.gs', 'README.md', 'GUIDE_GOOGLE_SHEETS.md', 'GUIDE_PUBLICATION.md']

def scan_directory(dir_path):
    print(f"\n--- Analyse du dossier: {dir_path} ---")
    findings = []
    file_count = 0
    for root, dirs, files in os.walk(dir_path):
        for f in files:
            file_count += 1
            full_path = os.path.join(root, f)
            rel_path = os.path.relpath(full_path, dir_path)
            
            # Check filename
            if any(f.endswith(ext) for ext in FORBIDDEN_FILE_EXTS):
                findings.append(f"Fichier interdit par extension: {rel_path}")
            if f in FORBIDDEN_FILENAMES:
                findings.append(f"Fichier interdit par nom: {rel_path}")
            
            # Read text files
            if f.endswith(('.html', '.js', '.css', '.json', '.txt', '_headers', '.toml')):
                try:
                    with open(full_path, 'r', encoding='utf-8', errors='ignore') as fp:
                        content = fp.read()
                        
                        # Check names
                        for name in NAMES_13:
                            if name in content:
                                findings.append(f"Nom trouvé '{name}' dans: {rel_path}")
                        
                        # Check forbidden strings
                        for pat, desc in FORBIDDEN_PATTERNS:
                            if re.search(pat, content, re.IGNORECASE):
                                # Exception: Comments explaining how to run or config comments
                                matches = [m.start() for m in re.finditer(pat, content, re.IGNORECASE)]
                                findings.append(f"Motif '{desc}' ({len(matches)} occurrences) dans: {rel_path}")
                except Exception as e:
                    findings.append(f"Erreur de lecture {rel_path}: {e}")
    print(f"Total fichiers analysés: {file_count}")
    return findings

def scan_zip(zip_path):
    print(f"\n--- Analyse de l'archive: {zip_path} ---")
    findings = []
    if not os.path.exists(zip_path):
        return [f"Archive introuvable: {zip_path}"]
    with zipfile.ZipFile(zip_path, 'r') as z:
        infolist = z.infolist()
        print(f"Total entrées dans l'archive: {len(infolist)}")
        for info in infolist:
            fname = info.filename
            if any(fname.endswith(ext) for ext in FORBIDDEN_FILE_EXTS):
                findings.append(f"Fichier interdit dans zip: {fname}")
            if any(fname.endswith(fn) for fn in FORBIDDEN_FILENAMES):
                findings.append(f"Fichier interdit dans zip: {fname}")
            
            if fname.endswith(('.html', '.js', '.css', '.json', '.txt', '_headers', '.toml')):
                try:
                    content = z.read(info).decode('utf-8', errors='ignore')
                    for name in NAMES_13:
                        if name in content:
                            findings.append(f"Nom '{name}' trouvé dans zip: {fname}")
                    for pat, desc in FORBIDDEN_PATTERNS:
                        if re.search(pat, content, re.IGNORECASE):
                            findings.append(f"Motif '{desc}' trouvé dans zip: {fname}")
                except Exception as e:
                    findings.append(f"Erreur zip {fname}: {e}")
    return findings

if __name__ == '__main__':
    all_findings = []
    for d in [DIST_DIR, MAJLISS_DIST]:
        if os.path.exists(d):
            all_findings.extend(scan_directory(d))
    for z in [DIST_ZIP, MAJLISS_ZIP]:
        if os.path.exists(z):
            all_findings.extend(scan_zip(z))
    
    print("\n" + "="*50)
    print("RÉSULTAT DU CONTRÔLE DE DIST:")
    print("="*50)
    if not all_findings:
        print("✔ CONTRÔLE 100% CONFORME : 0 nom trouvé, 0 localhost, 0 chemin absolu, 0 Code.gs/tests dans dist.")
    else:
        print(f"Trouvé {len(all_findings)} alertes:")
        for f in all_findings:
            print("  ✖", f)
        sys.exit(1)
