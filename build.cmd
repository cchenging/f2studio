@echo off
setlocal
set "MINGW_BIN=C:\Users\cchenging\AppData\Local\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\mingw64\bin"
set "CARGO_BIN=%USERPROFILE%\.cargo\bin"

if not exist "%MINGW_BIN%\dlltool.exe" (
    echo [build] ERROR: mingw-w64 binutils not found at %MINGW_BIN%
    exit /b 1
)

set "PATH=%MINGW_BIN%;%CARGO_BIN%;%PATH%"
cd /d "%~dp0\src-tauri"

if "%~1"=="" (
    cargo build --message-format=short
) else (
    cargo %*
)

echo [build] EXITCODE=%ERRORLEVEL%
