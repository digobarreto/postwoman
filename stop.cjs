const fs = require("node:fs");
const path = require("node:path");
const { get, request } = require("node:http");

function probeHealth(host, port, token) {
  return new Promise(resolve => {
    const req = get(
      { host, port, path: "/api/health", headers: { Authorization: `Bearer ${token}` }, agent: false, timeout: 500 },
      res => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

function sendShutdown(host, port, token) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host, port, path: "/api/shutdown", method: "POST", headers: { Authorization: `Bearer ${token}` }, agent: false, timeout: 3000 },
      res => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }
    );
    req.on("timeout", () => req.destroy(new Error("Tempo limite esgotado ao aguardar resposta do servidor.")));
    req.on("error", err => {
      if (err && err.code === "ECONNREFUSED") resolve(-1);
      else reject(err);
    });
    req.end();
  });
}

async function stopServer(options = {}) {
  const host = options.host ?? "127.0.0.1";
  const rawPort = options.port ?? (process.env.POSTWOMAN_PORT ? Number(process.env.POSTWOMAN_PORT) : 48372);
  if (!Number.isInteger(rawPort) || rawPort < 1024 || rawPort > 65535) {
    throw new Error("POSTWOMAN_PORT deve ser uma porta entre 1024 e 65535.");
  }

  let token = options.token;
  if (!token) {
    const appDataDir = options.appDataDir ?? (process.env.APPDATA ? path.join(process.env.APPDATA, "postgirl") : "");
    if (!appDataDir) throw new Error("Pasta APPDATA do usuário não encontrada.");
    const keyFile = path.join(appDataDir, "session.key");
    if (!fs.existsSync(keyFile)) return { stopped: false, reason: "not-running" };
    const sessionModulePath = path.join(__dirname, "dist-server", "session.js");
    if (!fs.existsSync(sessionModulePath)) {
      throw new Error("Build do servidor não encontrado em dist-server/session.js. Execute start.cmd ou npm run build.");
    }
    const { getSessionToken } = require(sessionModulePath);
    token = getSessionToken(appDataDir);
  }

  const statusCode = await sendShutdown(host, rawPort, token);
  if (statusCode === -1) return { stopped: false, reason: "not-running" };
  if (statusCode !== 200) {
    throw new Error(`Não foi possível encerrar o servidor na porta ${rawPort} (HTTP ${statusCode}).`);
  }

  const waitTimeoutMs = options.waitTimeoutMs ?? 3000;
  const deadline = Date.now() + waitTimeoutMs;
  while (Date.now() < deadline) {
    const alive = await probeHealth(host, rawPort, token);
    if (!alive) return { stopped: true, reason: "stopped" };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`O servidor na porta ${rawPort} recebeu o comando de parada, mas ainda está ativo.`);
}

module.exports = { stopServer };

if (require.main === module) {
  stopServer()
    .then(result => {
      console.log(result.stopped ? "Servidor do Postwoman encerrado com sucesso." : "O servidor do Postwoman já está parado.");
    })
    .catch(error => {
      console.error(`Erro ao encerrar o servidor do Postwoman: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
