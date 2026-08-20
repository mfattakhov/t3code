# Nested projects — a git repo is not a project; path is

Status: ready-for-agent
Short: Nested projects

A project is an environment-local workspace record keyed by `workspaceRoot`. Git identity (`repositoryIdentity`) is correlation and labelling, not routing. This spec makes that distinction usable: `~/delta` and `~/delta/commerce-pricing` are two projects, two thread lists, two agent cwds, two sidebar rows — even though they share one git toplevel (`kosyanmedia/delta`). Re-applied each week with the other port specs; there is no dice reference.

## Problem Statement

I work in a GitButler workspace at `~/delta` (remote `kosyanmedia/delta`) and I also need a separate project whose cwd is a subdirectory, `~/delta/commerce-pricing`. Today the server will create both — uniqueness is the exact path — but the default sidebar grouping collapses anything that shares a git remote into one row named after the repo. The new-thread picker (⌘N / "New thread in...") then offers one `kosyanmedia/delta`, and typing `commerce-pricing` does not find the nested workspace. I cannot aim an agent at the package without also aiming it at the rest of the repo, and I cannot find the package by the name I actually use for it.

## Solution

Leave project create alone (exact `workspaceRoot` is already the identity). Stop collapsing a parent workspace and a nested workspace into one sidebar/picker row. Keep the git name (`kosyanmedia/delta`) as the default label so clones still read as the same repo, but always search by path segments (`commerce-pricing`, `delta`) as well. Add one setting: use the workspace path as the project name instead of the git repo name. Shared checkout is fine; no automatic worktrees.

## User Stories

1. As a user, I want to add `~/delta` and `~/delta/commerce-pricing` as two projects, so agents in the package do not start at the repo root.
2. As a user, I want each of those projects to keep its own threads, title, scripts, and `t3.json`, so settings for the package do not leak into the repo project.
3. As a user, I want two sidebar rows for those two paths, so I am not hunting for a nested project that grouping ate.
4. As a user, I want the default label to still be the git name (`kosyanmedia/delta`), so a nested project does not look like a different repository.
5. As a user, I want a nested row to remain distinguishable when the git name collides (path as subtitle or suffix), so I am not staring at two identical `kosyanmedia/delta` rows.
6. As a user, I want an option "use paths as the name instead of git repo names", so the nested project can read as `commerce-pricing` when I want it to.
7. As a user, I want ⌘N / "New thread in..." to list both workspaces, so I can start a thread in the package on purpose.
8. As a user, I want that picker to match `commerce-pricing` (and other path segments) even when the visible name is `kosyanmedia/delta`, so I can type the name I remember.
9. As a user, I want command-palette "Open project" and Settings → Projects to follow the same rows and search terms, so the split is not a sidebar-only trick.
10. As a user, I want adding the nested folder to create a new project, not bounce me into `~/delta` because "this git repo already exists".
11. As a user, I want the nested project's agent cwd to be the subdirectory, so file search, scripts, and the session start in `commerce-pricing`.
12. As a user, I still want git operations to use the real git toplevel, so status, PRs, and commits keep working from a nested cwd.
13. As a mobile user, I want the same distinct rows and path search on the home project list, so the split is not web-only.
14. As a user with two clones of the same remote (not nested paths), I still want default git-remote grouping, so this spec does not blow apart the local+remote checkout feature.
15. As a user, I want turning the path-name setting off to restore git names without destroying the two projects.

## Implementation Decisions

**Do not invent a new aggregate.** Project remains `workspaceRoot`. Git `canonicalKey` / `rootPath` stay on `repositoryIdentity` for grouping, PR lookup, and default labels. Nested path is not a new domain type.

**Collapse rule.** Default grouping (`repository`) still groups *sibling checkouts* of the same remote (local vs remote, two clones). It must **not** group two projects where one `workspaceRoot` is the other plus a subdirectory — those are different workspaces, same repo. That is the whole product change on the grouping seam. `repository_path` and `separate` already keep them apart; they stay.

**Labels.** Default primary label is the git display name (then repo name, then project title) — today's `deriveProjectGroupLabel` behavior. When two visible rows would share that label, show the repo-relative path as a disambiguator (`commerce-pricing` vs `.` / the root folder). The new setting flips the *primary* label to the path (repo-relative when known, otherwise the last path segment). Git name remains a search term either way.

**Search terms** for sidebar filter, ⌘N / "New thread in...", and Open project: title, git display name, git `owner/name`, full `workspaceRoot`, and every path segment. Matching `commerce-pricing` must return the nested project even when the row says `kosyanmedia/delta`.

**Add-project.** Exact-path uniqueness stays. Same git toplevel at a different path is not "already added". Do not walk up to the git root and reuse the parent project.

**Cwd vs git root.** Agent cwd, file search, scripts, favicon, `t3.json` = `workspaceRoot`. `git rev-parse --show-toplevel` still discovers `repositoryIdentity.rootPath`. No auto-worktree for the nested project. Shared dirty checkout is accepted.

**Setting.** One client setting, next to the existing project-grouping controls. Default off (git names). Applies to sidebar, picker, and Settings → Projects. Mobile gets the same setting.

**Surfaces.** Sidebar, command palette (new thread + open project), Settings → Projects, mobile home list. Desktop wraps web. Keybinding ⌘N is the same picker, not a second code path with old grouping.

## Testing Decisions

- Tests assert grouping/label/search behavior, not filesystem layout internals. Prefer the existing `projectGrouping` unit tests and command-palette search-term tests.
- Required cases: parent + nested path under one `canonicalKey` produce two groups in default `repository` mode; two clones of the same remote at unrelated paths still produce one group; picker search for the nested segment returns the nested project; path-name setting changes the primary label and not the project id; add-project at the nested path does not resolve to the parent; `repositoryIdentity.rootPath` is still the git toplevel for the nested project (already covered in `RepositoryIdentityResolver` — keep it).
- Logic in `.logic.ts` / client-runtime, no DOM, following current grouping tests.

## Out of Scope

- Automatic worktrees or checkout isolation for nested projects.
- Changing uniqueness to "one project per git root".
- Inheriting `t3.json` / scripts / favicon from the parent workspace.
- GitButler awareness.
- Renaming the Project aggregate or adding a Package type.

## Further Notes

- Weekly application: rebase last week's commit if any; otherwise implement from this spec. No dice original.
- Closest existing code: grouping already computes a repo-relative path (`deriveRepositoryRelativeProjectPath`) for `repository_path` mode. This spec is "treat parent vs nested as `repository_path` even when the global mode is `repository`" plus labels/search, not a new grouping algorithm.
- Default grouping of *clones* is load-bearing for local+remote environments. Do not switch the global default to `separate` to fake this feature.
