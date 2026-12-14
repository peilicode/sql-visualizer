@echo off
rem SQL-Bühne mit lokalem Backend starten (Windows). Braucht Java 21.
rem Öffnet den Browser mit dem Link für diesen Start. Beenden mit Strg+C.
setlocal
cd /d "%~dp0backend"
where java >nul 2>nul
if errorlevel 1 if not defined JAVA_HOME (
  echo SQL-Buehne braucht Java 21 ^(JDK^). Bitte installieren, z. B. Eclipse Temurin 21.
  exit /b 1
)
set "URLFILE=%TEMP%\sqlbuehne-url-%RANDOM%%RANDOM%.txt"
if exist "%URLFILE%" del "%URLFILE%"
start "" /b powershell -NoProfile -Command "$f='%URLFILE%'; for($i=0;$i -lt 600 -and -not (Test-Path $f);$i++){Start-Sleep -Milliseconds 500}; if(Test-Path $f){Start-Process (Get-Content $f -Raw).Trim(); Remove-Item $f}"
call gradlew.bat -q --console=plain bootRun -PurlFile="%URLFILE%"
endlocal
