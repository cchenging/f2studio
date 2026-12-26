@echo off
setlocal
rem mingw-w64 binutils：优先用环境变量 MINGW_BIN，其次在 WinGet 安装目录里探测。
rem 以前这里写死了开发者本机路径（含用户名），换台机器直接失败。
if not defined MINGW_BIN (
    for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_*") do (
        if exist "%%~fD\mingw64\bin\dlltool.exe" set "MINGW_BIN=%%~fD\mingw64\bin"
    )
)
if not defined MINGW_BIN (
    echo [build] ERROR: mingw-w64 binutils not found. Set MINGW_BIN to the folder containing dlltool.exe
    exit /b 1
)
if not exist "%MINGW_BIN%\dlltool.exe" (
    echo [build] ERROR: dlltool.exe not found at %MINGW_BIN%
    exit /b 1
)

set "CARGO_BIN=%USERPROFILE%\.cargo\bin"
set "PATH=%MINGW_BIN%;%CARGO_BIN%;%PATH%"

if "%~1"=="" (
    rem 先构建前端：Tauri 会把 dist 内嵌进二进制，跳过 vite build 会打进旧前端
    pushd "%~dp0"
    call npx vite build
    if errorlevel 1 (
        popd
        echo [build] ERROR: vite build failed
        exit /b 1
    )
    popd
    cd /d "%~dp0\src-tauri"
    cargo build --message-format=short
) else (
    cd /d "%~dp0\src-tauri"
    cargo %*
)

echo [build] EXITCODE=%ERRORLEVEL%
