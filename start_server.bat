@echo off
title KeyForge Custom Keychain Studio
cd /d "%~dp0"
echo Starting KeyForge server on http://localhost:8080 ...
start "" "http://localhost:8080"
python server.py
pause
