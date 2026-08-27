# Worktree branch prefix — fork-local namespace instead of `t3code/`

Status: ready-for-agent
Short: Worktree prefix

Upstream names every worktree branch under `t3code/` — temporary ones as `t3code/<8 hex>`, agent-named ones as `t3code/<slug>`. In a fork I work in daily, that namespace is wrong: the branches are mine, not the product's, and `t3code/` reads like vendor scaffolding in `git branch` and in every GitButler view. This spec repoints the prefix at `mfattakhov`. It is one constant, re-applied each week.

## Problem Statement

Every worktree T3 Code creates lands on a branch under `t3code/`. On my machine those branches sit alongside my own work in the same repos, and the prefix tells me nothing — I already know which tool made them. Worse, in a GitButler workspace the `t3code/` namespace collides conceptually with branches GitButler owns, so the branch list stops being scannable. I want my own prefix, and I do not want a settings surface to get it.

## Solution

Change `WORKTREE_BRANCH_PREFIX` in `packages/shared/src/git.ts` from `t3code` to `mfattakhov`. Every surface reads that one constant, so web, mobile, and the server follow without further edits, and the temporary-branch matcher is built from it too.

## User Stories

1. As a maintainer of this fork, I want new worktree branches under `mfattakhov/`, so they read as mine in `git branch` and in GitButler.
2. As a maintainer, I want agent-generated branch names to use the same prefix, so temporary and named branches stay in one namespace.
3. As a maintainer, I want branch regeneration ("rename this temp branch") to keep working, so the prefix change costs no behavior.
4. As a maintainer, I do not want a user-facing setting for this, so the weekly port stays a one-line diff.

## Implementation Decisions

**One constant, no setting.** A setting was considered and rejected. The temporary branch name is generated client-side (`apps/web/src/components/ChatView.tsx`, `apps/mobile/src/features/threads/use-project-actions.ts`, `apps/mobile/src/state/use-thread-outbox-drain.ts`), so a configurable prefix has to cross the wire: a `packages/contracts` schema field, `ServerSettingsService` plumbing, and settings UI on web *and* mobile. That is a feature, and a much larger surface to re-port every week than a single string.

**Do not empty the prefix.** Setting it to `""` was the first instinct — no namespace at all — but the constant is string-concatenated with `/` in both `buildTemporaryWorktreeBranchName` and `buildGeneratedWorktreeBranchName` (`apps/server/src/orchestration/Layers/ProviderCommandReactor.ts`), and it is interpolated into `TEMP_WORKTREE_BRANCH_PATTERN`. An empty prefix yields the invalid ref `/deadbeef` and needs a join guard in three places. A non-empty prefix needs none.

**Value constraints.** Lowercase `[a-z0-9_-]`, no slash — the call sites append the `/` themselves, and the sanitizer downstream only preserves that character class.

**Keep the constant the single source.** `TEMP_WORKTREE_BRANCH_PATTERN` and both builders already derive from `WORKTREE_BRANCH_PREFIX`; `packages/shared/src/git.test.ts` asserts through it as well. Do not introduce a second literal — if a future edit hardcodes the prefix at a call site, regeneration silently stops matching.

## Out of Scope

- A user-facing or per-project setting.
- Renaming branches that already exist under `t3code/`. They stop matching `isTemporaryWorktreeBranch`, so T3 no longer offers to rename those specific worktrees; new ones behave normally.
- The unrelated `t3code` literals: the desktop origins (`t3code://app`), the `refs/t3code/pre-refresh` internal ref, the `t3code/pr-<n>/…` PR-checkout branches, and temp-file prefixes. Only the worktree branch namespace moves.

## Verification

`vp test run packages/shared/src/git.test.ts` — the suite builds its expectations from the constant, so it passes unchanged and proves the matcher still recognizes the new form.
