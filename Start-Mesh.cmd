@echo off
setlocal
cd /d "%~dp0"
if not defined ANDROID_HOME set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
call gradlew.bat :desktop:installDist -q || goto fail
if not exist build mkdir build
rustc --edition=2021 -C opt-level=s -C strip=symbols scripts\mesh-sim.rs -o build\mesh-sim.exe || goto fail
build\mesh-sim.exe || goto fail
exit /b 0
:fail
pause
exit /b 1
