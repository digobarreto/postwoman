@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo Nao foi possivel acessar a pasta do Postwoman.
  goto :error
)

where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node.js 22.12 ou superior e tente novamente.
  goto :error
)

node.exe "%~dp0stop.cjs"
if errorlevel 1 (
  goto :error
)
exit /b 0

:error
echo.
echo Pressione uma tecla para fechar esta janela.
pause >nul
exit /b 1
