@echo off
title Organizador - deixe esta janela aberta
cd /d "%~dp0"
node server.js --abrir
if errorlevel 1 pause
