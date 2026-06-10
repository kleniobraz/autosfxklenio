@echo off
REM ===========================================================
REM Auto SFX Panel - Instalador para Windows
REM 1. Habilita o PlayerDebugMode (necessario pra extensao
REM    nao assinada carregar no Premiere)
REM 2. Copia o painel pra pasta de extensoes CEP do usuario
REM ===========================================================

echo.
echo [1/2] Habilitando PlayerDebugMode no registro...
reg add "HKCU\Software\Adobe\CSXS.9"  /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.10" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1

echo [2/2] Copiando o painel para a pasta de extensoes...
set "DEST=%APPDATA%\Adobe\CEP\extensions\AutoSFXPanel"
if exist "%DEST%" rmdir /s /q "%DEST%"
xcopy "%~dp0" "%DEST%\" /e /i /q /y >nul

echo.
echo Instalado em: %DEST%
echo.
echo Feche e abra o Premiere. O painel fica em:
echo Janela ^> Extensoes ^> Painel SFX
echo.
pause
