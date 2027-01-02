// The sidebar's repository actions: 2code's project list and per-project 2code.json, Open in…, worktrees and branches.
// Open in…'s app table and the script runner follow 2code (github.com/AkaraChen/2code, mods/2code), which names no licence.

import { exec, run, shared, setShared, readTextFile, writeTextFile, home, hc, spaces, panes, notify, openOverlay, pickFolder, window as win } from "herdr";
import * as hub from "./hub.js";
import { openMenu } from "./ui.js";
import { openCode } from "./code.js";
import { openInEditor } from "./editor.js";
import { folderName } from "./spacetree.js";

export const PROJECTS = "2code.projects";
/** Bumped after an action that changes checkouts, so the sidebar reads git again. */
export const CHANGED = "cockpit.repos.changed";
const TRUSTED = "cockpit.repos.trusted";

/** Editors and terminals "Open in…" offers when installed: macOS finds the app bundle, elsewhere its command on PATH. */
export const APPS = [
  { id: "vscode", name: "VS Code", mac: "Visual Studio Code", cmd: "code" },
  { id: "rscode", name: "RSCode", mac: "RSCode", cmd: "rscode" },
  { id: "cursor", name: "Cursor", mac: "Cursor", cmd: "cursor" },
  { id: "windsurf", name: "Windsurf", mac: "Windsurf", cmd: "windsurf" },
  { id: "zed", name: "Zed", mac: "Zed", cmd: "zed" },
  { id: "sublime", name: "Sublime Text", mac: "Sublime Text", cmd: "subl" },
  { id: "goland", name: "GoLand", mac: "GoLand", cmd: "goland" },
  { id: "idea", name: "IntelliJ IDEA", mac: "IntelliJ IDEA", cmd: "idea" },
  { id: "webstorm", name: "WebStorm", mac: "WebStorm", cmd: "webstorm" },
  { id: "pycharm", name: "PyCharm", mac: "PyCharm", cmd: "pycharm" },
  { id: "rustrover", name: "RustRover", mac: "RustRover", cmd: "rustrover" },
  { id: "ghostty", name: "Ghostty", mac: "Ghostty", cmd: "ghostty", args: (p) => [`--working-directory=${p}`] },
  { id: "iterm", name: "iTerm", mac: "iTerm" },
  { id: "warp", name: "Warp", mac: "Warp" },
  { id: "kitty", name: "Kitty", mac: "kitty", cmd: "kitty", args: (p) => ["--directory", p], macArgs: true },
  { id: "github-desktop", name: "GitHub Desktop", mac: "GitHub Desktop", cmd: "github-desktop" },
];

// ---------------------------------------------------------------------------------------------------------------------
// The project list

const trim = (path) => String(path).replace(/\/+$/, "") || "/";
let aliases = new Map();

/** Real paths of saved folders that the list names through a symlink, mapped to the path the list holds; another
 * machine's start with its name and a colon. */
export function useAliases(map) {
  aliases = map;
}

const listed = (path) => aliases.get(trim(path)) ?? trim(path);
const same = (a, path) => trim(a.path) === listed(path) && !a.machine;
const saved = () => (Array.isArray(shared(PROJECTS)) ? shared(PROJECTS).filter((p) => p && typeof p.path === "string") : []);

/** The list with `path` added last, unless it is there already. */
export function withProject(list, path) {
  return list.some((p) => same(p, path)) ? list : [...list, { path: listed(path), machine: null }];
}

/** The list without `path` on `machine` (null: this computer). */
export function withoutProject(list, path, machine = null) {
  const there = aliases.get(`${machine}:${trim(path)}`) ?? trim(path);
  return list.filter((p) => (machine ? p.machine !== machine || trim(p.path) !== there : !same(p, path)));
}

/** The list with the top-level `paths` first in that order (added when missing), then every other entry as it was. */
export function reorderedTop(list, paths) {
  const first = paths.map((path) => list.find((p) => same(p, path)) ?? { path: listed(path), machine: null });
  return [...first, ...list.filter((p) => !first.includes(p))];
}

