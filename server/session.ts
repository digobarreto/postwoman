import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { protectValues } from "./secrets";

export function getSessionToken(directory: string): string {
  const file = path.join(directory, "session.key");
  if (!fs.existsSync(file)) {
    const token = randomBytes(32).toString("base64url");
    const encrypted = protectValues([token], true)[0];
    try {
      fs.writeFileSync(file, encrypted, { flag: "wx" });
      return token;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
  const encrypted = fs.readFileSync(file, "utf8");
  const token = protectValues([encrypted], false)[0];
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Chave de sessão inválida.");
  return token;
}
