import assert from "node:assert/strict";
import { test } from "node:test";

import { spaceTree, parseWorktrees, mainOf, folderName, parentOf } from "../mods/cockpit/spacetree.js";

const ROOT = "/home/maya/acme";
const NONE = [{ path: "/elsewhere" }];
let next = 0;
const space = (name, place, repo, extra = {}) => ({ s: { id: `s${next}`, name, ...extra }, i: next++, place, repo });
const main = (path) => ({ common: `${path}/.git`, top: path, linked: false });
const tree = (path, top) => ({ common: `${path}/.git`, top, linked: true });
const shape = (rows) => rows.map((r) => `${"  ".repeat(r.depth)}${r.kind}:${r.kind === "space" && r.tree ? r.label : r.name ?? r.s.name}`);
const reset = () => (next = 0);

test("a repository's main folder, name and parent come from its git common dir", () => {
  assert.equal(mainOf(`${ROOT}/api/.git`), `${ROOT}/api`);
  assert.equal(mainOf(`${ROOT}/api.git`), `${ROOT}/api.git`);
  assert.equal(folderName(`${ROOT}/api.git`), "api");
  assert.equal(folderName(`${ROOT}/api/.bare`), "api");
  assert.equal(parentOf(`${ROOT}/api`), ROOT);
});

test("git's worktree list gives each checkout and its branch, the main one first, bare and prunable ones left out", () => {
  const text = [
    `worktree ${ROOT}/api\nHEAD 1111\nbranch refs/heads/main`,
    `worktree ${ROOT}/api-trees/eng-412\nHEAD 2222\nbranch refs/heads/feat/eng-412`,
    `worktree ${ROOT}/api-trees/old\nHEAD 3333\nbranch refs/heads/old\nprunable gitdir file points to non-existent location`,
    `worktree ${ROOT}/api-trees/detached\nHEAD 4444\ndetached`,
  ].join("\n\n");
  assert.deepEqual(parseWorktrees(text), [
    { path: `${ROOT}/api`, branch: "main", main: true },
    { path: `${ROOT}/api-trees/eng-412`, branch: "feat/eng-412", main: false },
    { path: `${ROOT}/api-trees/detached`, branch: null, main: false },
  ]);
  assert.deepEqual(parseWorktrees(`worktree ${ROOT}/api.git\nbare`), []);
  assert.deepEqual(parseWorktrees(`worktree ${ROOT}/api.git\nbare\n\nworktree ${ROOT}/api-trees/one\nHEAD 1\nbranch refs/heads/one`), [{ path: `${ROOT}/api-trees/one`, branch: "one", main: false }], "a bare repository's first worktree is no main checkout");
});

test("a repository lists every checkout git knows, its spaces under theirs and the others on their own", () => {
  reset();
  const checkouts = new Map([[`${ROOT}/api/.git`, [
    { path: `${ROOT}/api`, branch: "main", main: true },
    { path: `${ROOT}/api-trees/eng-412`, branch: "feat/eng-412", main: false },
    { path: `${ROOT}/api-trees/eng-413`, branch: "feat/eng-413", main: false },
  ]]]);
  const info = [space("eng-412", `${ROOT}/api-trees/eng-412`, tree(`${ROOT}/api`, `${ROOT}/api-trees/eng-412`)), space("notes", "/home/maya/notes", null)];
  const rows = spaceTree(info, checkouts, NONE);
  assert.deepEqual(shape(rows), ["repo:api", "  checkout:main", "  space:feat/eng-412", "  checkout:feat/eng-413", "space:notes"]);
  assert.equal(rows[1].path, `${ROOT}/api`);
  assert.equal(rows[1].main, true);
});

test("a checkout git has not listed yet still shows, from its space", () => {
  reset();
  const info = [space("k8s", `${ROOT}/web-trees/k8s`, tree(`${ROOT}/web`, `${ROOT}/web-trees/k8s`), { branch: "feat/k8s" })];
  assert.deepEqual(shape(spaceTree(info, new Map(), NONE)), ["repo:web", "  checkout:web", "  space:feat/k8s"]);
});