/** The list with the group at `group` ordering its repositories as `paths`. */
export function orderedChildren(list, group, paths) {
  return withProject(list, group).map((p) => (same(p, group) ? { ...p, order: paths.map(trim) } : p));
}

/** Writes a drag's new order: the top level's, or a group's repositories'. */
export function saveOrder(group, paths) {
  setShared(PROJECTS, group ? orderedChildren(saved(), group, paths) : reorderedTop(saved(), paths));
}

/** Asks for a folder and adds it to the list: a repository, or a folder of them. */
export async function addProject() {
  const folder = await pickFolder({ prompt: "Add" });
  if (folder) setShared(PROJECTS, withProject(saved(), folder));
}

// ---------------------------------------------------------------------------------------------------------------------
// 2code.json

const lines = (v) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean) : []);

/** A 2code.json as read: its scripts as lines, and its named templates with a folder and their commands. */
export function projectConfig(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const templates = Array.isArray(c.terminal_templates) ? c.terminal_templates : [];
  return {
    setup: lines(c.setup_script),
    teardown: lines(c.teardown_script),
    init: lines(c.init_script),
    templates: templates
      .filter((x) => x && typeof x.name === "string" && x.name.trim())
      .map((x, i) => ({ id: String(x.id || `${i}:${x.name.trim()}`), name: x.name.trim(), cwd: typeof x.cwd === "string" ? x.cwd.trim() : "", commands: lines(x.commands) })),
  };
}

async function readConfig(path) {
  const text = await readTextFile(path).catch(() => null);
  if (text === null) return { ...projectConfig(null), path, missing: true };
  try {
    return { ...projectConfig(JSON.parse(text)), path };
  } catch (e) {
    return { ...projectConfig(null), path, error: String(e?.message ?? e) };
  }
}

/** A project's 2code.json, at its main checkout's root; its worktrees use it too. */
export const readProjectConfig = (main) => readConfig(`${trim(main)}/2code.json`);

/** The templates every project offers, from ~/2code/2code.json. */
export const readGlobalConfig = () => readConfig(`${home()}/2code/2code.json`);

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** What runs a script: each line its own `sh -c`, in order, stopping at the first that fails. */
export function scriptArgv(script, sh = "sh") {
  return [sh, "-c", script.map((l) => `sh -c ${quote(l)}`).join(" && ")];
}

/** The folder a template opens in: a project template's `cwd` is relative to the checkout, a global one's is ignored. */
export function templateFolder(template, scope, top) {
  if (scope !== "project" || !template.cwd) return top;
  return template.cwd.startsWith("/") ? template.cwd : `${trim(top)}/${template.cwd}`.replace(/\/+$/, "");
}

/** Whether these lines of a repository's 2code.json were run with the person's yes before; none needs no yes. */
export function trusted(main, script) {
  return !script.length || (shared(TRUSTED)?.[trim(main)] ?? []).includes(JSON.stringify(script));
}

function trust(main, script) {
  const all = { ...(shared(TRUSTED) ?? {}) };
  all[trim(main)] = [...new Set([...(all[trim(main)] ?? []), JSON.stringify(script)])].slice(-20);
  setShared(TRUSTED, all);
}

