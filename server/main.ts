import path from "node:path";
import fs from "node:fs";
import { get, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { spawnSync } from "node:child_process";
import { Storage } from "./storage";
import { createApp } from "./web";
import { getSessionToken } from "./session";
import { launchPostwoman } from "./launcher";

async function openExternal(url: string): Promise<void> {
  const script = "$ErrorActionPreference='Stop'; $url=[Console]::In.ReadToEnd(); Start-Process -FilePath $url -ErrorAction Stop";
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { input: url, encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr.trim() || `Código ${result.status}`);
}

function verifyExisting(port: number, token: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const request = get({ host: "127.0.0.1", port, path: "/api/health", headers: { Authorization: `Bearer ${token}` }, agent: false, timeout: 5000 }, response => {
      if (response.statusCode !== 200) { response.resume(); resolve(false); return; }
      let data = "";
      response.setEncoding("utf8");
      response.on("data", chunk => {
        data += chunk;
        if (data.length > 1024) response.destroy(new Error("Resposta de verificação muito grande."));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const health: unknown = JSON.parse(data);
          resolve(!!health && typeof health === "object" && "app" in health && health.app === "Postwoman");
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on("timeout", () => request.destroy(new Error("Tempo de verificação esgotado.")));
    request.on("error", reject);
  });
}

function requestShutdown(port: number, token: string): Promise<boolean> {
  return new Promise(resolve => {
    const req = httpRequest({ host: "127.0.0.1", port, path: "/api/shutdown", method: "POST", headers: { Authorization: `Bearer ${token}` }, agent: false, timeout: 3000 }, response => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
    req.end();
  });
}

export async function main(background = process.argv.includes("--background"), launch = launchPostwoman, restartExisting = process.argv.includes("--restart")): Promise<Server | undefined> {
  if (process.platform !== "win32" || !process.env.APPDATA) throw new Error("O Postwoman requer Windows e a pasta APPDATA do usuário.");
  const directory = path.join(process.env.APPDATA, "postgirl");
  const storage = await Storage.open(directory);
  const token = getSessionToken(directory);
  const port = process.env.POSTWOMAN_PORT ? Number(process.env.POSTWOMAN_PORT) : 48372;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("POSTWOMAN_PORT deve ser uma porta entre 1024 e 65535.");
  const stopped = restartExisting ? await requestShutdown(port, token) : false;
  const app = createApp(storage, token, path.join(__dirname, "../dist"), openExternal, { autoStopOnClose: process.env.POSTWOMAN_AUTO_STOP !== "0" });
  const listenOnce = () => new Promise<boolean>((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    };
    app.once("error", onError);
    app.listen(port, "127.0.0.1", () => {
      app.off("error", onError);
      resolve(true);
    });
  });
  let started = await listenOnce();
  if (!started && restartExisting && stopped) {
    for (let attempt = 0; attempt < 30 && !started; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      started = await listenOnce();
    }
  }
  if (!started && !background) {
    throw new Error(`A porta ${port} já está em uso. Encerre a outra instância ou configure POSTWOMAN_PORT.`);
  }
  const origin = `http://127.0.0.1:${port}`;
  if (!started) {
    let verified: boolean;
    try {
      verified = await verifyExisting(port, token);
    } catch (error) {
      throw new Error(`A porta ${port} está ocupada e o Postwoman não pôde ser verificado.`, { cause: error });
    }
    if (!verified) throw new Error(`A porta ${port} está ocupada por outro serviço ou sessão.`);
  }
  const url = `${origin}/#${token}`;
  if (!background) console.log(`Postwoman iniciado. Mantenha esta janela aberta.\nSe necessário, abra este endereço no navegador:\n${url}`);
  try {
    const opened = await launch(url);
    if (!background) console.log(opened === "pwa" ? "Postwoman aberto na janela do aplicativo instalado no Chrome." : "PWA do Chrome não encontrada para esta porta; aberto no Chrome. Instale o aplicativo para abri-lo diretamente na próxima vez.");
  } catch (error) {
    if (background) {
      if (started) await new Promise<void>(resolve => app.close(() => resolve()));
      throw error;
    }
    console.error(`Não foi possível abrir o Postwoman automaticamente: ${error instanceof Error ? error.message : String(error)}. Use o endereço exibido acima.`);
  }
  return started ? app : undefined;
}

if (require.main === module) main().catch(error => {
  const message = `Erro ao iniciar o Postwoman: ${error instanceof Error ? error.message : String(error)}`;
  console.error(message);
  if (process.argv.includes("--background")) {
    if (process.env.APPDATA) {
      try { fs.mkdirSync(path.join(process.env.APPDATA, "postgirl"), { recursive: true }); fs.appendFileSync(path.join(process.env.APPDATA, "postgirl", "startup.log"), `${new Date().toISOString()} ${message}\n`); }
      catch (logError) { console.error(`Não foi possível gravar o log: ${String(logError)}`); }
    }
    const script = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show([Console]::In.ReadToEnd(), 'Postwoman', 'OK', 'Error')";
    spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { input: message, encoding: "utf8", windowsHide: true });
  }
  process.exitCode = 1;
});
