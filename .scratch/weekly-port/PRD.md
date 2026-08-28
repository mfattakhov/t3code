# Weekly port — rebase the fork onto fresh nightly, rebuild from spec when the port breaks

Status: ready-for-agent
Short: Weekly port

This is the procedure, not a product feature. Each week an agent pulls latest t3code nightly and puts the feature specs in this folder back on top. Prefer rebase/cherry-pick of last week's commits. Rebuild from the spec only when the port is structurally conflicted. Last week's commits are the example; dice is a reference only for notifications and handoff.

## Problem Statement

Nightly t3code moves every week. The features I actually need — notifications, handoff, nested projects, a hand-linked PR that settles the thread — are not upstream, and I will not maintain a long-lived divergent fork by hand. Replaying them has to be cheap most weeks and still possible when upstream rewrote the files they touch.

## Solution

Keep durable specs in `.scratch/`. Each week: update to origin/main, then apply the feature specs in the order listed in `.scratch/README.md`. First try last week's implementation commits (rebase or cherry-pick). If that is clean or the conflicts are local, keep that code. If the conflicts are huge — the seam moved, the module was deleted, the test harness no longer exists — throw away the patch and implement the spec again, using last week's commit as a worked example, not as a patch to force through.

## User Stories

1. As the repo owner, I want one command of intent ("do the weekly port") to produce a branch that is current nightly plus my features, so I am not babysitting a rebase.
2. As the repo owner, I want last week's commits tried first, so a quiet upstream week is a rebase, not a rewrite.
3. As the repo owner, I want a rebuild from spec when the rebase is a mess, so the agent does not spend hours resolving conflicts in code that no longer means what it did.
4. As the repo owner, I want the specs themselves to survive the weekly update, so the procedure does not depend on chat history.
5. As the repo owner, I want feature order respected (notifications, then handoff, then nested projects, then manual PR link), so dependencies are not inverted.
6. As the repo owner, I want `d`/`dice` naming from the dice reference rewritten to `t3` on every rebuild, so the fork does not grow a second brand.
7. As the repo owner, I want targeted tests from each spec run after that spec lands, so a green rebase is actually green.
8. As the repo owner, I do not want a PR opened, a push, or a commit I did not ask for beyond the port work itself.
9. As the repo owner, I do not want the live `~/.t3/userdata` database opened read-write, or random processes killed by name, so the machine I am working on survives the port.
10. As a later agent, I want last week's commit message and spec Short name to match, so I can find the example without archaeology.

## Implementation Decisions

**Source of truth is the spec, not the patch.** Last week's commit is the preferred delivery. The spec wins when they disagree after a rebuild.

**Apply order** (also in `.scratch/README.md`):

1. notifications-v1
2. handoff-v1 (needs the shared "handoff-seeded turn is user-initiated" classification from notifications)
3. nested-projects
4. manual-pr-link

**How to start a week.** Fetch origin. Reset or branch from current `origin/main` (the nightly). Do not start from last week's feature branch and merge main unless that is already a clean fast-forward. Keep the `.scratch/` specs; they should already be on main if last week's docs commit landed there — if they are missing, restore them from last week's branch before implementing.

**Rebase vs rebuild, per spec.** For each spec:

- Find last week's implementation commit(s) by the conventional title (`feat(notifications):…`, `feat(handoff):…`, etc.) or by the files the spec names in Further Notes.
- Cherry-pick / rebase those commits onto this week's nightly.
- Trivial conflicts (imports, renamed call sites, formatting): resolve and keep going.
- Structural conflicts (deleted module, inverted control flow, test harness replaced, contract shape renamed out from under the feature): abort that commit, implement the spec fresh, and treat last week's tree as a reference for names, tests, and edge cases.

**Dice.** `~/gits/dice` is a reference implementation only for notifications (`9be20a2bb`, `0143c5d90`) and handoff (`1d76f6294`). Nested-projects and manual-pr-link have no dice original. Never copy dice branding, the `d` CLI, or dice-only docs into t3code.

**What "done" means for a week.** Each spec's Testing Decisions have been run for the files that spec touched. No repo-wide `vp check`. No live-install writes. Stop what you started.

**Commits.** One concern per commit, conventional titles, matching last week when the feature is the same. Spec-only doc changes stay `docs(scratch):…`. Do not squash a rebuild with an unrelated fix.

## Testing Decisions

- The proof that the *procedure* worked is that each feature spec's own tests pass on this week's tree — not a meta-test of the workflow.
- After a rebase: run the same targeted tests last week's commit added or touched.
- After a rebuild: run the tests the spec lists, even if you have to rewrite them onto this week's harness.
- A test that needs a sleep to pass is wrong (see AGENTS.md).

## Out of Scope

- Landing these features upstream.
- Automating the weekly port (cron, GitHub Action, rebase bot).
- Carrying unrelated local commits, GitButler lane state, or dice-only work.
- Opening a pull request.

## Rename table

Apply when porting from dice (`~/gits/dice`) to t3code:

| dice | t3code |
| --- | --- |
| `@d/`, `@dice/` package scopes | `@t3tools/` |
| `d:` skill prefix | `t3:` |
| `D_*` environment variables | `T3_*` |
| `bin/d` | `bin/t3` |
| migration numbers | next free number on this week's tree (sort numerically) |

Fetching dice commits: add the remote once (`git remote add dice ~/gits/dice`), then `git fetch dice '+refs/heads/*:refs/remotes/dice/*'`. To cherry-pick a loose SHA that no branch points at, set `git -C ~/gits/dice config uploadpack.allowAnySHA1InWant true` and fetch the SHA directly.

## Further Notes

- Existing feature specs already say "prefer rebasing; rebuild when conflicts are structural." This document is the index and the conflict rule, so a weekly agent does not have to infer it from four preambles.
- If a new spec is added under `.scratch/`, append it to `.scratch/README.md` and to the apply order above. Independent specs go after handoff; specs that depend on another feature go after that feature.
