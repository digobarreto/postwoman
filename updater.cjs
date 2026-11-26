const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function defaultLog(message) {
  if (!process.env.APPDATA) return;
  try {
    const directory = path.join(process.env.APPDATA, "postgirl");
    fs.mkdirSync(directory, { recursive: true });
    fs.appendFileSync(path.join(directory, "startup.log"), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Ignore log errors so startup is never blocked
  }
}

function runGit(args, cwd, timeoutMs = 15000) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    timeout: timeoutMs,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
  });
  const stderr = (result.stderr || "").trim();
  const stdout = (result.stdout || "").trim();
  const ok = !result.error && result.status === 0;
  return {
    ok,
    stdout,
    stderr,
    rawStdout: result.stdout || "",
    error: ok ? "" : (result.error?.message || stderr || stdout || `Código ${result.status}`)
  };
}

function defaultRunNpm(args, cwd) {
  const result = process.platform === "win32"
    ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `npm.cmd ${args.join(" ")}`], {
        cwd,
        encoding: "utf8",
        windowsHide: true,
        timeout: 180000
      })
    : spawnSync("npm", args, {
        cwd,
        encoding: "utf8",
        windowsHide: true,
        timeout: 180000
      });
  const ok = !result.error && result.status === 0;
  const stderr = (result.stderr || "").trim();
  const stdout = (result.stdout || "").trim();
  return {
    ok,
    error: ok ? "" : (result.error?.message || stderr || stdout || `Código ${result.status}`)
  };
}

/**
 * Checks for upstream Git updates and applies fast-forward pulls safely on startup.
 * Never throws; returns a structured status object so startup can continue offline or when dirty.
 */
function checkAndApplyUpdate(directory, options = {}) {
  const log = typeof options.log === "function" ? options.log : defaultLog;
  try {
    const toggle = (process.env.POSTWOMAN_AUTO_UPDATE || "").trim().toLowerCase();
    if (toggle === "0" || toggle === "false") {
      return { status: "disabled", updated: false };
    }
    if (!fs.existsSync(path.join(directory, ".git"))) {
      return { status: "not-git-repo", updated: false };
    }
    const gitCheck = runGit(["--version"], directory, 5000);
    if (!gitCheck.ok) {
      log(`Atualização ignorada: Git indisponível (${gitCheck.error}).`);
      return { status: "git-unavailable", updated: false, error: gitCheck.error };
    }
    const statusCheck = runGit(["status", "--porcelain"], directory, 8000);
    if (!statusCheck.ok) {
      log(`Atualização ignorada: falha ao verificar estado do Git (${statusCheck.error}).`);
      return { status: "fetch-failed", updated: false, error: statusCheck.error };
    }
    if (statusCheck.rawStdout.trim().length > 0) {
      log("Atualização automática ignorada: existem alterações locais não commitadas.");
      return { status: "dirty", updated: false };
    }
    const upstreamCheck = runGit(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], directory, 5000);
    if (!upstreamCheck.ok) {
      return { status: "no-upstream", updated: false };
    }

    const envTimeout = Number(process.env.POSTWOMAN_UPDATE_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 8000);

    const fetchResult = runGit(["fetch", "--quiet"], directory, timeoutMs);
    if (!fetchResult.ok) {
      log(`Não foi possível verificar atualizações no GitHub: ${fetchResult.error}`);
      return { status: "fetch-failed", updated: false, error: fetchResult.error };
    }

    const localHead = runGit(["rev-parse", "HEAD"], directory, 5000);
    const remoteHead = runGit(["rev-parse", "@{u}"], directory, 5000);
    if (!localHead.ok || !remoteHead.ok) {
      const error = localHead.error || remoteHead.error;
      log(`Falha ao comparar revisões Git: ${error}`);
      return { status: "fetch-failed", updated: false, error };
    }

    const from = localHead.stdout;
    const to = remoteHead.stdout;
    if (from === to) {
      return { status: "up-to-date", updated: false, from, to };
    }

    const ancestorCheck = runGit(["merge-base", "--is-ancestor", "HEAD", "@{u}"], directory, 5000);
    if (!ancestorCheck.ok) {
      log("Atualização automática ignorada: o branch local divergiu ou está à frente do remoto.");
      return { status: "diverged", updated: false, from, to };
    }

    const diffResult = runGit(["diff", "--name-only", "HEAD..@{u}"], directory, 5000);
    const changedFiles = diffResult.ok ? diffResult.stdout.split(/\r?\n/).filter(Boolean) : [];
    const needsInstall = changedFiles.includes("package-lock.json") || changedFiles.includes("package.json");

    const pullResult = runGit(["pull", "--ff-only", "--quiet"], directory, timeoutMs);
    if (!pullResult.ok) {
      log(`Falha ao aplicar git pull: ${pullResult.error}`);
      return { status: "pull-failed", updated: false, from, to, error: pullResult.error };
    }

    const runNpm = typeof options.runNpm === "function" ? options.runNpm : defaultRunNpm;
    if (needsInstall || (!options.runNpm && !fs.existsSync(path.join(directory, "node_modules")))) {
      const installResult = runNpm(["ci"], directory);
      if (!installResult.ok) {
        runGit(["reset", "--hard", from], directory, 15000);
        log(`Falha ao instalar dependências após atualização (revertido para ${from.slice(0, 7)}): ${installResult.error}`);
        return { status: "install-failed", updated: false, from, to, error: installResult.error };
      }
    }

    if (!options.skipBuild) {
      const buildResult = runNpm(["run", "build"], directory);
      if (!buildResult.ok) {
        runGit(["reset", "--hard", from], directory, 15000);
        log(`Falha ao compilar atualização (revertido para ${from.slice(0, 7)}): ${buildResult.error}`);
        return { status: "build-failed", updated: false, from, to, error: buildResult.error };
      }
    }

    log(`Postwoman atualizado automaticamente: ${from.slice(0, 7)} -> ${to.slice(0, 7)}`);
    return { status: "updated", updated: true, from, to };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`Erro inesperado na atualização automática: ${message}`);
    return { status: "fetch-failed", updated: false, error: message };
  }
}

if (require.main === module) {
  const skipBuild = process.argv.includes("--skip-build");
  const result = checkAndApplyUpdate(__dirname, { skipBuild });
  if (result.status === "updated") {
    console.log(`Postwoman atualizado para a revisão ${result.to.slice(0, 7)}.`);
  } else if (result.status === "dirty") {
    console.log("Atualização automática ignorada: existem alterações locais não commitadas.");
  } else if (result.status === "diverged") {
    console.log("Atualização automática ignorada: branch local divergente do remoto.");
  } else if (result.error) {
    console.log(`Não foi possível atualizar automaticamente (${result.status}): ${result.error}`);
  }
}

module.exports = { checkAndApplyUpdate };
