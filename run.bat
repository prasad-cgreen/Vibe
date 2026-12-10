@echo off
setlocal EnableExtensions DisableDelayedExpansion

set "PROJECT_ROOT=%~dp0"
cd /d "%PROJECT_ROOT%" || goto :project_root_error

if /i "%~1"=="--service" goto :service

title Vibe - Startup
cls
echo ============================================================
echo              Vibe Launcher
echo ============================================================
echo.
echo [INFO] Project: %PROJECT_ROOT%
echo [INFO] Checking the environment and project dependencies...
echo.

call :check_node || goto :startup_error
call :configure_environment || goto :startup_error
call :check_node_dependencies || goto :startup_error
call :check_python || goto :startup_error
call :check_python_dependencies || goto :startup_error

if /i "%~1"=="--check" (
    echo.
    echo [SUCCESS] All startup checks passed.
    exit /b 0
)

echo.
echo [INFO] Starting each service in its own terminal window...

start "Vibe - Processor" "%ComSpec%" /d /c call "%~f0" --service processor
if errorlevel 1 goto :window_error

start "Vibe - Backend" "%ComSpec%" /d /c call "%~f0" --service backend
if errorlevel 1 goto :window_error

start "Vibe - Frontend" "%ComSpec%" /d /c call "%~f0" --service frontend
if errorlevel 1 goto :window_error

echo.
echo [SUCCESS] Frontend, Backend, and Processor windows were opened.
echo [INFO] Frontend: http://localhost:3000
echo [INFO] Backend:  http://localhost:4000/health
echo [INFO] Processor: http://localhost:8001/health
echo.
call :open_frontend_in_chrome
echo.
echo [INFO] Keep the three service windows open while using the app.
echo [INFO] This launcher window may now be closed.
timeout /t 5 /nobreak >nul
exit /b 0

:open_frontend_in_chrome
set "CHROME_EXE="
for /f "usebackq delims=" %%C in (`where chrome.exe 2^>nul`) do if not defined CHROME_EXE set "CHROME_EXE=%%C"
if not defined CHROME_EXE if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME_EXE if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME_EXE if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "CHROME_EXE=%LocalAppData%\Google\Chrome\Application\chrome.exe"

if not defined CHROME_EXE (
    echo [WARN] Google Chrome was not found. Open http://localhost:3000 manually.
    exit /b 0
)

echo [INFO] Waiting for the frontend before opening Google Chrome...
for /l %%N in (1,1,60) do (
    powershell.exe -NoLogo -NoProfile -NonInteractive -Command "try { $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000' -TimeoutSec 2; if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) { exit 0 } } catch {}; exit 1" >nul 2>&1
    if not errorlevel 1 (
        start "" "%CHROME_EXE%" "http://localhost:3000"
        if errorlevel 1 (
            echo [WARN] Chrome could not be opened. Open http://localhost:3000 manually.
        ) else (
            echo [SUCCESS] Opened http://localhost:3000 in Google Chrome.
        )
        exit /b 0
    )
    timeout /t 1 /nobreak >nul
)

echo [WARN] The frontend did not become ready within 60 seconds.
echo [ACTION] After the Frontend window says Ready, open http://localhost:3000 in Chrome.
exit /b 0

:check_node
where node.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js was not found.
    echo [ACTION] Install Node.js 22 or newer from https://nodejs.org/ and run this file again.
    exit /b 1
)

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found. Repair or reinstall Node.js, then run this file again.
    exit /b 1
)

set "NODE_MAJOR="
for /f "usebackq delims=" %%V in (`node.exe -p "process.versions.node.split('.')[0]" 2^>nul`) do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
    echo [ERROR] Node.js is installed but could not be started.
    exit /b 1
)
if %NODE_MAJOR% LSS 22 (
    echo [ERROR] Node.js 22 or newer is required. The installed version is:
    node.exe --version
    exit /b 1
)
for /f "usebackq delims=" %%V in (`node.exe --version`) do echo [OK] Node.js %%V
exit /b 0

:configure_environment
if not exist ".env" (
    if not exist ".env.example" (
        echo [ERROR] Neither .env nor .env.example was found.
        exit /b 1
    )
    copy /y ".env.example" ".env" >nul
    if errorlevel 1 (
        echo [ERROR] Could not create .env from .env.example.
        exit /b 1
    )
    echo [INFO] Created .env from .env.example.
) else (
    echo [OK] Environment file found.
)

if not exist ".processor-data" mkdir ".processor-data" >nul 2>&1
if not exist "Files\data" mkdir "Files\data" >nul 2>&1
if not exist "uploads" mkdir "uploads" >nul 2>&1
exit /b 0

:check_node_dependencies
node.exe -e "const f=require('fs'),p=require('path');for(const [n,d] of [['@agent-analyser/web','apps/web'],['@agent-analyser/api','apps/api']]){if(p.resolve(f.realpathSync('node_modules/'+n))!==p.resolve(d))process.exit(1)};for(const n of ['next','express','tsx'])require.resolve(n+'/package.json')" >nul 2>&1
if not errorlevel 1 (
    echo [OK] JavaScript dependencies are ready.
    exit /b 0
)

if exist "package-lock.json" (
    echo [INFO] JavaScript dependencies are missing or stale. Running npm ci...
    call npm.cmd ci
) else (
    echo [INFO] JavaScript dependencies are missing or stale. Running npm install...
    call npm.cmd install
)
if errorlevel 1 (
    echo [ERROR] JavaScript dependency installation failed.
    echo [ACTION] Check the messages above and your internet connection, then run this file again.
    exit /b 1
)

