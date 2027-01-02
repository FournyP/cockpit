// How the sidebar nests the spaces: a folder that holds several repositories groups them, and a repository lists its
// checkouts (main and worktrees) with their spaces, a checkout with none drawn dim, as 2code's project list draws them.

/** A repository's main folder from its git common dir: the folder around `.git`, or the bare repository itself. */
export function mainOf(common) {
  return common.endsWith("/.git") ? common.slice(0, -5) : common;
}

/** The name a folder shows; a bare repository's `app.git`, `bare` or `.bare` folder takes a name that says more. */
export function folderName(path) {
  const parts = path.split("/").filter(Boolean);
  const last = parts.pop() ?? path;
  const stem = last.replace(/\.git$/, "");
  if (stem && stem !== "bare" && stem !== ".bare") return stem;
  return parts.pop() ?? last;
}

/** The folder a path sits in. */
export function parentOf(path) {
  const at = path.replace(/\/+$/, "").lastIndexOf("/");
  return at > 0 ? path.slice(0, at) : "/";
}

/** A stable small number for a key, so a repository header keeps its color between renders. */
export function hashOf(key) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/** A repository's checkouts from `git worktree list --porcelain`, the main one first; bare and prunable ones are left out. */
export function parseWorktrees(text) {
  const out = [];
  // git lists the main checkout first: in a bare repository that block is the bare one, and no checkout is main.
  for (const [at, block] of text.split(/\n\n+/).entries()) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: at === 0 });
  }
  return out;
}

/**
 * The spaces as rows to draw: groups from 2code's list (`saved`, each entry once looked at carrying `kind` and
 * `children`), then each repository's checkouts from `checkouts` with the spaces on them. One machine's at a time:
 * `machine` is null for this computer, and its name starts the keys of another's rows, whose paths may be the same.
 */
export function spaceTree(everySpace, checkouts = new Map(), saved = [], collapsed = new Set(), machine = null) {
  const info = everySpace.filter((r) => (r.s.machine ?? null) === machine);
  const keyed = (key) => (machine ? `${machine}:${key}` : key);
  const repos = new Map();
  const repoOf = (key) => {
    if (!repos.has(key)) repos.set(key, { key, main: mainOf(key), spaces: [], at: Infinity });
    return repos.get(key);
  };
  for (const r of info) {
    if (!r.repo) continue;
    const repo = repoOf(r.repo.common);
    repo.spaces.push(r);
    repo.at = Math.min(repo.at, r.i);
  }
  const local = saved
    .filter((p) => p && typeof p.path === "string" && (p.machine ?? null) === machine)
    .map((p) => ({ ...p, path: p.path.replace(/\/+$/, ""), order: p.order ?? [] }));
  for (const p of local) {
    if (p.kind === "repo") repoOf(`${p.path}/.git`);
    if (p.kind === "group") for (const c of p.children ?? []) repoOf(`${c}/.git`);
  }
  for (const repo of repos.values()) {
    const list = [...(checkouts.get(repo.key) ?? [])];
    // A checkout git has not listed yet still shows, from its spaces, and the main one always does.
    for (const r of repo.spaces) {
      const top = r.repo.top ?? r.place;
      if (!list.some((c) => c.path === top)) list.push({ path: top, branch: r.s.branch ?? null, main: !r.repo.linked });
    }
    if (!list.some((c) => c.main) && repo.key.endsWith("/.git")) list.unshift({ path: repo.main, branch: null, main: true });
    repo.checkouts = [...list.filter((c) => c.main), ...list.filter((c) => !c.main)];
  }

  const mains = new Set([...repos.values()].map((x) => x.main));
  const inside = (path) => [...repos.values()].filter((x) => parentOf(x.main) === path);
  const groups = new Map();
  const candidates = local.length ? local : [...new Set([...repos.values()].map((x) => parentOf(x.main)))].map((path) => ({ path, order: [] }));
  for (const c of candidates) {
    const members = inside(c.path);
    if (c.kind === "repo" || mains.has(c.path) || groups.has(c.path) || members.length < (local.length ? 1 : 2)) continue;
    groups.set(c.path, { ...c, members });
  }
  const groupOf = new Map();
  for (const g of groups.values()) for (const m of g.members) groupOf.set(m.key, g.path);

  const units = [];
  const seen = new Set();
  const add = (unit, key) => {
    if (seen.has(key)) return;
    seen.add(key);
    units.push(unit);
  };
  for (const p of local) {
    if (groups.has(p.path)) add({ group: groups.get(p.path) }, `g:${p.path}`);
    else if (p.kind === "repo" && !groupOf.has(`${p.path}/.git`)) add({ repo: repos.get(`${p.path}/.git`) }, `${p.path}/.git`);
  }
  for (const r of info) {
    const repo = r.repo ? repos.get(r.repo.common) : null;
    const group = repo ? groupOf.get(repo.key) : [...groups.keys()].find((path) => r.place === path);
    if (group !== undefined) add({ group: groups.get(group) }, `g:${group}`);
    else if (repo) add({ repo }, repo.key);
    else units.push({ row: r });
  }

  const out = [];
  const space = (r, depth, tree, extra = {}) =>
    out.push({ kind: "space", key: r.s.id, depth, tree, linked: Boolean(r.repo?.linked), machine, s: r.s, i: r.i, ...extra });
  const emitRepo = (repo, depth, parent = null) => {
    const open = !collapsed.has(keyed(repo.key));
    out.push({ kind: "repo", key: keyed(repo.key), depth, parent, machine, name: folderName(repo.main), path: repo.main, open, count: repo.checkouts.length });
    if (!open) return;
    for (const c of repo.checkouts) {
      const label = c.branch ?? folderName(c.path);
      const here = repo.spaces.filter((r) => (r.repo.top ?? r.place) === c.path).sort((a, b) => a.i - b.i);
      const at = { top: c.path, repoMain: repo.main, branch: c.branch, main: c.main };
      if (!here.length) out.push({ kind: "checkout", key: keyed(`c:${c.path}`), depth: depth + 1, machine, name: label, path: c.path, ...at });
      for (const r of here) space(r, depth + 1, true, { label, shared: here.length > 1, ...at });
    }
  };
  for (const u of units) {
    if (u.row) space(u.row, 0, false);
    else if (u.repo) emitRepo(u.repo, 0);
    else {
      const g = u.group;
      const key = keyed(`g:${g.path}`);
      const open = !collapsed.has(key);
      out.push({ kind: "group", key, depth: 0, parent: null, machine, name: g.name || folderName(g.path), path: g.path, open, count: g.members.length });
      if (!open) continue;
      for (const r of info.filter((x) => !x.repo && x.place === g.path)) space(r, 1, false, { onFolder: true });
      const rank = (m) => {
        const at = g.order.indexOf(m.main);
        return at >= 0 ? at : g.order.length + (Number.isFinite(m.at) ? m.at : 1e6);
      };
      const members = [...g.members].sort((a, b) => rank(a) - rank(b) || folderName(a.main).localeCompare(folderName(b.main)));
      for (const m of members) emitRepo(m, 1, g.path);
    }
  }
  return out;
}

/** `list` with the item at `from` moved to `to`. */
export function moved(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
