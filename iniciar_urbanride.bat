@echo off
chcp 65001 >nul
title UrbanRide - Servidor Completo (PostgreSQL + Spring Boot)
echo ===============================================================
echo   1/2 Verificando e iniciando PostgreSQL (D:\pgsql - puerto 5432)
echo ===============================================================
"d:\pgsql\bin\pg_isready.exe" -h localhost -p 5432 >nul 2>&1
if errorlevel 1 (
    "d:\pgsql\bin\pg_ctl.exe" -D "d:\pgsql\data" -l "d:\pgsql\server.log" start
)
"d:\pgsql\bin\pg_isready.exe" -h localhost -p 5432
echo.
echo ===============================================================
echo   2/3 Empaquetando últimos cambios en el ejecutable (.jar)
echo ===============================================================
set "JAVA_HOME=C:\Program Files\Java\jdk-24"
if exist "C:\Program Files\JetBrains\IntelliJ IDEA 2025.2.4\plugins\maven\lib\maven3\bin\mvn.cmd" (
    pushd "%~dp0"
    call "C:\Program Files\JetBrains\IntelliJ IDEA 2025.2.4\plugins\maven\lib\maven3\bin\mvn.cmd" -o package -DskipTests -q
    popd
)
echo.
echo ===============================================================
echo   3/3 Iniciando UrbanRide en http://localhost:8080
echo ===============================================================
start "" "http://localhost:8080"
"C:\Program Files\Java\jdk-24\bin\java.exe" -jar "%~dp0target\proyecto-marcos-de-desarrollo-web-1.0-SNAPSHOT.jar"
pause
