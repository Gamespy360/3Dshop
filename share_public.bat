@echo off
title KeyForge Public Share
cd /d "%~dp0"

echo Starting KeyForge server in a separate window...
start "KeyForge Server" python server.py
timeout /t 2 /nobreak >nul

echo.
echo Starting free public HTTPS tunnel (localhost.run via built-in SSH)...
echo Share the https://....lhr.life link shown below with others!
echo Close both windows when you are done sharing.
echo.
ssh.exe -T -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -R 80:127.0.0.1:8080 nokey@localhost.run
pause
