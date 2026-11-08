@echo off
echo ========================================================
echo Cleaning up any old processes on ports 5174 and 5000...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":5174.*LISTENING"') do taskkill /f /pid %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":5000.*LISTENING"') do taskkill /f /pid %%a >nul 2>&1

echo ========================================================
echo Starting Echo Backend and Feishin Web Server...
echo.
echo Open on your PC:
echo   http://localhost:5174
echo.
echo Share with friends on your Wi-Fi:
echo   http://172.16.148.201:5174
echo ========================================================
pnpm run web
