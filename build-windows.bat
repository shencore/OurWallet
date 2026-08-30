@echo off
REM ============================================================
REM Windows 10/11 构建：产出 exe 安装器 / msi 与裸 exe
REM 用法：双击运行 build-windows.bat（或在 cmd 中执行）
REM 一次性准备：
REM   1. 安装 Node.js LTS   https://nodejs.org
REM   2. 安装 Rust          https://rustup.rs  (双击 rustup-init.exe)
REM   3. 安装 VS Build Tools: 装 "Desktop development with C++"
REM      https://visualstudio.microsoft.com/visual-cpp-build-tools/
REM ============================================================
cd /d "%~dp0"

call npm install
call npx tauri build

echo.
echo 构建完成，产物在 src-tauri\target\release\bundle\ 下：
dir /s /b src-tauri\target\release\bundle\*.exe src-tauri\target\release\bundle\*.msi 2>nul
echo 裸 exe（免安装直接运行）：src-tauri\target\release\OurWallet.exe
pause