/** Whether a scripted action may go on: lines it was given a yes for become trusted, others are asked about first. */
function cleared(main, script, what, verb, args) {
  if (args.skip || trusted(main, script)) return true;
  if (JSON.stringify(args.trust) === JSON.stringify(script)) {
    trust(main, script);
    return true;
  }
  openMenu([
    { label: `${what} from ${folderName(main)}/2code.json:`, icon: "triangle-alert", info: true },
    ...script.map((l) => ({ label: `$ ${l}`, icon: "terminal", info: true })),
    "separator",
    item("Run it", "check", verb, { ...args, trust: script }),
    item("Skip it this time", "x", verb, { ...args, skip: true }),
  ], { width: 380 });
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// Menus

const enc = (o) => encodeURIComponent(JSON.stringify(o));
const item = (label, icon, verb, args, extra = {}) => ({ label, icon, command: `repo:${verb}:${enc(args)}`, ...extra });
const isSaved = (path, machine = null) => withoutProject(saved(), path, machine).length < saved().length;
const revealLabel = () => ({ macos: "Reveal in Finder", windows: "Show in Explorer" })[win()?.platform] ?? "Open its folder";

/** The items of another machine's rows: what works there through Herdr, its git or an editor over SSH. */
const remoteItems = (path, machine, space = null) => [
  item("New terminal", "terminal", "remote-terminal", { path, machine, space }),
  "separator",
  item("Open in editor", "external", "editor", { path, machine }),
  item("Copy path", "copy", "copy", { text: path }),
];

/** A group's or repository's menu on another machine. */
function remoteMenu({ path, machine }) {
  openMenu([
    ...remoteItems(path, machine),
    "separator",
    isSaved(path, machine)
      ? item("Remove from the list", "x", "remove", { path, machine }, { destructive: true })
      : item("Keep in the list", "folder-git", "keep", { path, machine }),
  ], { width: 240 });
}

/** A group's menu: a terminal in the folder, add a project, open the folder elsewhere, take the group off the list. */
export function groupMenu(row) {
  if (row.machine) return remoteMenu(row);
  openMenu([
    item("New terminal", "terminal", "folder-terminal", { path: row.path }),
    item("Add a project…", "folder-git", "add", {}),
    "separator",
    item("Open in…", "external", "apps", { path: row.path }),
    item(revealLabel(), "folder", "reveal", { path: row.path }),
    item("Copy path", "copy", "copy", { text: row.path }),
    isSaved(row.path) && "separator",
    isSaved(row.path) && item("Remove from the list", "x", "remove", { path: row.path }, { destructive: true }),
  ], { width: 240 });
}

/** A repository's menu: a new worktree or terminal, its templates, open it elsewhere, take it off the list. */
export function repoMenu(row) {
  if (row.machine) return remoteMenu(row);
  openMenu([
    item("New worktree…", "git-branch", "worktree-new", { main: row.path }),
    item("New terminal", "terminal", "terminal", { top: row.path, main: row.path }),
    item("Terminal templates…", "list", "templates", { top: row.path, main: row.path }),
    "separator",
    item("Open in…", "external", "apps", { path: row.path }),
    item(revealLabel(), "folder", "reveal", { path: row.path }),
    item("Copy path", "copy", "copy", { text: row.path }),
    "separator",
    item("Add a project…", "folder-git", "add", {}),
    isSaved(row.path) && item("Remove from the list", "x", "remove", { path: row.path }, { destructive: true }),
  ], { width: 240 });
}

/** A checkout's menu, with a space on it or none: a space or terminal there, its branch, open it elsewhere, remove it. */
export function checkoutMenu({ path, main, linked, branch, space = null, machine = null }) {
  if (machine) {
    return openMenu([
      !space && item("Open a space here", "plus", "space", { path, machine }),
      ...remoteItems(path, machine, space),
      "separator",
      item("Switch branch…", "git-branch", "branches", { top: path, machine }),
    ], { width: 240 });
  }
  openMenu([
    !space && item("Open a space here", "plus", "space", { path }),
    item("New terminal", "terminal", "terminal", { top: path, main, space }),
    item("Terminal templates…", "list", "templates", { top: path, main, space }),
    item("Switch branch…", "git-branch", "branches", { top: path }),
    "separator",
    item("Open in…", "external", "apps", { path }),
    item(revealLabel(), "folder", "reveal", { path }),
    item("Copy path", "copy", "copy", { text: path }),
    linked && "separator",
    linked && item("Remove worktree…", "trash", "worktree-delete", { top: path, main, branch }, { destructive: true }),
  ], { width: 240 });
}

/** The items a file's menu adds: its path from the checkout, its folder, its default app or another one. */
export function fileItems(path, root = null) {
  const relative = root && path.startsWith(`${trim(root)}/`) ? path.slice(trim(root).length + 1) : null;
  return [
    relative && item("Copy relative path", "copy", "copy", { text: relative }),
    item(revealLabel(), "folder", "reveal", { path }),
    item("Open in its default app", "external", "default", { path }),
    item("Open in another app…", "external", "apps", { path }),
  ].filter(Boolean);
}

/** The "Open in…" menu of the installed apps, for a folder or file on this machine. */
export const openInMenu = (path) => ACTIONS.apps({ path });

// ---------------------------------------------------------------------------------------------------------------------
// Actions

let installed = null;

/** The editors and terminals of APPS found on this machine, looked for once a session. */
export async function installedApps() {
  if (installed) return installed;
  const mac = win()?.platform === "macos";
  const script = mac
    ? 'for a in "$@"; do if [ -d "/Applications/$a.app" ] || [ -d "$HOME/Applications/$a.app" ]; then echo "$a"; fi; done'
    : 'for a in "$@"; do command -v "$a" >/dev/null 2>&1 && echo "$a"; done';
  const names = APPS.map((a) => (mac ? a.mac : a.cmd)).filter(Boolean);
  const r = await exec(await hub.tool("sh"), ["-c", hub.shellScript(script), "cockpit", ...names]).catch(() => null);
  if (r?.code !== 0) return [];
  const found = new Set(r.stdout.split("\n").filter(Boolean));
  installed = APPS.filter((a) => found.has(mac ? a.mac : a.cmd));
  return installed;
}

/** Opens a folder or file in one of APPS. */
export function openIn(app, path) {
  if (win()?.platform === "macos") return exec("open", ["-a", app.mac, ...(app.macArgs && app.args ? ["--args", ...app.args(path)] : [path])]);
  return app.cmd ? hub.execCommand(app.cmd, app.args ? app.args(path) : [path]) : null;
}

function reveal(path) {
  const p = win()?.platform;
  if (p === "windows") return exec("explorer.exe", ["/select,", path.replace(/\//g, "\\")]);
  return p === "macos" ? exec("open", ["-R", path]) : exec("xdg-open", [path.replace(/\/[^/]*$/, "") || "/"]);
}

const openDefault = (path) => exec(win()?.platform === "macos" ? "open" : win()?.platform === "windows" ? "explorer.exe" : "xdg-open", [path]);

/** The folder a space works in: its first terminal's, else its own. */
const placeOf = (s) => {
  const tabs = new Set((s.tabs ?? []).map((t) => t.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || "";
};
const within = (path, top) => path === top || path.startsWith(`${top}/`);
const changed = () => setShared(CHANGED, Date.now());

/** Opens a terminal tab in `space`, or a new space on `folder`, and types `commands` into its shell. */
async function openTerminal(cx, { space, folder, name, commands }) {
  const tabsOf = (id) => new Set((spaces().find((s) => s.id === id)?.tabs ?? []).map((t) => t.id));
  const before = space ? tabsOf(space) : new Set(spaces().map((s) => s.id));
  if (space) run("tab.new", { space, folder, ...(name ? { name } : {}) });
  else run("space.new", { folder, machine: "", ...(name ? { name } : {}) });
  if (!commands.length) return;
  for (let i = 0; i < 60; i++) {
    const tab = space ? spaces().find((s) => s.id === space)?.tabs?.find((t) => !before.has(t.id)) : spaces().find((s) => !before.has(s.id))?.tabs?.[0];
    const terminal = tab && panes().find((p) => p.tab === tab.id && p.terminal)?.terminal;
    if (terminal) {
      for (const line of commands) await hc(["send", terminal, line]);
      return;
    }
    await cx.sleep(100);
  }
}

async function git(cwd, args, on = null) {
  const r = await exec("git", args, { cwd, on, timeout: 60_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `git exited ${r.code}`).trim());
  return r.stdout;
}

/** What removing a worktree would lose besides changed files: commits on no branch or remote, or on no remote. */
export async function worktreeState(top) {
  const count = async (args) => Number((await git(top, ["rev-list", "--count", "HEAD", "--not", ...args]).catch(() => "0")).trim()) || 0;
  const detached = (await git(top, ["symbolic-ref", "-q", "HEAD"]).catch(() => null)) === null;
  const remotes = (await git(top, ["remote"]).catch(() => "")).trim() !== "";
  return { lost: detached ? await count(["--branches", "--remotes"]) : 0, unpushed: !detached && remotes ? await count(["--remotes"]) : 0 };
}

/** Runs a teardown in the worktree, line by line, stopping at the first that fails. */
export async function runTeardown(top, script) {
  for (const line of script) {
    const r = await exec(await hub.tool("sh"), ["-c", hub.shellScript(line)], { cwd: top, timeout: 600_000 });
    if (r.code !== 0) throw new Error(`${line}: ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
  }
}

/** Herdr's New worktree dialog on a repository, its first tab running the project's setup once the person trusts it. */
export async function newWorktree(main, args = {}) {
  const config = await readProjectConfig(main);
  if (config.error) notify({ title: "2code.json", body: config.error, level: "warning" });
  if (!cleared(main, config.setup, "The setup", "worktree-new", { main, ...args })) return;
  const setup = config.setup.length && !args.skip ? { tab: "Setup", argv: scriptArgv(config.setup, await hub.tool("sh")) } : {};
  openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { folder: main, action: "new", ...setup } });
}

/** A new space with a shell in a folder, which runs no 2code.json. Without a machine Herdr takes the focused space's. */
export function folderTerminal(path, machine = null) {
  run("space.new", { folder: path, machine: machine ?? "" });
}

/** `repo:<verb>:<args>` from a menu item: acts only with the key its menu minted, else does nothing. */
export function repoCommand(arg, cx, ctx) {
  if (!ctx.person) return;
  const at = arg.indexOf(":");
  const verb = at < 0 ? arg : arg.slice(0, at);
  let a = {};
  try {
    a = at < 0 ? {} : JSON.parse(decodeURIComponent(arg.slice(at + 1)));
  } catch {
    return;
  }
  const act = ACTIONS[verb];
  if (act) cx.spawn(async (cx) => Promise.resolve(act(a, cx)).catch((e) => notify({ title: FAILED[verb] ?? "That did not work", body: String(e?.message ?? e).trim().slice(0, 300), level: "error" })));
}

const FAILED = {
  apps: "Could not list the apps",
  open: "Could not open it",
  editor: "Could not open the editor",
  terminal: "Could not open a terminal",
  templates: "Could not read the templates",
  template: "Could not open the template",
  config: "Could not open 2code.json",
  "worktree-new": "Could not start a worktree",
  "worktree-delete": "Could not check the worktree",
  "worktree-remove": "The teardown failed: the worktree stays",
  branches: "Could not list the branches",
  switch: "Could not switch branch",
};

const ACTIONS = {
  add: () => addProject(),
  remove: ({ path, machine }) => setShared(PROJECTS, withoutProject(saved(), path, machine)),
  keep: ({ path, machine }) => setShared(PROJECTS, [...withoutProject(saved(), path, machine), { path: trim(path), machine }]),
  space: ({ path, machine }) => folderTerminal(path, machine),
  "remote-terminal": ({ path, machine, space }) => (space ? run("tab.new", { space, folder: path }) : folderTerminal(path, machine)),
  editor: async ({ path, machine }) => {
    const failed = await openInEditor(path, machine);
    if (failed) throw new Error(failed);
  },
  "folder-terminal": ({ path }) => folderTerminal(path),
  copy: ({ text }, cx) => cx.write_to_clipboard(text),
  reveal: ({ path }) => reveal(path),
  default: ({ path }) => openDefault(path),
  apps: async ({ path }) => {
    const apps = await installedApps();
    if (!apps.length) return notify({ title: "No editor or terminal app found", level: "info", timeout: 3000 });
    openMenu(apps.map((app) => item(app.name, "external", "open", { app: app.id, path })), { width: 220 });
  },
  open: async ({ app, path }) => {
    const found = APPS.find((x) => x.id === app);
    if (found) await openIn(found, path);
  },
  terminal: async (a, cx) => {
    const config = await readProjectConfig(a.main);
    if (!cleared(a.main, config.init, "The init script", "terminal", a)) return;
    await openTerminal(cx, { space: a.space, folder: a.top, commands: a.skip ? [] : config.init });
  },
  templates: async ({ top, main, space }) => {
    const [project, global] = await Promise.all([readProjectConfig(main), readGlobalConfig()]);
    const preview = (t) => (t.commands.length ? ` — ${t.commands[0]}${t.commands.length > 1 ? ` +${t.commands.length - 1}` : ""}` : "");
    const pick = (scope) => (t) => item(`${t.name}${preview(t)}`, "terminal", "template", { top, main, space, scope, id: t.id });
    const items = [...project.templates.map(pick("project")), project.templates.length && global.templates.length && "separator", ...global.templates.map(pick("global"))];
    if (project.error) items.push({ label: `2code.json: ${project.error}`, icon: "triangle-alert", info: true });
    if (!project.templates.length && !global.templates.length) items.push({ label: "No templates in 2code.json", icon: "info", info: true });
    items.push("separator", item(project.missing ? "Create 2code.json" : "Edit 2code.json", "pencil", "config", { main }));
    openMenu(items, { width: 320 });
  },
  template: async (a, cx) => {
    const project = await readProjectConfig(a.main);
    const config = a.scope === "project" ? project : await readGlobalConfig();
    const t = config.templates.find((x) => x.id === a.id);
    if (!t) return;
    const script = [...project.init, ...t.commands];
    if (!cleared(a.main, script, `The template ${t.name}`, "template", a) || a.skip) return;
    await openTerminal(cx, { space: a.space, name: t.name, folder: templateFolder(t, a.scope, a.top), commands: script });
  },
  config: async ({ main }) => {
    const path = `${trim(main)}/2code.json`;
    if ((await readTextFile(path).catch(() => null)) === null) {
      await writeTextFile(path, `${JSON.stringify({ setup_script: [], teardown_script: [], init_script: [], terminal_templates: [] }, null, 2)}\n`, null);
    }
    openCode(path);
  },
  "worktree-new": (a) => newWorktree(a.main, a),
  "worktree-delete": async ({ top, main, branch }) => {
    const [config, state] = await Promise.all([readProjectConfig(main), worktreeState(top)]);
    const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const warn = (label) => ({ label, icon: "triangle-alert", info: true });
    const teardown = config.teardown;
    openMenu([
      state.lost > 0 && warn(`${plural(state.lost, "commit")} on no branch or remote will be lost`),
      state.unpushed > 0 && warn(`${plural(state.unpushed, "commit")} on ${branch} on no remote (the branch keeps them)`),
      teardown.length > 0 && { label: "The teardown from 2code.json runs first:", icon: "info", info: true },
      ...teardown.map((l) => ({ label: `$ ${l}`, icon: "terminal", info: true })),
      (state.lost > 0 || state.unpushed > 0 || teardown.length > 0) && "separator",
      teardown.length > 0 && item("Run the teardown, then remove…", "trash", "worktree-remove", { top, script: teardown }, { destructive: true }),
      item(teardown.length ? "Remove without the teardown…" : "Remove…", "trash", "worktree-remove", { top, script: [] }, { destructive: true }),
    ], { width: 380 });
  },
  "worktree-remove": async ({ top, script }, cx) => {
    await runTeardown(top, script);
    const space = spaces().find((s) => !s.machine && within(placeOf(s), top));
    openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: space ? { space: space.id, action: "remove" } : { folder: top, action: "remove" } });
    // Herdr's dialog removes it when the person confirms: the sidebar reads git again once it is gone.
    for (let i = 0; i < 120; i++) {
      await cx.sleep(1000);
      if ((await readTextFile(`${top}/.git`).catch(() => null)) === null) return changed();
    }
  },
  branches: async ({ top, machine }) => {
    const out = await git(top, ["for-each-ref", "--sort=-committerdate", "--count=20", "--format=%(HEAD)%(refname:short)", "refs/heads"], machine);
    const rows = out.split("\n").filter(Boolean).map((l) => ({ current: l.startsWith("*"), name: l.slice(1) }));
    openMenu(rows.map((b) => (b.current ? { label: b.name, icon: "git-branch", check: true, info: true } : item(b.name, "git-branch", "switch", { top, branch: b.name, machine }))), { width: 300 });
  },
  switch: async ({ top, branch, machine }) => {
    await git(top, ["switch", branch], machine);
    changed();
    notify({ title: `Switched to ${branch}`, level: "success", timeout: 3000 });
  },
};
