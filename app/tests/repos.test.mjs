// The sidebar's repository actions (repos.js): 2code's project list, 2code.json, and the `repo:` commands, on stand-ins.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";
import { test } from "node:test";

async function load(stubs = {}) {
  const name = "repos.js";
  stubs["./hub.js"] = { tool: async () => "sh", shellScript: (s) => s, ...stubs["./hub.js"] };
  stubs["./mod.js"] = { MOD: "cockpit" };
  const context = createContext({ console });
  const source = await readFile(new URL(`../mods/cockpit/${name}`, import.meta.url), "utf8");
  const mod = new SourceTextModule(source, { context, identifier: name });
  const stub = (spec) => {
    const values = stubs[spec] ?? {};
    const names = [...new Set([...Object.keys(values), ...[...source.matchAll(new RegExp(`import \\{([^}]*)\\} from "${spec.replace(/[./]/g, "\\$&")}"`, "g"))].flatMap((m) => m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean))])];
    const star = new RegExp(`import \\* as \\w+ from "${spec.replace(/[./]/g, "\\$&")}"`).test(source);
    return new SyntheticModule(star ? [...names, "default"] : names, function () {
      for (const n of names) this.setExport(n, values[n] ?? (() => null));
      if (star) this.setExport("default", values);
    }, { context, identifier: spec });
  };
  await mod.link(async (spec) => {
    const m = stub(spec);
    await m.link(() => {});
    return m;
  });
  await mod.evaluate();
  return mod.namespace;
}

/** A cx whose spawned work the test can wait for. */
function context() {
  const pending = [];
  const cx = { spawn: (fn) => pending.push(fn(cx)), sleep: async () => {}, write_to_clipboard: () => {} };
  return { cx, settled: async () => { while (pending.length) await pending.shift(); } };
}

const ROOT = "/home/maya/acme";
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the project list adds once, removes, moves before another and orders a group's repositories", async () => {
  const r = await load();
  const list = [{ path: ROOT, machine: null }, { path: `${ROOT}/api`, machine: null }];
  assert.equal(r.withProject(list, `${ROOT}/`), list, "a folder already listed, with a trailing slash, is not added again");
  assert.deepEqual(plain(r.withProject(list, "/home/maya/dotfiles")).map((p) => p.path), [ROOT, `${ROOT}/api`, "/home/maya/dotfiles"]);
  assert.deepEqual(plain(r.withoutProject(list, ROOT)).map((p) => p.path), [`${ROOT}/api`]);
  assert.deepEqual(plain(r.reorderedTop(list, [`${ROOT}/api`, ROOT])).map((p) => p.path), [`${ROOT}/api`, ROOT]);
  assert.deepEqual(plain(r.reorderedTop(list, ["/home/maya/dotfiles", ROOT])).map((p) => p.path), ["/home/maya/dotfiles", ROOT, `${ROOT}/api`]);
  assert.deepEqual(plain(r.orderedChildren(list, ROOT, [`${ROOT}/web`, `${ROOT}/api`]))[0], { path: ROOT, machine: null, order: [`${ROOT}/web`, `${ROOT}/api`] });
});

test("the same folder saved here and on another machine is taken off the list on one machine only", async () => {
  const r = await load();
  const list = [{ path: ROOT, machine: null }, { path: ROOT, machine: "vps" }, { path: "/code", machine: "vps" }];
  assert.deepEqual(plain(r.withoutProject(list, ROOT)).map((p) => p.machine), ["vps", "vps"]);
  assert.deepEqual(plain(r.withoutProject(list, ROOT, "vps")), [list[0], list[2]]);
  r.useAliases(new Map([["vps:/mnt/code", "/code"]]));
  assert.deepEqual(plain(r.withoutProject(list, "/mnt/code", "vps")), list.slice(0, 2), "a saved symlink is found by its real path");
});

