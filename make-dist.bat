@echo off
setlocal enabledelayedexpansion

echo ========================================
echo   Majliss v4 - Build Dist Package
echo ========================================

set SCRIPT_DIR=%~dp0
set APP_DIR=%SCRIPT_DIR%majliss-app
set DIST_DIR=%SCRIPT_DIR%dist

if exist "%DIST_DIR%" rmdir /s /q "%DIST_DIR%"
mkdir "%DIST_DIR%"
mkdir "%DIST_DIR%\js"
mkdir "%DIST_DIR%\css"

echo [1/5] Copying core web files...
copy /y "%APP_DIR%\index.html" "%DIST_DIR%\index.html" >nul
if exist "%APP_DIR%\404.html" copy /y "%APP_DIR%\404.html" "%DIST_DIR%\404.html" >nul
copy /y "%APP_DIR%\js\bundle.js" "%DIST_DIR%\js\bundle.js" >nul
copy /y "%APP_DIR%\js\config.js" "%DIST_DIR%\js\config.js" >nul
if exist "%APP_DIR%\js\chart.umd.min.js" copy /y "%APP_DIR%\js\chart.umd.min.js" "%DIST_DIR%\js\chart.umd.min.js" >nul
xcopy "%APP_DIR%\css\*" "%DIST_DIR%\css\" /E /I /Q /Y >nul

if exist "%APP_DIR%\sw.js" copy /y "%APP_DIR%\sw.js" "%DIST_DIR%\sw.js" >nul
if exist "%APP_DIR%\manifest.json" copy /y "%APP_DIR%\manifest.json" "%DIST_DIR%\manifest.json" >nul
if exist "%APP_DIR%\icons" xcopy "%APP_DIR%\icons\*" "%DIST_DIR%\icons\" /E /I /Q /Y >nul
if exist "%APP_DIR%\fonts" xcopy "%APP_DIR%\fonts\*" "%DIST_DIR%\fonts\" /E /I /Q /Y >nul
if exist "%APP_DIR%\_headers" copy /y "%APP_DIR%\_headers" "%DIST_DIR%\_headers" >nul
if exist "%APP_DIR%\robots.txt" copy /y "%APP_DIR%\robots.txt" "%DIST_DIR%\robots.txt" >nul
if exist "%APP_DIR%\netlify.toml" copy /y "%APP_DIR%\netlify.toml" "%DIST_DIR%\netlify.toml" >nul

echo [2/5] Checking bundle.js for hardcoded names...
python -c "import sys; sys.exit(1 if '\u0641\u0631\u062d\u0627\u062a' in open(r'%DIST_DIR%\js\bundle.js', encoding='utf-8').read() else 0)" >nul 2>&1
if %errorlevel% neq 0 (
    echo [WARNING] Hardcoded member names found in dist\js\bundle.js!
) else (
    echo   OK: No hardcoded member names.
)

echo [3/5] Checking bundle.js for localhost references...
python -c "import sys; sys.exit(1 if 'localhost' in open(r'%DIST_DIR%\js\bundle.js', encoding='utf-8').read() else 0)" >nul 2>&1
if %errorlevel% neq 0 (
    echo [WARNING] localhost found in bundle.js!
) else (
    echo   OK: Clean of localhost.
)

echo [4/5] Creating dist.zip archive...
python -c "import zipfile, os; z = zipfile.ZipFile(r'%SCRIPT_DIR%dist.zip', 'w', zipfile.ZIP_DEFLATED); [z.write(os.path.join(r, f), os.path.relpath(os.path.join(r, f), r'%DIST_DIR%')) for r, d, fs in os.walk(r'%DIST_DIR%') for f in fs]; z.close()"
if exist "%SCRIPT_DIR%dist.zip" (
    echo   OK: dist.zip created successfully.
) else (
    echo [ERROR] Failed to create dist.zip
)

echo [5/5] Dist build complete!
echo Contained in dist\:
dir "%DIST_DIR%" /B

echo ========================================
echo Ready for upload to Netlify / Cloudflare Pages / Vercel.
echo ========================================