test("several spaces on one checkout sit under it, each marked as sharing it", () => {
  reset();
  const checkouts = new Map([[`${ROOT}/api/.git`, [{ path: `${ROOT}/api`, branch: "main", main: true }]]]);
  const info = [space("api", `${ROOT}/api`, main(`${ROOT}/api`)), space("api", `${ROOT}/api/src`, main(`${ROOT}/api`))];
  const rows = spaceTree(info, checkouts, NONE);
  assert.deepEqual(shape(rows), ["repo:api", "  space:main", "  space:main"]);
  assert.deepEqual(rows.slice(1).map((r) => r.shared), [true, true]);
});

test("a repository with one space shows its main checkout under its header", () => {
  reset();
  const checkouts = new Map([[`${ROOT}/api/.git`, [{ path: `${ROOT}/api`, branch: "main", main: true }]]]);
  assert.deepEqual(shape(spaceTree([space("api", `${ROOT}/api`, main(`${ROOT}/api`))], checkouts, NONE)), ["repo:api", "  space:main"]);
});

test("saved repositories show with every checkout even with no space open, in the saved order", () => {
  reset();
  const checkouts = new Map([[`${ROOT}/web/.git`, [
    { path: `${ROOT}/web`, branch: "main", main: true },
    { path: `${ROOT}/web-trees/one`, branch: "one", main: false },
  ]]]);
  const saved = [
    { path: ROOT, kind: "group", children: [`${ROOT}/api`, `${ROOT}/web`], order: [`${ROOT}/web`] },
    { path: "/home/maya/dotfiles", kind: "repo" },
  ];
  const rows = spaceTree([space("notes", "/home/maya/notes", null)], checkouts, saved);
  assert.deepEqual(shape(rows), ["group:acme", "  repo:web", "    checkout:main", "    checkout:one", "  repo:api", "    checkout:api", "repo:dotfiles", "  checkout:dotfiles", "space:notes"]);
});

test("a saved folder outside git groups the repositories one level down, in its saved order", () => {
  reset();
  const info = [
    space("web", `${ROOT}/web-trees/one`, tree(`${ROOT}/web`, `${ROOT}/web-trees/one`), { branch: "one" }),
    space("api", `${ROOT}/api`, main(`${ROOT}/api`), { branch: "main" }),
    space("cli", `${ROOT}/cli`, main(`${ROOT}/cli`), { branch: "main" }),
    space("dotfiles", "/home/maya/dotfiles", main("/home/maya/dotfiles"), { branch: "main" }),
  ];
  const saved = [{ path: `${ROOT}/api` }, { path: ROOT, name: "Acme", order: [`${ROOT}/cli`, `${ROOT}/api`] }];
  assert.deepEqual(shape(spaceTree(info, new Map(), saved)), [
    "group:Acme", "  repo:cli", "    space:main", "  repo:api", "    space:main", "  repo:web", "    checkout:web", "    space:one", "repo:dotfiles", "  space:main",
  ]);
});

test("with no saved list, a folder holding two repositories or more groups them and a lone one stays on top", () => {
  reset();
  const info = [
    space("api", `${ROOT}/api`, main(`${ROOT}/api`), { branch: "main" }),
    space("web", `${ROOT}/web`, main(`${ROOT}/web`), { branch: "main" }),
    space("dotfiles", "/home/maya/dotfiles", main("/home/maya/dotfiles"), { branch: "main" }),
  ];
  assert.deepEqual(shape(spaceTree(info)), ["group:acme", "  repo:api", "    space:main", "  repo:web", "    space:main", "repo:dotfiles", "  space:main"]);
});

test("a space on the group's folder itself opens the group", () => {
  reset();
  const info = [space("api", `${ROOT}/api`, main(`${ROOT}/api`), { branch: "main" }), space("acme", ROOT, null)];
  const rows = spaceTree(info, new Map(), [{ path: ROOT }]);
  assert.deepEqual(shape(rows), ["group:acme", "  space:acme", "  repo:api", "    space:main"]);
  assert.deepEqual(rows.filter((r) => r.kind === "space").map((r) => Boolean(r.onFolder)), [true, false], "only the space on the folder itself is marked");
});
test("a collapsed repository or group hides what it holds and counts it", () => {
  reset();
  const checkouts = new Map([[`${ROOT}/api/.git`, [
    { path: `${ROOT}/api`, branch: "main", main: true },
    { path: `${ROOT}/api-trees/one`, branch: "one", main: false },
  ]]]);
  const info = [space("api", `${ROOT}/api-trees/one`, tree(`${ROOT}/api`, `${ROOT}/api-trees/one`))];
  const repo = spaceTree(info, checkouts, NONE, new Set([`${ROOT}/api/.git`]));
  assert.deepEqual(shape(repo), ["repo:api"]);
  assert.equal(repo[0].count, 2);
  assert.equal(repo[0].open, false);
  assert.deepEqual(shape(spaceTree(info, checkouts, [{ path: ROOT }], new Set([`g:${ROOT}`]))), ["group:acme"]);
});

