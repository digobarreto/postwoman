const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

let updateResult = { status: "skipped", updated: false };
try {
  updateResult = require("./updater.cjs").checkAndApplyUpdate(__dirname);
} catch (error) {
  console.error(`Falha ao verificar atualização: ${error instanceof Error ? error.message : String(error)}`);
}

const restartExisting = Boolean(updateResult && updateResult.updated) || process.argv.includes("--restart");

Promise.resolve().then(() => require("./dist-server/main.js").main(true, undefined, restartExisting)).catch(error => {
  const message = `Erro ao iniciar o Postwoman: ${error instanceof Error ? error.message : String(error)}`;
  console.error(message);
  if (process.env.APPDATA) {
    try {
      const directory = path.join(process.env.APPDATA, "postgirl");
      fs.mkdirSync(directory, { recursive: true });
      fs.appendFileSync(path.join(directory, "startup.log"), `${new Date().toISOString()} ${message}\n`);
    } catch (logError) {
      console.error(`Não foi possível gravar o log: ${String(logError)}`);
    }
  }
  const script = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show([Console]::In.ReadToEnd(), 'Postwoman', 'OK', 'Error')";
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { input: message, encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) console.error("Não foi possível exibir o erro de inicialização.");
  process.exitCode = 1;
});
