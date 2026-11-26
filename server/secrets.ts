import { spawnSync } from "node:child_process";

const script = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Security
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
$result = @()
foreach ($value in $inputData.values) {
  if ($inputData.encrypt) {
    $bytes = [Text.Encoding]::UTF8.GetBytes([string]$value)
    $output = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $result += [Convert]::ToBase64String($output)
  } else {
    $bytes = [Convert]::FromBase64String([string]$value)
    $output = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $result += [Text.Encoding]::UTF8.GetString($output)
  }
}
ConvertTo-Json -Compress -InputObject @{ values = @($result) }
`;

export function protectValues(values: string[], encrypt: boolean): string[] {
  if (values.length === 0) return [];
  if (process.platform !== "win32") throw new Error("Proteção de dados disponível apenas no Windows.");
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    input: JSON.stringify({ values, encrypt }), encoding: "utf8", windowsHide: true, maxBuffer: 20 * 1024 * 1024
  });
  if (result.error || result.status !== 0) throw new Error(`Falha na proteção de dados do Windows: ${result.error?.message || result.stderr.trim() || `código ${result.status}`}`);
  const output: unknown = JSON.parse(result.stdout);
  if (!output || typeof output !== "object" || !("values" in output) || !Array.isArray(output.values) || output.values.length !== values.length || output.values.some((value: unknown) => typeof value !== "string")) {
    throw new Error("Resposta inválida da proteção de dados do Windows.");
  }
  return output.values;
}
