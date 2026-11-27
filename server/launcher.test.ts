import { describe, expect, it, vi } from "vitest";
import { computeChromePwaAppId, launchPostwoman, selectPwaShortcut, type PwaShortcut } from "./launcher";

const shortcut: PwaShortcut = {
  shortcut: "C:\\Users\\Pessoa\\Desktop\\Postwoman.lnk",
  target: "C:\\Program Files\\Google\\Chrome\\Application\\chrome_proxy.exe",
  arguments: '--profile-directory=Default --app-id=emaefdeadflgnnbegejkaekmgkojijik --app-url=http://127.0.0.1:48372/ --app-launch-source=4'
};
const modernChromeShortcut: PwaShortcut = {
  shortcut: "C:\\Users\\Pessoa\\Desktop\\Postwoman.lnk",
  target: "C:\\Program Files\\Google\\Chrome\\Application\\chrome_proxy.exe",
  arguments: "--profile-directory=Default --app-id=emaefdeadflgnnbegejkaekmgkojijik"
};
const edgeShortcut: PwaShortcut = { ...shortcut, target: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge_proxy.exe", shortcut: "C:\\Users\\Pessoa\\Desktop\\Edge Postwoman.lnk" };
const url = "http://127.0.0.1:48372/#token";

describe("inicialização da PWA", () => {
  it("abre o atalho instalado para a origem correta sem abrir o navegador", async () => {
    const openBrowser = vi.fn(async () => {});
    const launch = vi.fn();
    expect(await launchPostwoman(url, openBrowser, () => [edgeShortcut, shortcut], launch)).toBe("pwa");
    expect(launch).toHaveBeenCalledWith(shortcut.shortcut);
    expect(openBrowser).not.toHaveBeenCalled();
  });
  it("não abre o atalho do Edge e usa o Chrome quando só existe PWA no Edge", async () => {
    const openBrowser = vi.fn(async () => {});
    const launch = vi.fn();
    expect(await launchPostwoman(url, openBrowser, () => [edgeShortcut], launch)).toBe("browser");
    expect(openBrowser).toHaveBeenCalledWith(url);
    expect(launch).not.toHaveBeenCalled();
  });
  it("ignora atalhos de outra porta e usa o navegador quando não há instalação correspondente", async () => {
    const openBrowser = vi.fn(async () => {});
    const launch = vi.fn();
    expect(await launchPostwoman("http://127.0.0.1:50000/#token", openBrowser, () => [shortcut], launch)).toBe("browser");
    expect(openBrowser).toHaveBeenCalledWith("http://127.0.0.1:50000/#token");
    expect(launch).not.toHaveBeenCalled();
  });
  it("aceita endereço entre aspas e rejeita atalhos que não são da PWA", () => {
    expect(selectPwaShortcut([{ ...shortcut, arguments: shortcut.arguments.replace("--app-url=http://127.0.0.1:48372/", '--app-url="http://127.0.0.1:48372/"') }], url)).toBeDefined();
    expect(selectPwaShortcut([{ ...shortcut, target: "C:\\outro.exe" }], url)).toBeUndefined();
    expect(selectPwaShortcut([{ ...shortcut, arguments: "--app-url=http://127.0.0.1:48372/" }], url)).toBeUndefined();
  });
  it("propaga falhas ao abrir o atalho instalado", async () => {
    const openBrowser = vi.fn(async () => {});
    await expect(launchPostwoman(url, openBrowser, () => [shortcut], () => { throw new Error("Bloqueado"); })).rejects.toThrow("Bloqueado");
    expect(openBrowser).not.toHaveBeenCalled();
  });
  it("informa falha ao abrir o Chrome, sem recorrer ao Edge", async () => {
    const launch = vi.fn();
    await expect(launchPostwoman(url, async () => { throw new Error("Google Chrome não encontrado"); }, () => [edgeShortcut], launch)).rejects.toThrow("Google Chrome não encontrado");
    expect(launch).not.toHaveBeenCalled();
  });
  it("calcula o app-id do Chrome e prioriza atalho moderno sem --app-url para a porta correta", async () => {
    expect(computeChromePwaAppId(url)).toBe("emaefdeadflgnnbegejkaekmgkojijik");
    const openBrowser = vi.fn(async () => {});
    const launch = vi.fn();
    expect(await launchPostwoman(url, openBrowser, () => [modernChromeShortcut], launch)).toBe("pwa");
    expect(launch).toHaveBeenCalledWith(modernChromeShortcut.shortcut);
    expect(openBrowser).not.toHaveBeenCalled();

    const openBrowserOtherPort = vi.fn(async () => {});
    const launchOtherPort = vi.fn();
    expect(await launchPostwoman("http://127.0.0.1:50000/#token", openBrowserOtherPort, () => [modernChromeShortcut], launchOtherPort)).toBe("browser");
    expect(openBrowserOtherPort).toHaveBeenCalledWith("http://127.0.0.1:50000/#token");
    expect(launchOtherPort).not.toHaveBeenCalled();
  });
  it("ignora o atalho unificado da Área de Trabalho (wscript.exe) e abre o atalho PWA do Menu Iniciar sem loop", async () => {
    const unifiedDesktopShortcut: PwaShortcut = {
      shortcut: "C:\\Users\\Pessoa\\Desktop\\Postwoman.lnk",
      target: "C:\\Windows\\System32\\wscript.exe",
      arguments: '"C:\\postwoman\\start-hidden.vbs"'
    };
    const startMenuPwaShortcut: PwaShortcut = {
      ...modernChromeShortcut,
      shortcut: "C:\\Users\\Pessoa\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\apps do Chrome\\Postwoman.lnk"
    };
    const openBrowser = vi.fn(async () => {});
    const launch = vi.fn();
    expect(await launchPostwoman(url, openBrowser, () => [unifiedDesktopShortcut, startMenuPwaShortcut], launch)).toBe("pwa");
    expect(launch).toHaveBeenCalledWith(startMenuPwaShortcut.shortcut);
    expect(openBrowser).not.toHaveBeenCalled();
  });
});
