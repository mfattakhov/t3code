# Claude project skills — discover skills per project cwd, not server cwd

Status: ready-for-agent
Short: Claude project skills

Today the Claude provider snapshot discovers skills once per provider instance using `ServerConfig.cwd` — the directory the T3 server process was launched from. On desktop that is `$HOME`, so `<cwd>/.agents/skills` and `<cwd>/.claude/skills` resolve to `~/.claude/skills` and every home-dir skill shows up mislabeled as "project" scope, while real project skills like `~/rivendell/.agents/skills/trino-query` never appear in the `$` picker. Codex already does this right: it asks the app-server for skills keyed by each thread's cwd. This spec makes Claude skill discovery cwd-aware so project-scoped skills surface per project. Re-applied each week; no dice reference.

## Problem Statement

I have a project at `~/rivendell` with skills in `.agents/skills/trino-query` (symlinked from `.claude/skills`, valid SKILL.md frontmatter). Inside a thread on that project, the agent can use the skill fine — the adapter spawns Claude Code with the thread's real cwd and project setting sources (`ClaudeAdapter.ts:4157-4177`), and Claude Code discovers it natively. But the provider snapshot / `$` skill picker does not list it: `ClaudeDriver.ts:124` captures `ServerConfig.cwd` (the server's launch dir, `/Users/mfattakhov` on my machine), passes it through `checkClaudeProviderStatus` into `discoverClaudeSkills` (`ClaudeProvider.ts:931`), which scans `<cwd>/.agents/skills` and `<cwd>/.claude/skills` (`ClaudeSkills.ts:120-125`). The cached snapshot at `~/.t3/caches/claudeAgent.json` proves it: every "project"-scope skill points at `/Users/mfattakhov/.claude/skills/*`. One snapshot is shared by all projects, so a skill exists either everywhere or nowhere.

## Solution

Make Claude skill discovery resolve against the cwd of the project the snapshot is being served for, not the server's launch directory. Project-scope roots become `<project>/.agents/skills` and `<project>/.claude/skills`; user-scope (`<configDir>/skills`) and the T3 plugin scope stay global. The snapshot's skill list is computed or cached per project cwd, mirroring how Codex requests its skill list per-cwd. Home-dir skills keep working but are labeled honestly: they are user scope unless they genuinely sit under the open project.

## User Stories

1. As a user, I want skills in `<project>/.agents/skills` and `<project>/.claude/skills` to appear in the `$` picker when a thread on that project is active, so what I invoke matches what the agent can load.
2. As a user, I want project skills from other projects to not leak into this project's picker, so I am not invoking a trino skill in an unrelated checkout.
3. As a user, I want my user-scope skills (`<config dir>/skills`) available in every project, unchanged.
4. As a user, I want name-collision precedence preserved (.claude beats .agents beats user), so overriding still works per project.
5. As a user, I want the picker to update when I switch between threads on different projects, so stale lists from the previous project do not linger.
6. As a user running the server from inside a project directory, I want behavior identical to today, so nothing regresses for the "server cwd == project" case.
7. As a maintainer, I want discovery to stay best-effort (unreadable roots and malformed frontmatter skipped), so one broken skill never degrades the snapshot.
8. As a maintainer, I want the cached snapshot to stay correct across restarts without growing unboundedly per project, so the status cache stays cheap.
9. As a user, I want the same correct list on web, desktop, and mobile, since the fix lives server-side behind contracts.

## Implementation Decisions

**Discovery stays pure over roots; the cwd input changes.** `discoverClaudeSkills(config, cwd, env, opts)` already takes a cwd — the bug is only who supplies it. Keep `ClaudeSkills.ts` as-is except where labeling must change; fix the callers.

**Snapshot seam, not thread seam.** The provider snapshot is per instance and shared across projects; recomputing it per request is wrong. Resolve the effective project cwd at the point the snapshot is consumed for a thread (the same place the adapter resolves `input.cwd`), run discovery against it, and cache per `(instanceId, resolvedCwd)` with the existing 5-minute TTL pattern (`CAPABILITIES_PROBE_TTL`) rather than inventing a new cache layer. If a cheap seam already exists where snapshots are projected per thread, prefer extending it over adding a second pipeline.

Prototype of the root set per resolution:

```
roots(cwd?) =
  [t3PluginDir/skills (plugin)] +
  [<configDir>/skills (user)] +
  cwd ? [<cwd>/.agents/skills (project), <cwd>/.claude/skills (project)] : []
```

**Scope honesty.** Skills found under the server-launch cwd today get stamped `project` though they are really the user's home-dir skills. After the fix, only directories under the *resolved project cwd* count as `project`; everything else is `user` (or `plugin`). Do not add a new scope kind — `resolveProviderSkillSourceKind` in `packages/client-runtime/src/providerSkills.ts` already maps `project | user | plugin`.

**Codex parity check.** Codex gets this for free from the app-server (`cwds: [input.cwd]`, `parseCodexSkillsListResponse`). Match its observable behavior: per-cwd lists, matching entry preferred over flatMap fallback. Cursor/Grok/OpenCode: audit whether their snapshots have the same flaw; if yes, note it in the PR body as follow-up, do not bundle it here.

**Cache identity.** Whatever caches the snapshot (`providerStatusCache.ts`, `~/.t3/caches/<instanceId>.json`) must key skills by cwd or store only global scopes and let project skills resolve live. Correlation guards (`isCachedProviderCorrelated`) extend to the cwd key so a rivendell snapshot never hydrates a delta thread.

**No symlink special-casing.** `.claude/skills -> ../.agents/skills` works today because `readDirectory` follows symlinks; both roots dedupe by skill name already. Keep it that way.

## Testing Decisions

- Extend `ClaudeSkills.test.ts`: discovery with a project cwd distinct from the config dir picks up `<cwd>/.agents/skills` and `<cwd>/.claude/skills`; skills from a sibling directory (simulating another project) are absent; collision precedence holds across the three roots with the real project cwd.
- Driver-level test in `ProviderRegistry.test.ts` style: two projects, one instance — snapshot served for project A lists A's skills, for project B lists B's, user skills in both.
- Cache test: hydration refuses a cached snapshot whose skills were resolved for a different cwd (correlation includes cwd).
- No sleeps; wait on receipts/effects as existing provider tests do.
- Integrated pass in `test-t3-app`: open a thread on a fixture project with one project skill plus home-dir skills, confirm the picker shows exactly the right split.

## Out of Scope

- Fixing the same flaw in other providers' snapshots (audit only, separate PRs).
- Per-thread skill enable/disable toggles persisted anywhere.
- New skill sources (e.g. plugin marketplaces, nested-workspace traversal).
- Changing how sessions pass settingSources to Claude Code — runtime loading already works.
- Mobile-side filtering changes beyond what falls out of corrected scopes.

## Further Notes

- Motivating fixture: `~/rivendell` — `.agents/skills/trino-query/SKILL.md` with valid frontmatter, `.claude/skills` symlinked to `../.agents/skills`, server launched from `$HOME`. Reproduce before fixing: cached `claudeAgent.json` contains zero paths outside `/Users/mfattakhov/.claude/skills`.
- The `$` picker reads `provider.skills` off the snapshot; nothing client-side needs to change for the core fix — corrected server data flows through existing contracts.
- Watch performance: discovery is filesystem reads per resolution; the TTL cache exists precisely so switching projects does not rescan on every keystroke of the picker.
