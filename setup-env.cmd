@echo off
setlocal
set "LARK_CLI_PATH=D:\npm-global\lark-cli.cmd"
set "DRY_RUN=%~1"

set "OPEN_ID="
for /f "tokens=2 delims=:, " %%a in ('call "%LARK_CLI_PATH%" auth status ^| findstr /C:"\"openId\""') do set "OPEN_ID=%%~a"

if not defined OPEN_ID (
  echo Could not read openId. Run: lark-cli auth login
  exit /b 1
)
if not "%OPEN_ID:~0,3%"=="ou_" (
  echo Unexpected openId format.
  exit /b 1
)

call :apply LARK_TRANSPORT cli
call :apply LARK_CLI_IDENTITY bot
call :apply LARK_CLI_BIN "%LARK_CLI_PATH%"
call :apply LARK_ALLOWED_OPEN_IDS "%OPEN_ID%"

echo Done. Open a new terminal for the variables to take effect.
exit /b 0

:apply
if /i "%DRY_RUN%"=="/dry" (
  echo [dry] %1=%~2
) else (
  setx %1 %2 >nul && echo set %1
)
exit /b 0
