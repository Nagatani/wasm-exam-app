@echo off
rem scripts\lan.sh for Windows: the same commands, run in a small container, so
rem only Docker Desktop is needed. See docs/network-setup.md. (ASCII only: cmd
rem misreads other characters in some code pages.)
rem
rem   scripts\lan.cmd up 192.168.1.10
setlocal
set "IMAGE=wasm-exam-lan-cli:1"
rem Replaced by the test (.github/workflows/ci.yml).
if not defined DOCKER set "DOCKER=docker"

%DOCKER% version >nul 2>nul
if errorlevel 1 (
  echo Docker is not running. Start Docker Desktop and try again. 1>&2
  exit /b 1
)

pushd "%~dp0.."
%DOCKER% image inspect %IMAGE% >nul 2>nul
if not errorlevel 1 goto run
%DOCKER% build -q -t %IMAGE% scripts\lan-cli
if errorlevel 1 (
  popd
  exit /b 1
)

:run
rem A terminal for the questions; none for what Task Scheduler may run.
set "TTY=-it"
if /i "%~1"=="backup" set "TTY=-i"
if /i "%~1"=="status" set "TTY=-i"
if /i "%~1"=="stop" set "TTY=-i"
if defined LAN_ADMIN_PASSWORD set "TTY=-i"

rem server\backups\x.dump is server/backups/x.dump in the container.
set "ARGS=%*"
if defined ARGS set "ARGS=%ARGS:\=/%"

rem The messages are UTF-8.
for /f "tokens=2 delims=:" %%p in ('chcp') do set "CODEPAGE=%%p"
chcp 65001 >nul
%DOCKER% run --rm %TTY% -v /var/run/docker.sock:/var/run/docker.sock -v "%CD%:/repo" -e LAN_ADMIN -e LAN_ADMIN_PASSWORD -e LAN_NO_BUILD -e LAN_BIND_ADDRESS -e BACKUP_RETENTION_DAYS %IMAGE% %ARGS%
set "RESULT=%ERRORLEVEL%"
chcp %CODEPAGE% >nul
popd
exit /b %RESULT%
