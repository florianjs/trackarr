type Base = { id: string; name: string };
type Tree<T> = T & { subcategories: Tree<T>[] };

export function categoryTree<T extends Base & { parentId: string | null }>(rows: T[]) {
  const nodes = new Map<string, Tree<T>>();
  for (const row of rows) nodes.set(row.id, { ...row, subcategories: [] });
  const roots: Tree<T>[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId && nodes.get(node.parentId);
    if (parent) parent.subcategories.push(node);
    else roots.push(node);
  }
  return roots;
}

export function flattenCategories<T extends Base & { subcategories?: T[] }>(roots: T[], expanded?: Set<string>) {
  const result: (T & { depth: number; path: string; ancestors: string[] })[] = [];
  const stack = roots.map(node => ({ node, prefix: '', ancestors: [] as string[] })).reverse();
  while (stack.length) {
    const { node, prefix, ancestors } = stack.pop()!;
    const path = prefix + node.name;
    result.push({ ...node, depth: ancestors.length, path, ancestors });
    if (expanded && !expanded.has(node.id)) continue;
    const children = node.subcategories ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i]!, prefix: path + ' › ', ancestors: [...ancestors, node.id] });
    }
  }
  return result;
}