node.exe -e "const f=require('fs'),p=require('path');for(const [n,d] of [['@agent-analyser/web','apps/web'],['@agent-analyser/api','apps/api']]){if(p.resolve(f.realpathSync('node_modules/'+n))!==p.resolve(d))process.exit(1)};for(const n of ['next','express','tsx'])require.resolve(n+'/package.json')" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] JavaScript dependency verification failed after installation.
    exit /b 1
)
echo [OK] JavaScript dependencies installed successfully.
exit /b 0

:check_python
set "PYTHON_EXE=%PROJECT_ROOT%legacy\.venv\Scripts\python.exe"
if exist "%PYTHON_EXE%" (
    "%PYTHON_EXE%" --version >nul 2>&1
    if not errorlevel 1 goto :python_ready
    echo [WARN] The existing Python virtual environment is not usable. Recreating it...
)

set "PYTHON_BOOTSTRAP="
where py.exe >nul 2>&1
if not errorlevel 1 (
    py.exe -3 --version >nul 2>&1
    if not errorlevel 1 set "PYTHON_BOOTSTRAP=py.exe -3"
)
if not defined PYTHON_BOOTSTRAP (
    where python.exe >nul 2>&1
    if not errorlevel 1 (
        python.exe --version >nul 2>&1
        if not errorlevel 1 set "PYTHON_BOOTSTRAP=python.exe"
    )
)
if not defined PYTHON_BOOTSTRAP (
    echo [ERROR] Python 3 was not found.
    echo [ACTION] Install Python 3 from https://www.python.org/downloads/ and run this file again.
    exit /b 1
)

echo [INFO] Creating the Python virtual environment...
%PYTHON_BOOTSTRAP% -m venv "legacy\.venv"
if errorlevel 1 (
    echo [ERROR] Could not create the Python virtual environment.
    exit /b 1
)

:python_ready
for /f "usebackq tokens=*" %%V in (`"%PYTHON_EXE%" --version 2^>^&1`) do echo [OK] %%V virtual environment found.
exit /b 0

:check_python_dependencies
"%PYTHON_EXE%" -c "import fastapi,uvicorn,multipart,pandas,openpyxl,reportlab,requests,openai,google.genai,pydantic,dotenv,boto3" >nul 2>&1
if not errorlevel 1 (
    echo [OK] Processor dependencies are ready.
    exit /b 0
)

echo [INFO] Processor dependencies are missing. Installing them now...
"%PYTHON_EXE%" -m pip install --disable-pip-version-check -r "services\processor\requirements.txt"
if errorlevel 1 (
    echo [ERROR] Python dependency installation failed.
    echo [ACTION] Check the messages above and your internet connection, then run this file again.
    exit /b 1
)

"%PYTHON_EXE%" -c "import fastapi,uvicorn,multipart,pandas,openpyxl,reportlab,requests,openai,google.genai,pydantic,dotenv,boto3" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Processor dependency verification failed after installation.
    exit /b 1
)
echo [OK] Processor dependencies installed successfully.
exit /b 0

:service
if /i "%~2"=="frontend" goto :frontend
if /i "%~2"=="backend" goto :backend
if /i "%~2"=="processor" goto :processor
echo [ERROR] Unknown service: %~2
pause
exit /b 1

:frontend
title Vibe - Frontend - localhost:3000
echo ============================================================
echo [INFO] Starting Frontend at http://localhost:3000
echo ============================================================
echo.
call npm.cmd run dev -w @agent-analyser/web
set "SERVICE_EXIT=%ERRORLEVEL%"
goto :service_stopped

:backend
title Vibe - Backend - localhost:4000
echo ============================================================
echo [INFO] Starting Backend at http://localhost:4000
echo ============================================================
echo.
set "PORT=4000"
set "WEB_ORIGIN=http://localhost:3000"
set "PROCESSOR_URL=http://localhost:8001"
call npm.cmd run dev -w @agent-analyser/api
set "SERVICE_EXIT=%ERRORLEVEL%"
goto :service_stopped

:processor
title Vibe - Processor - localhost:8001
echo ============================================================
echo [INFO] Starting Processor at http://localhost:8001
echo ============================================================
echo.
set "PYTHON_EXE=%PROJECT_ROOT%legacy\.venv\Scripts\python.exe"
"%PYTHON_EXE%" -m uvicorn services.processor.main:app --reload --host 127.0.0.1 --port 8001
set "SERVICE_EXIT=%ERRORLEVEL%"
goto :service_stopped

:service_stopped
echo.
if "%SERVICE_EXIT%"=="0" (
    echo [INFO] The %~2 service stopped normally.
) else (
    echo [ERROR] The %~2 service failed with exit code %SERVICE_EXIT%.
    echo [ACTION] Review the error messages above, then close this window and run run.bat again.
)
echo.
pause
exit /b %SERVICE_EXIT%

:window_error
echo.
echo [ERROR] Windows could not open one or more service terminals.
goto :startup_error

:project_root_error
echo [ERROR] Could not open the project directory: %PROJECT_ROOT%
goto :startup_error

:startup_error
echo.
echo [FAILED] The project was not started.
echo [INFO] Fix the error shown above, then double-click run.bat again.
echo.
pause
exit /b 1