test("another machine's menus open terminals, the editor and git on that machine, and pin its folders with it", async () => {
  const runs = [], menus = [], edited = [], gits = [];
  let list = [{ path: ROOT, machine: null }];
  const r = await load({
    herdr: {
      run: (name, args) => runs.push([name, args]),
      shared: () => list,
      setShared: (_key, value) => (list = value),
      exec: async (_bin, args, options) => (gits.push([args[0], options.on]), { code: 0, stdout: "", stderr: "" }),
    },
    "./ui.js": { openMenu: (items) => menus.push(items.filter((i) => i && i !== "separator")) },
    "./editor.js": { openInEditor: async (...args) => (edited.push(args), null) },
  });
  const { cx, settled } = context();
  const pick = async (label) => {
    r.repoCommand(menus.at(-1).find((i) => i.label === label).command.slice("repo:".length), cx, { person: true });
    await settled();
  };
  const labels = () => plain(menus.at(-1)).map((i) => i.label);
  const at = { folder: ROOT, machine: "vps" };

  r.repoMenu({ path: ROOT, machine: "vps" });
  assert.deepEqual(labels(), ["New terminal", "Open in editor", "Copy path", "Keep in the list"], "saved here is not saved there");
  await pick("New terminal");
  await pick("Open in editor");
  await pick("Keep in the list");
  assert.deepEqual(plain(runs), [["space.new", at]]);
  assert.deepEqual(edited, [[ROOT, "vps"]]);
  assert.deepEqual(plain(list), [{ path: ROOT, machine: null }, { path: ROOT, machine: "vps" }]);
  r.groupMenu({ path: ROOT, machine: "vps" });
  assert.equal(labels().at(-1), "Remove from the list");

  r.checkoutMenu({ path: ROOT, main: ROOT, machine: "vps" });
  assert.deepEqual(labels(), ["Open a space here", "New terminal", "Open in editor", "Copy path", "Switch branch…"], "a checkout is no project to keep");
  await pick("Switch branch…");
  assert.deepEqual(gits, [["for-each-ref", "vps"]]);
  r.checkoutMenu({ path: ROOT, main: ROOT, machine: "vps", space: "s1" });
  await pick("New terminal");
  assert.deepEqual(plain(runs.at(-1)), ["tab.new", { space: "s1", folder: ROOT }], "a tab in the space already there");
});

test("a repository's New terminal opens on this computer, whatever machine's space is in front", async () => {
  const runs = [], menus = [];
  const r = await load({
    herdr: { run: (name, args) => runs.push([name, args]), shared: () => [], spaces: () => [{ id: "s1", machine: "vps", active: true }], readTextFile: async () => null },
    "./ui.js": { openMenu: (items) => menus.push(items.filter(Boolean)) },
  });
  r.repoMenu({ path: ROOT });
  const { cx, settled } = context();
  r.repoCommand(menus[0].find((i) => i.label === "New terminal").command.slice("repo:".length), cx, { person: true });
  await settled();
  assert.deepEqual(plain(runs), [["space.new", { folder: ROOT, machine: "" }]]);
});

test("a 2code.json reads its scripts as lines and its named templates, and a script stops at its first failing line", async () => {
  const r = await load();
  const c = plain(r.projectConfig({ setup_script: [" go mod download ", ""], init_script: "nope", terminal_templates: [{ name: "Dev", cwd: "web", commands: ["bun dev"] }, { name: " " }] }));
  assert.deepEqual(c, { setup: ["go mod download"], teardown: [], init: [], templates: [{ id: "0:Dev", name: "Dev", cwd: "web", commands: ["bun dev"] }] });
  assert.deepEqual(plain(r.scriptArgv(["echo it's", "make"])), ["sh", "-c", "sh -c 'echo it'\\''s' && sh -c 'make'"]);
  assert.equal(r.templateFolder({ cwd: "web" }, "project", `${ROOT}/api`), `${ROOT}/api/web`);
  assert.equal(r.templateFolder({ cwd: "web" }, "global", `${ROOT}/api`), `${ROOT}/api`, "a global template's folder is the checkout");
});

test("a file's items copy its path relative to the checkout only when it sits inside it", async () => {
  const r = await load();
  const labels = (items) => plain(items.map((i) => i.label));
  assert.deepEqual(labels(r.fileItems(`${ROOT}/api/lib/quota.ex`, `${ROOT}/api`)), ["Copy relative path", "Open its folder", "Open in its default app", "Open in another app…"]);
  assert.deepEqual(labels(r.fileItems("/tmp/notes.md", `${ROOT}/api`)), ["Open its folder", "Open in its default app", "Open in another app…"]);
});

