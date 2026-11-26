import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const { checkAndApplyUpdate } = require("../updater.cjs") as {
  checkAndApplyUpdate: (
    directory: string,
    options?: {
      skipBuild?: boolean;
      timeoutMs?: number;
      runNpm?: (args: string[], cwd: string) => { ok: boolean; error?: string };
      log?: (msg: string) => void;
    }
  ) => { status: string; updated: boolean; from?: string; to?: string; error?: string };
};

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(args: string[], cwd: string): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (res.error || res.status !== 0) {
    throw new Error(`git ${args.join(" ")} falhou: ${res.error?.message || res.stderr || res.stdout}`);
  }
  return (res.stdout || "").trim();
}

function setupRepoPair() {
  const root = makeTempDir("postwoman-updater-");
  const remote = path.join(root, "remote.git");
  const upstreamWork = path.join(root, "upstream-work");
  const local = path.join(root, "local");

  git(["init", "--bare", remote], root);
  git(["symbolic-ref", "HEAD", "refs/heads/main"], remote);
  git(["clone", remote, upstreamWork], root);
  git(["config", "core.autocrlf", "false"], upstreamWork);
  git(["config", "user.name", "Test"], upstreamWork);
  git(["config", "user.email", "test@example.com"], upstreamWork);
  git(["checkout", "-b", "main"], upstreamWork);
  fs.writeFileSync(path.join(upstreamWork, "README.md"), "v1\n");
  fs.writeFileSync(path.join(upstreamWork, "package.json"), JSON.stringify({ name: "test", version: "1.0.0" }));
  fs.writeFileSync(path.join(upstreamWork, "package-lock.json"), "{}\n");
  git(["add", "."], upstreamWork);
  git(["commit", "-m", "initial"], upstreamWork);
  git(["push", "-u", "origin", "main"], upstreamWork);

  git(["clone", "-c", "core.autocrlf=false", remote, local], root);
  git(["config", "user.name", "Test"], local);
  git(["config", "user.email", "test@example.com"], local);
  return { remote, upstreamWork, local };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("atualização automática via Git", () => {
  it("retorna up-to-date quando o repositório já está atualizado", () => {
    const { local } = setupRepoPair();
    const runNpm = vi.fn(() => ({ ok: true }));
    const result = checkAndApplyUpdate(local, { runNpm, log: () => {} });
    expect(result.status).toBe("up-to-date");
    expect(result.updated).toBe(false);
    expect(runNpm).not.toHaveBeenCalled();
  }, 30000);

  it("aplica git pull --ff-only, executa npm ci quando package-lock muda e compila", () => {
    const { upstreamWork, local } = setupRepoPair();
    fs.writeFileSync(path.join(upstreamWork, "README.md"), "v2\n");
    fs.writeFileSync(path.join(upstreamWork, "package-lock.json"), '{"lockfileVersion":3}\n');
    git(["add", "."], upstreamWork);
    git(["commit", "-m", "update with lockfile"], upstreamWork);
    git(["push"], upstreamWork);

    const runNpm = vi.fn(() => ({ ok: true }));
    const result = checkAndApplyUpdate(local, { runNpm, log: () => {} });
    expect(result.status).toBe("updated");
    expect(result.updated).toBe(true);
    expect(fs.readFileSync(path.join(local, "README.md"), "utf8")).toBe("v2\n");
    expect(runNpm).toHaveBeenNthCalledWith(1, ["ci"], local);
    expect(runNpm).toHaveBeenNthCalledWith(2, ["run", "build"], local);
  }, 30000);

  it("ignora atualização quando há alterações locais não commitadas", () => {
    const { upstreamWork, local } = setupRepoPair();
    fs.writeFileSync(path.join(upstreamWork, "README.md"), "v2\n");
    git(["add", "."], upstreamWork);
    git(["commit", "-m", "remote change"], upstreamWork);
    git(["push"], upstreamWork);

    fs.writeFileSync(path.join(local, "README.md"), "dirty-local\n");
    const runNpm = vi.fn(() => ({ ok: true }));
    const result = checkAndApplyUpdate(local, { runNpm, log: () => {} });
    expect(result.status).toBe("dirty");
    expect(result.updated).toBe(false);
    expect(fs.readFileSync(path.join(local, "README.md"), "utf8")).toBe("dirty-local\n");
    expect(runNpm).not.toHaveBeenCalled();
  }, 30000);

  it("ignora atualização quando o branch local divergiu do remoto", () => {
    const { upstreamWork, local } = setupRepoPair();
    fs.writeFileSync(path.join(upstreamWork, "README.md"), "remote-v2\n");
    git(["add", "."], upstreamWork);
    git(["commit", "-m", "remote change"], upstreamWork);
    git(["push"], upstreamWork);

    fs.writeFileSync(path.join(local, "local.txt"), "local-commit\n");
    git(["add", "."], local);
    git(["commit", "-m", "local ahead"], local);

    const runNpm = vi.fn(() => ({ ok: true }));
    const result = checkAndApplyUpdate(local, { runNpm, log: () => {} });
    expect(result.status).toBe("diverged");
    expect(result.updated).toBe(false);
    expect(fs.existsSync(path.join(local, "local.txt"))).toBe(true);
    expect(runNpm).not.toHaveBeenCalled();
  }, 30000);

  it("reverte o commit se o build falhar após o pull", () => {
    const { upstreamWork, local } = setupRepoPair();
    const initialHead = git(["rev-parse", "HEAD"], local);
    fs.writeFileSync(path.join(upstreamWork, "README.md"), "broken-v2\n");
    git(["add", "."], upstreamWork);
    git(["commit", "-m", "broken commit"], upstreamWork);
    git(["push"], upstreamWork);

    const runNpm = vi.fn((args: string[]) => (args[0] === "run" ? { ok: false, error: "tsc error" } : { ok: true }));
    const result = checkAndApplyUpdate(local, { runNpm, log: () => {} });
    expect(result.status).toBe("build-failed");
    expect(result.updated).toBe(false);
    expect(git(["rev-parse", "HEAD"], local)).toBe(initialHead);
    expect(fs.readFileSync(path.join(local, "README.md"), "utf8")).toBe("v1\n");
  }, 30000);

  it("respeita POSTWOMAN_AUTO_UPDATE=0 e pasta sem repositório Git", () => {
    const nonGit = makeTempDir("postwoman-nongit-");
    expect(checkAndApplyUpdate(nonGit, { log: () => {} })).toEqual({ status: "not-git-repo", updated: false });
    vi.stubEnv("POSTWOMAN_AUTO_UPDATE", "0");
    expect(checkAndApplyUpdate(nonGit, { log: () => {} })).toEqual({ status: "disabled", updated: false });
  });
});
