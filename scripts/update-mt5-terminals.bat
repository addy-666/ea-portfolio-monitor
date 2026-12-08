@echo off
setlocal EnableExtensions DisableDelayedExpansion

:: Update all detected MT5 terminals with the EAs in mt5\ (*.mq5 and compiled *.ex5).
:: Double-click in Explorer, or run from cmd/PowerShell:
::   scripts\update-mt5-terminals.bat [--dry-run] [--compile | --no-compile] [--no-pause] [extra_terminal_dir ...]
:: Optional extra paths (e.g. portable MT5 folders on a VPS) can also be listed one per line
:: in scripts\mt5-terminals.txt (blank lines and lines starting with # are ignored).

set "PROG_NAME=%~nx0"
set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
for %%I in ("%SCRIPT_DIR%\..") do set "REPO=%%~fI"
set "SRC_DIR=%REPO%\mt5"

set "DRY_RUN=0"
set "FORCE_COMPILE=0"
set "NO_COMPILE=0"
set "NO_PAUSE=0"
set "SHOW_HELP=0"
set "EXTRA_COUNT=0"
set "EXIT_CODE=0"

:parse_args
if "%~1"=="" goto args_done
if /I "%~1"=="--dry-run"     set "DRY_RUN=1"& shift & goto parse_args
if /I "%~1"=="--compile"     set "FORCE_COMPILE=1"& shift & goto parse_args
if /I "%~1"=="--no-compile"  set "NO_COMPILE=1"& shift & goto parse_args
if /I "%~1"=="--no-pause"    set "NO_PAUSE=1"& shift & goto parse_args
if /I "%~1"=="-h"            set "SHOW_HELP=1"& shift & goto parse_args
if /I "%~1"=="--help"        set "SHOW_HELP=1"& shift & goto parse_args
set /a EXTRA_COUNT+=1
set "EXTRA_%EXTRA_COUNT%=%~1"
shift
goto parse_args

:args_done
if "%SHOW_HELP%"=="1" goto show_help
if not exist "%SRC_DIR%\*.mq5" (
    echo [ERROR] No .mq5 files found in "%SRC_DIR%".
    set "EXIT_CODE=1"
    goto finish
)

echo ====================================================================
echo  EA Portfolio Monitor - Multi-Terminal MT5 Updater
echo  Source: %SRC_DIR%
if "%DRY_RUN%"=="1" echo  Mode  : DRY RUN ^(no files modified^)
echo ====================================================================
echo.

:: Discover MT5 target MQL5\Experts folders and MetaEditor64.exe
set "TARGET_COUNT=0"
set "METAEDITOR="

if exist "%APPDATA%\MetaQuotes\Terminal" (
    for /d %%D in ("%APPDATA%\MetaQuotes\Terminal\*") do call :inspect_appdata_terminal "%%~fD"
)
for /d %%D in ("C:\MT5*") do call :inspect_portable_dir "%%~fD"
if exist "C:\Terminals" (
    for /d %%D in ("C:\Terminals\*") do call :inspect_portable_dir "%%~fD"
)
if exist "%USERPROFILE%\Desktop" (
    for /d %%D in ("%USERPROFILE%\Desktop\*") do call :inspect_portable_dir "%%~fD"
)

if exist "%SCRIPT_DIR%\mt5-terminals.txt" (
    for /f "usebackq eol=# tokens=* delims=" %%L in ("%SCRIPT_DIR%\mt5-terminals.txt") do call :add_custom_path "%%L"
)

if %EXTRA_COUNT% GTR 0 (
    for /L %%N in (1,1,%EXTRA_COUNT%) do call :add_extra_idx %%N
)

if not defined METAEDITOR if exist "C:\Program Files\MetaTrader 5\MetaEditor64.exe" set "METAEDITOR=C:\Program Files\MetaTrader 5\MetaEditor64.exe"
if not defined METAEDITOR if exist "C:\Program Files (x86)\MetaTrader 5\MetaEditor64.exe" set "METAEDITOR=C:\Program Files (x86)\MetaTrader 5\MetaEditor64.exe"

if %TARGET_COUNT% EQU 0 (
    echo [ERROR] No MT5 MQL5\Experts folders found.
    echo         Checked: %APPDATA%\MetaQuotes\Terminal\*
    echo         If you run portable MT5 folders, pass their paths as arguments
    echo         or list them in "%SCRIPT_DIR%\mt5-terminals.txt".
    set "EXIT_CODE=1"
    goto finish
)

:: Compile .mq5 -> .ex5 if needed (skipped with --no-compile)
set "COMPILE_ERR=0"
if "%NO_COMPILE%"=="1" goto copy_phase
if not defined METAEDITOR (
    echo [WARN] MetaEditor64.exe not found - skipping compile and copying existing files.
    echo.
    goto copy_phase
)

for %%F in ("%SRC_DIR%\*.mq5") do call :maybe_compile "%%~fF" "%%~dpnF.ex5" "%%~nxF"
if not "%COMPILE_ERR%"=="0" (
    echo.
    echo [ABORTED] Compilation failed. No terminals were modified.
    set "EXIT_CODE=1"
    goto finish
)

:copy_phase
echo Found %TARGET_COUNT% MT5 terminal target^(s^):
echo.
set "OK_COUNT=0"
set "FAIL_COUNT=0"

for /L %%N in (1,1,%TARGET_COUNT%) do call :deploy_target %%N

echo.
echo --------------------------------------------------------------------
if "%DRY_RUN%"=="1" (
    echo  Dry run complete. Targets checked: %TARGET_COUNT%.
    set "EXIT_CODE=0"
) else (
    echo  Done. Updated: %OK_COUNT%   Failed: %FAIL_COUNT%
    echo  Tip: In already-open MT5 terminals, press F5 in Navigator ^(Refresh^)
    echo       or switch chart timeframe / re-attach if live-updating an active EA.
    if %FAIL_COUNT% GTR 0 (set "EXIT_CODE=1") else (set "EXIT_CODE=0")
)
echo --------------------------------------------------------------------
goto finish

:: --------------------------------------------------------------------
:inspect_appdata_terminal
set "TERM_DIR=%~1"
if not exist "%TERM_DIR%\MQL5\Experts" goto :eof
set "TERM_ORIGIN="
if exist "%TERM_DIR%\origin.txt" (
    for /f "usebackq tokens=* delims=" %%O in (`type "%TERM_DIR%\origin.txt" 2^>nul`) do (
        if not defined TERM_ORIGIN set "TERM_ORIGIN=%%O"
    )
)
if not defined TERM_ORIGIN goto :no_term_origin
if not defined METAEDITOR if exist "%TERM_ORIGIN%\MetaEditor64.exe" set "METAEDITOR=%TERM_ORIGIN%\MetaEditor64.exe"
call :register_target "%TERM_DIR%\MQL5\Experts" "%~nx1 (%TERM_ORIGIN%)"
goto :eof
:no_term_origin
call :register_target "%TERM_DIR%\MQL5\Experts" "%~nx1"
goto :eof

:inspect_portable_dir
set "PDIR=%~1"
if not exist "%PDIR%\terminal64.exe" goto :eof
if not exist "%PDIR%\MQL5\Experts" goto :eof
if not defined METAEDITOR if exist "%PDIR%\MetaEditor64.exe" set "METAEDITOR=%PDIR%\MetaEditor64.exe"
call :register_target "%PDIR%\MQL5\Experts" "Portable: %PDIR%"
goto :eof

:add_extra_idx
call set "EP=%%EXTRA_%1%%"
call :add_custom_path "%EP%"
goto :eof

:add_custom_path
set "CP=%~1"
if "%CP%"=="" goto :eof
if "%CP:~-1%"=="\" set "CP=%CP:~0,-1%"
if not exist "%CP%\MQL5\Experts" goto :chk_direct_experts
if not defined METAEDITOR if exist "%CP%\MetaEditor64.exe" set "METAEDITOR=%CP%\MetaEditor64.exe"
call :register_target "%CP%\MQL5\Experts" "Custom: %CP%"
goto :eof
:chk_direct_experts
if /I not "%CP:~-8%"=="\Experts" goto :warn_custom
if not exist "%CP%" goto :warn_custom
call :register_target "%CP%" "Custom: %CP%"
goto :eof
:warn_custom
echo [WARN] Skipping path ^(no MQL5\Experts folder^): %CP%
goto :eof

:register_target
set "EXP_DIR=%~1"
set "EXP_LBL=%~2"
set "DUP=0"
if %TARGET_COUNT% GTR 0 for /L %%I in (1,1,%TARGET_COUNT%) do call :check_dup %%I
if "%DUP%"=="1" goto :eof
set /a TARGET_COUNT+=1
set "T_DIR_%TARGET_COUNT%=%EXP_DIR%"
set "T_LBL_%TARGET_COUNT%=%EXP_LBL%"
goto :eof

:check_dup
call set "EXISTING=%%T_DIR_%1%%"
if /I "%EXISTING%"=="%EXP_DIR%" set "DUP=1"
goto :eof

:maybe_compile
set "M_MQ5=%~1"
set "M_EX5=%~2"
set "M_NAME=%~3"
set "NEED_COMP=%FORCE_COMPILE%"
if not exist "%M_EX5%" set "NEED_COMP=1"
if "%NEED_COMP%"=="0" (
    powershell -NoProfile -Command "if ([IO.File]::GetLastWriteTimeUtc($env:M_MQ5) -gt [IO.File]::GetLastWriteTimeUtc($env:M_EX5)) { exit 10 }" >nul 2>&1
    if errorlevel 10 set "NEED_COMP=1"
)
if "%NEED_COMP%"=="0" (
    echo [SKIP] %M_NAME% - compiled .ex5 is already up to date.
    echo.
    goto :eof
)
if "%DRY_RUN%"=="1" (
    echo [DRY ] Would compile %M_NAME% using "%METAEDITOR%".
    echo.
    goto :eof
)
set "CLOG=%TEMP%\pm_compile_%RANDOM%.log"
echo [COMP] Compiling %M_NAME% ...
start /wait "" "%METAEDITOR%" /compile:"%M_MQ5%" /log:"%CLOG%"
if not exist "%CLOG%" (
    echo [ERROR] MetaEditor did not produce a compile log ^("%METAEDITOR%"^).
    set "COMPILE_ERR=1"
    goto :eof
)
type "%CLOG%" | findstr /C:"Result: 0 errors" >nul
if errorlevel 1 (
    echo [ERROR] Compile failed for %M_NAME%:
    type "%CLOG%" | findstr /I "error warning Result:"
    del /q "%CLOG%" >nul 2>&1
    set "COMPILE_ERR=1"
    goto :eof
)
for /f "usebackq tokens=* delims=" %%R in (`type "%CLOG%" ^| findstr /C:"Result:"`) do echo [OK]   %%R
del /q "%CLOG%" >nul 2>&1
echo.
goto :eof

:deploy_target
call set "DEST=%%T_DIR_%1%%"
call set "LBL=%%T_LBL_%1%%"
echo   [%1] %LBL%
echo       -^> %DEST%
if "%DRY_RUN%"=="1" goto :eof
set "CP_ERR=0"
copy /Y "%SRC_DIR%\*.mq5" "%DEST%\" >nul || set "CP_ERR=1"
if exist "%SRC_DIR%\*.ex5" (
    copy /Y "%SRC_DIR%\*.ex5" "%DEST%\" >nul || set "CP_ERR=1"
)
if "%CP_ERR%"=="0" (
    echo       [OK] Copied .mq5 and .ex5
    set /a OK_COUNT+=1
) else (
    echo       [ERROR] Copy failed ^(is a file locked by another process?^)
    set /a FAIL_COUNT+=1
)
goto :eof

:show_help
echo Usage: %PROG_NAME% [--dry-run] [--compile] [--no-compile] [--no-pause] [extra_mt5_dir ...]
set "EXIT_CODE=0"
goto finish

:finish
if "%NO_PAUSE%"=="1" exit /b %EXIT_CODE%
echo %CMDCMDLINE% | findstr /I /C:"/c " >nul && pause
exit /b %EXIT_CODE%
