import type { RequestItem } from "../server/types";

export type FolderNode = { name: string; path: string; folders: FolderNode[]; requests: RequestItem[] };
export type FolderTree = { folders: FolderNode[]; requests: RequestItem[] };

export function buildFolderTree(paths: string[], requests: RequestItem[]): FolderTree {
  const root: FolderTree = { folders: [], requests: [] };
  const nodes = new Map<string, FolderNode>();
  const ensure = (path: string): FolderTree => {
    if (!path) return root;
    const existing = nodes.get(path);
    if (existing) return existing;
    const separator = path.lastIndexOf(" / ");
    const parent = ensure(separator < 0 ? "" : path.slice(0, separator));
    const node: FolderNode = { path, name: separator < 0 ? path : path.slice(separator + 3), folders: [], requests: [] };
    nodes.set(path, node);
    parent.folders.push(node);
    return node;
  };
  for (const path of paths) if (path) ensure(path);
  for (const request of requests) ensure(request.folder).requests.push(request);
  return root;
}

export function folderPaths(tree: FolderTree): string[] {
  return tree.folders.flatMap(folder => [folder.path, ...folderPaths(folder)]);
}