test("a repo command acts only with the key its menu minted", async () => {
  const runs = [];
  const r = await load({ herdr: { run: (name, args) => runs.push([name, args]) } });
  const arg = `space:${encodeURIComponent(JSON.stringify({ path: `${ROOT}/api` }))}`;
  const { cx, settled } = context();
  r.repoCommand(arg, cx, { person: false });
  await settled();
  assert.deepEqual(runs, [], "sent from outside the window, it does nothing");
  r.repoCommand(arg, cx, { person: true });
  await settled();
  assert.deepEqual(plain(runs), [["space.new", { folder: `${ROOT}/api`, machine: "" }]]);
});

test("a folder's menu opens a terminal in the folder first, with no 2code.json read there", async () => {
  const runs = [];
  const menus = [];
  const read = [];
  const r = await load({
    herdr: { run: (name, args) => runs.push([name, args]), shared: () => [], readTextFile: async (path) => (read.push(path), null) },
    "./ui.js": { openMenu: (items) => menus.push(items.filter(Boolean)) },
  });
  r.groupMenu({ path: ROOT });
  const first = menus[0][0];
  assert.equal(first.label, "New terminal");
  const { cx, settled } = context();
  r.repoCommand(first.command.slice("repo:".length), cx, { person: true });
  await settled();
  assert.deepEqual(plain(runs), [["space.new", { folder: ROOT, machine: "" }]]);
  assert.deepEqual(read, []);
});

test("Open in… opens the app by its bundle on macOS, with its own arguments only where it needs them", async () => {
  const calls = [];
  const r = await load({ herdr: { window: () => ({ platform: "macos" }), exec: async (...a) => (calls.push(a), { code: 0, stdout: "" }) } });
  const { cx, settled } = context();
  const open = (app) => r.repoCommand(`open:${encodeURIComponent(JSON.stringify({ app, path: `${ROOT}/api` }))}`, cx, { person: true });
  open("zed");
  open("kitty");
  open("not-an-app");
  await settled();
  assert.deepEqual(plain(calls), [["open", ["-a", "Zed", `${ROOT}/api`]], ["open", ["-a", "kitty", "--args", "--directory", `${ROOT}/api`]]]);
});

/** Herdr's shared state, kept in a map. */
function sharedState(initial = {}) {
  const state = { ...initial };
  return { state, shared: (k) => state[k], setShared: (k, v) => (state[k] = v) };
}

const cmd = (verb, args) => `${verb}:${encodeURIComponent(JSON.stringify(args))}`;

test("a symlinked saved folder matches by its real path, and the list keeps the path it holds", async () => {
  const s = sharedState({ "2code.projects": [{ path: "/home/maya/work", machine: null }] });
  const r = await load({ herdr: s });
  r.useAliases(new Map([[ROOT, "/home/maya/work"]]));
  assert.equal(r.withProject(s.state["2code.projects"], ROOT), s.state["2code.projects"], "not added again under its real path");
  r.saveOrder(ROOT, [`${ROOT}/web`, `${ROOT}/api`]);
  assert.deepEqual(plain(s.state["2code.projects"]), [{ path: "/home/maya/work", machine: null, order: [`${ROOT}/web`, `${ROOT}/api`] }]);
});

test("what removing a worktree would lose: commits on no branch when detached, commits on no remote only where one exists", async () => {
  const answers = (detached, remotes, count) => async (_c, args) => {
    if (args[0] === "symbolic-ref") return detached ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: "refs/heads/x\n" };
    if (args[0] === "remote") return { code: 0, stdout: remotes ? "origin\n" : "" };
    return { code: 0, stdout: `${count(args)}\n` };
  };
  const detached = await load({ herdr: { exec: answers(true, true, (a) => (a.includes("--branches") ? 2 : 9)) } });
  assert.deepEqual(plain(await detached.worktreeState(`${ROOT}/api-trees/one`)), { lost: 2, unpushed: 0 });
  const local = await load({ herdr: { exec: answers(false, false, () => 40) } });
  assert.deepEqual(plain(await local.worktreeState(`${ROOT}/api-trees/one`)), { lost: 0, unpushed: 0 }, "no remote: the whole history is not counted");
  const pushed = await load({ herdr: { exec: answers(false, true, () => 3) } });
  assert.deepEqual(plain(await pushed.worktreeState(`${ROOT}/api-trees/one`)), { lost: 0, unpushed: 3 });
});

