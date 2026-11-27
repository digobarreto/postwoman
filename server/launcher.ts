import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";

export type PwaShortcut = { shortcut: string; target: string; arguments: string };

/** Computes the 32-letter Chrome Web App ID for a given URL origin using Chromium's double-SHA-256 algorithm. */
export function computeChromePwaAppId(url: string): string {
  const manifestId = `${new URL(url).origin}/`;
  const inner = createHash("sha256").update(manifestId, "utf8").digest();
  const outer = createHash("sha256").update(inner).digest();
  const hex = outer.subarray(0, 16).toString("hex");
  let appId = "";
  for (const ch of hex) {
    appId += String.fromCharCode(97 + Number.parseInt(ch, 16));
  }
  return appId;
}

export function selectPwaShortcut(shortcuts: PwaShortcut[], url: string): PwaShortcut | undefined {
  const expected = `${new URL(url).origin}/`;
  const expectedAppId = computeChromePwaAppId(url);
  return shortcuts.find(item => {
    const executable = path.win32.basename(item.target).toLowerCase();
    if (!["chrome_proxy.exe", "chrome.exe"].includes(executable)) return false;
    const appIdMatch = /(?:^|\s)--app-id=([a-p]{32})(?:\s|$)/i.exec(item.arguments);
    if (!appIdMatch) return false;
    const match = /(?:^|\s)--app-url=(?:"([^"]+)"|(\S+))/i.exec(item.arguments);
    if (match) {
      const appUrl = match[1] || match[2];
      return appUrl === expected || appUrl === expected.slice(0, -1);
    }
    return appIdMatch[1].toLowerCase() === expectedAppId;
  });
}

function powershell(script: string, input = ""): string {
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    input, encoding: "utf8", windowsHide: true
  });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr.trim() || `Código ${result.status}`);
  return result.stdout.trim();
}

function findShortcuts(): PwaShortcut[] {
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('Desktop')
$paths = @(
  (Join-Path $desktop 'Postwoman.lnk'),
  (Join-Path $programs 'Postwoman.lnk')
)
if (Test-Path -LiteralPath $programs -PathType Container) {
  $paths += Get-ChildItem -LiteralPath $programs -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'Postwoman.lnk' }
}
$paths = $paths | Select-Object -Unique
$shell = New-Object -ComObject WScript.Shell
$items = @()
foreach ($shortcut in $paths) {
  if (Test-Path -LiteralPath $shortcut -PathType Leaf) {
    $item = $shell.CreateShortcut($shortcut)
    $items += @{ shortcut = $shortcut; target = $item.TargetPath; arguments = $item.Arguments }
  }
}
$chromeProxy = $null
foreach ($dir in @($env:LOCALAPPDATA, $env:ProgramFiles, \${env:ProgramFiles(x86)})) {
  if ($dir) {
    foreach ($exe in @('chrome_proxy.exe', 'chrome.exe')) {
      $candidate = Join-Path $dir ("Google\\Chrome\\Application\\" + $exe)
      if (Test-Path -LiteralPath $candidate -PathType Leaf) { $chromeProxy = $candidate; break }
    }
  }
  if ($chromeProxy) { break }
}
if ($chromeProxy -and $env:LOCALAPPDATA) {
  $userData = Join-Path $env:LOCALAPPDATA 'Google\\Chrome\\User Data'
  if (Test-Path -LiteralPath $userData -PathType Container) {
    foreach ($profile in Get-ChildItem -LiteralPath $userData -Directory -ErrorAction SilentlyContinue) {
      $webApps = Join-Path $profile.FullName 'Web Applications'
      if (Test-Path -LiteralPath $webApps -PathType Container) {
        foreach ($appDir in Get-ChildItem -LiteralPath $webApps -Directory -Filter '_crx_*' -ErrorAction SilentlyContinue) {
          if ($appDir.Name -match '^_crx_([a-p]{32})$') {
            $items += @{ shortcut = ''; target = $chromeProxy; arguments = "--profile-directory=""$($profile.Name)"" --app-id=$($Matches[1])" }
          }
        }
      }
    }
  }
}
ConvertTo-Json -Compress -InputObject @{ shortcuts = @($items) }
`;
  const output: unknown = JSON.parse(powershell(script));
  if (!output || typeof output !== "object" || !("shortcuts" in output) || !Array.isArray(output.shortcuts)) throw new Error("Não foi possível verificar os atalhos da PWA.");
  for (const item of output.shortcuts) {
    if (!item || typeof item !== "object" || typeof item.shortcut !== "string" || typeof item.target !== "string" || typeof item.arguments !== "string") {
      throw new Error("Dados inválidos ao verificar os atalhos da PWA.");
    }
  }
  return output.shortcuts;
}

function openShortcut(shortcut: string): void {
  powershell("$ErrorActionPreference='Stop'; [Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false); $path=[Console]::In.ReadToEnd(); Start-Process -FilePath $path -ErrorAction Stop", shortcut);
}

function openDirectPwa(target: string, rawArgs: string): void {
  const profileMatch = /--profile-directory=(?:"([^"]+)"|(\S+))/i.exec(rawArgs);
  const appIdMatch = /--app-id=([a-p]{32})/i.exec(rawArgs);
  const args: string[] = [];
  if (profileMatch) args.push(`--profile-directory=${profileMatch[1] || profileMatch[2]}`);
  if (appIdMatch) args.push(`--app-id=${appIdMatch[1]}`);
  const payload = JSON.stringify({ target, args });
  powershell(
    "$ErrorActionPreference='Stop'; [Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false); $p=[Console]::In.ReadToEnd() | ConvertFrom-Json; Start-Process -FilePath $p.target -ArgumentList @($p.args) -ErrorAction Stop",
    payload
  );
}

export async function openChrome(url: string): Promise<void> {
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
$url = [Console]::In.ReadToEnd()
$candidates = @()
foreach ($directory in @($env:LOCALAPPDATA, $env:ProgramFiles, \${env:ProgramFiles(x86)})) {
  if ($directory) { $candidates += (Join-Path $directory 'Google\\Chrome\\Application\\chrome.exe') }
}
foreach ($key in @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe')) {
  if (Test-Path -LiteralPath $key) {
    $value = (Get-Item -LiteralPath $key).GetValue('')
    if ($value) { $candidates += $value }
  }
}
$command = Get-Command chrome.exe -CommandType Application -ErrorAction SilentlyContinue
if ($command) { $candidates += $command.Source }
$chrome = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $chrome) { throw 'Google Chrome não encontrado. Instale o Chrome para abrir o Postwoman.' }
Start-Process -FilePath $chrome -ArgumentList @($url) -ErrorAction Stop
`;
  powershell(script, url);
}

export async function launchPostwoman(
  url: string,
  openBrowser: (url: string) => Promise<void> = openChrome,
  find: () => PwaShortcut[] = findShortcuts,
  launch: (shortcut: string) => void = openShortcut
): Promise<"pwa" | "browser"> {
  const shortcut = selectPwaShortcut(find(), url);
  if (shortcut) {
    if (shortcut.shortcut) launch(shortcut.shortcut);
    else openDirectPwa(shortcut.target, shortcut.arguments);
    return "pwa";
  }
  await openBrowser(url);
  return "browser";
}
