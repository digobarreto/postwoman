import { spawnSync } from "node:child_process";
import path from "node:path";

export type PwaShortcut = { shortcut: string; target: string; arguments: string };

export function selectPwaShortcut(shortcuts: PwaShortcut[], url: string): PwaShortcut | undefined {
  const expected = `${new URL(url).origin}/`;
  return shortcuts.find(item => {
    const executable = path.win32.basename(item.target).toLowerCase();
    if (!["chrome_proxy.exe", "chrome.exe"].includes(executable)) return false;
    if (!/(?:^|\s)--app-id=[a-p]{32}(?:\s|$)/i.test(item.arguments)) return false;
    const match = /(?:^|\s)--app-url=(?:"([^"]+)"|(\S+))/i.exec(item.arguments);
    const appUrl = match?.[1] || match?.[2];
    return appUrl === expected || appUrl === expected.slice(0, -1);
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
  (Join-Path $programs 'Postwoman.lnk'),
  (Join-Path $programs 'Chrome Apps\\Postwoman.lnk')
)
$shell = New-Object -ComObject WScript.Shell
$items = @()
foreach ($shortcut in $paths) {
  if (Test-Path -LiteralPath $shortcut -PathType Leaf) {
    $item = $shell.CreateShortcut($shortcut)
    $items += @{ shortcut = $shortcut; target = $item.TargetPath; arguments = $item.Arguments }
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
    launch(shortcut.shortcut);
    return "pwa";
  }
  await openBrowser(url);
  return "browser";
}
