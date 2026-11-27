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

where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo npm nao encontrado. Reinstale o Node.js com npm e tente novamente.
  goto :error
)

node -e "const [major, minor] = process.versions.node.split('.').map(Number); if (major < 22 || (major === 22 && minor < 12)) process.exit(1);"
if errorlevel 1 (
  echo A versao do Node.js precisa ser 22.12 ou superior.
  goto :error
)

if exist "%~dp0updater.cjs" (
  node.exe "%~dp0updater.cjs" --skip-build
)

if not exist "node_modules\undici\package.json" (
  echo Instalando dependencias. Isso pode demorar...
  call npm.cmd ci
  if errorlevel 1 (
    echo Nao foi possivel instalar as dependencias.
    goto :error
  )
)

echo Preparando o Postwoman...
call npm.cmd run build
if errorlevel 1 (
  echo Nao foi possivel preparar o aplicativo. Confira os erros acima.
  goto :error
)

echo Iniciando o Postwoman...
wscript.exe "%~dp0create-shortcut.vbs"
if errorlevel 1 (
  echo Nao foi possivel criar o atalho na area de trabalho.
)
wscript.exe "%~dp0start-hidden.vbs" --restart
if errorlevel 1 (
  echo Nao foi possivel iniciar o aplicativo. Confira os erros acima.
  goto :error
)
echo O servidor sera iniciado em segundo plano. Use o atalho Postwoman na area de trabalho nas proximas vezes.
exit /b 0

:error
echo.
echo Pressione uma tecla para fechar esta janela.
pause >nul
exit /b 1