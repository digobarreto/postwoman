import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import initSqlJs, { Database } from "sql.js";
import type { Auth, State, Variable } from "./types";
import { protectValues } from "./secrets";
import { newAuth } from "./auth";

const emptyState = (): State => ({ collections: [], requests: [], globals: [], environments: [], activeEnvironmentId: "", history: [] });

export class Storage {
  private constructor(private db: Database, private file: string, private makeDatabase: (data: Uint8Array) => Database) {}

  static async open(directory: string): Promise<Storage> {
    const SQL = await initSqlJs({ locateFile: file => require.resolve(`sql.js/dist/${file}`) });
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, "postgirl.sqlite");
    const db = new SQL.Database(fs.existsSync(file) ? fs.readFileSync(file) : undefined);
    const version = Number(db.exec("PRAGMA user_version")[0].values[0][0]);
    if (version > 1) throw new Error("O banco foi criado por uma versão mais recente do Postwoman.");
    db.run("CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)");
    if (version === 0) db.run("PRAGMA user_version = 1");
    return new Storage(db, file, data => new SQL.Database(data));
  }

  private transform(state: State, encrypt: boolean): State {
    const copy = structuredClone(state);
    const values: { get: () => string; set: (value: string) => void }[] = [];
    const variables = (items: Variable[]) => items.forEach(item => { if (item.secret && item.value) values.push({ get: () => item.value, set: value => { item.value = value; } }); });
    variables(copy.globals);
    copy.collections.forEach(item => variables(item.variables));
    copy.environments.forEach(item => variables(item.variables));
    const authValues = (auth: Pick<Auth, "password" | "token" | "value" | "clientSecret">) => {
      for (const key of ["password", "token", "value", "clientSecret"] as const) {
        if (auth[key]) values.push({ get: () => auth[key], set: value => { auth[key] = value; } });
      }
    };
    copy.collections.forEach(item => { if (item.auth) authValues(item.auth); });
    copy.requests.forEach(item => authValues(item.auth));
    const transformed = protectValues(values.map(value => value.get()), encrypt);
    values.forEach((value, i) => value.set(transformed[i]));
    return copy;
  }

  read(): State {
    const result = this.db.exec("SELECT data FROM app_state WHERE id = 1");
    if (!result.length) return emptyState();
    const state = JSON.parse(String(result[0].values[0][0])) as State;
    for (const collection of state.collections) { collection.folders ??= []; collection.auth ??= newAuth(); }
    return this.transform(state, false);
  }

  save(state: State): void {
    const data = JSON.stringify(this.transform(state, true));
    const updated = this.makeDatabase(this.db.export());
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      updated.run("INSERT OR REPLACE INTO app_state (id, data) VALUES (1, ?)", [data]);
      fs.writeFileSync(temp, updated.export(), { flag: "wx" });
      fs.renameSync(temp, this.file);
      this.db.close();
      this.db = updated;
    } catch (error) {
      updated.close();
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
      throw error;
    }
  }
}
