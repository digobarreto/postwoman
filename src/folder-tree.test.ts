import { expect, it } from "vitest";
import type { RequestItem } from "../server/types";
import { buildFolderTree, folderPaths } from "./folder-tree";
import { newAuth } from "../server/auth";

const request = (id: string, folder: string): RequestItem => ({
  id, name: id, collectionId: "c", folder, method: "GET", url: "", params: [], headers: [], bodyType: "none", body: "", form: [], auth: newAuth()
});

it("organiza requisições na raiz e em pastas, incluindo pais implícitos e pastas vazias", () => {
  const tree = buildFolderTree(["A / B", "Vazia"], [request("raiz", ""), request("pai", "A"), request("filho", "A / B"), request("antiga", "C / D")]);
  expect(folderPaths(tree)).toEqual(["A", "A / B", "Vazia", "C", "C / D"]);
  expect(tree.requests.map(item => item.id)).toEqual(["raiz"]);
  expect(tree.folders[0].requests.map(item => item.id)).toEqual(["pai"]);
  expect(tree.folders[0].folders[0].requests.map(item => item.id)).toEqual(["filho"]);
  expect(tree.folders[2].folders[0].requests.map(item => item.id)).toEqual(["antiga"]);
});