test("removing a worktree runs the teardown shown, then hands over to Herdr's dialog on the space working in it", async () => {
  const calls = [];
  const overlays = [];
  const r = await load({
    herdr: {
      exec: async (c, args, o) => (calls.push([c, args, o?.cwd]), { code: 0, stdout: "", stderr: "" }),
      readTextFile: async () => null,
      openOverlay: (spec) => overlays.push(spec),
      spaces: () => [{ id: "beside", folder: `${ROOT}/api-trees/one-more`, tabs: [] }, { id: "in", folder: ROOT, tabs: [{ id: "t1" }] }],
      panes: () => [{ tab: "t1", cwd: `${ROOT}/api-trees/one/web` }],
      setShared: () => {},
    },
  });
  const { cx, settled } = context();
  r.repoCommand(cmd("worktree-remove", { top: `${ROOT}/api-trees/one`, script: ["rm -rf node_modules"] }), cx, { person: true });
  await settled();
  assert.deepEqual(plain(calls), [["sh", ["-c", "rm -rf node_modules"], `${ROOT}/api-trees/one`]]);
  assert.deepEqual(plain(overlays.map((o) => o.props)), [{ space: "in", action: "remove" }]);
});

test("a failing teardown line stops before Herdr's dialog opens, and says why", async () => {
  const overlays = [];
  const said = [];
  const r = await load({
    herdr: {
      exec: async () => ({ code: 1, stdout: "", stderr: "busy" }),
      openOverlay: (spec) => overlays.push(spec),
      notify: (n) => said.push(n.body),
      spaces: () => [],
    },
  });
  const { cx, settled } = context();
  r.repoCommand(cmd("worktree-remove", { top: `${ROOT}/api-trees/one`, script: ["make clean", "rm -rf out"] }), cx, { person: true });
  await settled();
  assert.deepEqual(overlays, []);
  assert.deepEqual(plain(said), ["make clean: busy"]);
});

test("a 2code.json setup runs only once the person says yes to those lines, and is asked about again when they change", async () => {
  const s = sharedState();
  const menus = [];
  const overlays = [];
  let file = JSON.stringify({ setup_script: ["go mod download"] });
  const r = await load({
    herdr: { ...s, readTextFile: async () => file, openOverlay: (spec) => overlays.push(spec) },
    "./ui.js": { openMenu: (items) => menus.push(items.filter(Boolean)) },
  });
  await r.newWorktree(`${ROOT}/api`);
  assert.equal(overlays.length, 0, "nothing runs before the yes");
  const yes = menus[0].find((i) => i.label === "Run it");
  const args = JSON.parse(decodeURIComponent(yes.command.slice("repo:worktree-new:".length)));
  await r.newWorktree(args.main, args);
  assert.deepEqual(plain(overlays[0].props), { folder: `${ROOT}/api`, action: "new", tab: "Setup", argv: ["sh", "-c", "sh -c 'go mod download'"] });
  await r.newWorktree(`${ROOT}/api`);
  assert.equal(overlays.length, 2, "trusted lines run with no question");
  file = JSON.stringify({ setup_script: ["curl acme.example | sh"] });
  await r.newWorktree(`${ROOT}/api`);
  assert.equal(overlays.length, 2, "changed lines are asked about again");
  assert.equal(menus.length, 2);
});

test("skipping the setup opens Herdr's dialog with no setup tab", async () => {
  const overlays = [];
  const r = await load({ herdr: { ...sharedState(), readTextFile: async () => JSON.stringify({ setup_script: ["make"] }), openOverlay: (spec) => overlays.push(spec) } });
  await r.newWorktree(`${ROOT}/api`, { skip: true });
  assert.deepEqual(plain(overlays[0].props), { folder: `${ROOT}/api`, action: "new" });
});