test("each machine's spaces come in its own tree, flat until git names their repository", () => {
  reset();
  const info = [
    space("api", `${ROOT}/api`, null, { machine: "build-box" }),
    space("web", `${ROOT}/web`, main(`${ROOT}/web`), { branch: "main" }),
    space("one", `${ROOT}/web-trees/one`, tree(`${ROOT}/web`, `${ROOT}/web-trees/one`), { branch: "one" }),
  ];
  const here = spaceTree(info, new Map(), NONE);
  assert.deepEqual(shape(here), ["repo:web", "  space:main", "  space:one"]);
  assert.equal(here[0].machine, null);
  const there = spaceTree(info, new Map(), NONE, new Set(), "build-box");
  assert.deepEqual(shape(there), ["space:api"]);
  assert.equal(there[0].machine, "build-box");
});

test("a bare repository lists only its worktrees, with no main checkout to open", () => {
  reset();
  const repo = { common: `${ROOT}/api.git`, top: `${ROOT}/api-trees/one`, linked: true };
  const rows = spaceTree([space("one", `${ROOT}/api-trees/one`, repo, { branch: "one" })], new Map(), NONE);
  assert.deepEqual(shape(rows), ["repo:api", "  space:one"]);
});

test("each group and repository header names the group it sits in, for dragging among its siblings", () => {
  reset();
  const info = [space("api", `${ROOT}/api`, main(`${ROOT}/api`)), space("dotfiles", "/home/maya/dotfiles", main("/home/maya/dotfiles"))];
  const rows = spaceTree(info, new Map(), [{ path: ROOT }, { path: "/home/maya/dotfiles", kind: "repo" }]).filter((r) => r.kind !== "space");
  assert.deepEqual(rows.map((r) => [r.kind, r.path, r.parent]), [["group", ROOT, null], ["repo", `${ROOT}/api`, ROOT], ["repo", "/home/maya/dotfiles", null]]);
});

test("another machine's repositories nest under their folder, apart from this computer's on the same paths", () => {
  reset();
  const saved = [
    { path: ROOT, machine: null, kind: "group", children: [`${ROOT}/api`] },
    { path: ROOT, machine: "vps", kind: "group", children: [`${ROOT}/api`, `${ROOT}/web`] },
  ];
  const info = [space("web", `${ROOT}/web`, main(`${ROOT}/web`), { machine: "vps" })];
  const here = spaceTree(info, new Map(), saved);
  const there = spaceTree(info, new Map(), saved, new Set(), "vps");
  assert.deepEqual(shape(here), ["group:acme", "  repo:api", "    checkout:api"]);
  assert.deepEqual(shape(there), ["group:acme", "  repo:web", "    space:web", "  repo:api", "    checkout:api"]);
  assert.ok(there.every((r) => r.machine === "vps"));
  assert.equal(there.some((r) => here.some((x) => x.key === r.key)), false);
});

test("folding a folder on one machine leaves the same path open on the other", () => {
  reset();
  const saved = [null, "vps"].map((machine) => ({ path: ROOT, machine, kind: "group", children: [`${ROOT}/api`] }));
  const open = (folded, machine) => spaceTree([], new Map(), saved, new Set([folded]), machine)[0].open;
  assert.deepEqual([open(`g:${ROOT}`, null), open(`g:${ROOT}`, "vps")], [false, true]);
  assert.deepEqual([open(`vps:g:${ROOT}`, null), open(`vps:g:${ROOT}`, "vps")], [true, false]);
});
