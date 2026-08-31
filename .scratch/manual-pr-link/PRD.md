# Manual PR link — pin a thread to a pull request; merge still settles it

Status: landed upstream — fork keeps only the PR-side entry point
Short: Manual PR link

Today a thread has no stored pull request. Settle-on-merge infers one PR from "this cwd's HEAD equals `thread.branch`, then the latest matching change request". That dies in a GitButler workspace: the local branch is owned by GitButler, several PRs are open from the same checkout, and HEAD is not the PR head. This spec adds one durable, user-set PR link on the thread. Auto-settle uses that remote PR's merged/closed state and ignores local HEAD. Unlinked threads keep today's branch-match. Re-applied each week; no dice reference.

## Problem Statement

I run many threads out of `~/delta`, which is a GitButler workspace. The branch git reports locally is GitButler's, not the head of the PR I actually opened, and several PRs are in flight from that one checkout. T3 Code then either shows the wrong PR, shows none, or refuses to settle when a PR merges — I have to settle by hand, which is the thing auto-settle-on-merge was supposed to do. I need to point a thread at a PR myself and have "PR merges → thread settles" work as advertised.

## Solution

Persist at most one pull-request identity on the thread, set and cleared by the user (paste a URL or `#123`, or pick from open PRs). While a link exists, the thread's PR badge and settle-on-merge logic follow *that* PR's remote state — open / merged / closed — even if local HEAD, `thread.branch`, and GitButler disagree. Unlink restores the old HEAD-branch inference. Creating a PR from the thread does not silently write the link; linking is a deliberate act. GitButler is not integrated.

## User Stories

1. As a user, I want to link a thread to a specific pull request by URL or number, so the thread stops guessing from local HEAD.
2. As a user, I want to pick from open PRs on this repo, so I do not have to leave the app to copy a URL.
3. As a user, I want at most one linked PR per thread, so settle-on-merge has a single answer.
4. As a user, I want to unlink, so a wrong pin is reversible and the thread returns to automatic matching.
5. As a user, I want the thread's PR badge to show the linked PR (number, title, state), so I can see what I pinned.
6. As a user, I want clicking that badge to open the linked PR in the existing review panel / browser, so the pin is not display-only.
7. As a user, I want the thread to auto-settle when the linked PR merges (setting on, default), so I am not settling by hand after GitHub does.
8. As a user, I want a closed linked PR to settle the thread even if auto-settle-on-merge is off, matching today's closed-PR rule.
9. As a user, I want an open linked PR to block inactivity auto-settle, matching today's open-PR rule.
10. As a user, I want settle-on-merge of a linked PR to ignore local HEAD and GitButler's branch, so the workspace layout cannot hide a merge.
11. As a user with no link, I want today's branch-match behavior unchanged, so threads that already work keep working.
12. As a user, I want linking to work when several PRs share this checkout, so thread A can pin PR 12 and thread B can pin PR 34.
13. As a user, I want a broken link (PR deleted, wrong repo, auth lost) to stay visible as an error, not silently fall back to HEAD-match, so I notice the pin died.
14. As a user, I want Un-settle to still pin the thread active, so a merge I am not done with does not hide the row.
15. As a user, I want live blockers (running session, approval, queued turn) to keep the thread active even if the linked PR already merged, matching today's settle rules.
16. As a user, I do not want creating a PR from the toolbar to auto-link, so a stacked/GitButler flow cannot pin the wrong PR by accident.
17. As a user, I want the same link/unlink on web, desktop, and mobile (menu + inspector), so remote clients can pin too.
18. As a user, I want command palette and the thread action menu to both offer Link / Unlink pull request, so I am not stuck in one entry point.
19. As a user viewing a PR's action menu (the one with Refresh / Ask a question / Explain this PR / Fix findings in this thread), I want a "Link PR to this thread" action just below "Fix findings in this thread", so I can pin the thread from the PR side, not only from the thread side.
20. As a maintainer, I want the link stored as a domain fact on the thread, so a restart or another client sees the same pin.

## Implementation Decisions

**One stored identity, fallback auto.** Add an optional linked change-request on the thread (provider + number + url is enough; title/state are projection/cache). Commands: link and unlink (either dedicated commands or `thread.meta.update` fields — pick the existing meta-update style if it stays small, dedicated commands if validation is PR-specific). One PR per thread. Re-linking replaces. Unlink sets it to absent.

**Settle seam is existing `effectiveSettled`.** Do not persist `thread.settle` when GitHub merges. Do not add a settle reactor. Resolve the linked PR's current state and pass it as `changeRequestState`. Unlinked threads keep `resolveDisplayedThreadPr` / HEAD-branch match. The closed/merged/open rules and `sidebarAutoSettleOnMerge` do not change.

Prototype of the decision (current classifier; keep it):

```
changeRequestAutoSettles(state, autoSettleOnMerge) =
  state === "closed" || (state === "merged" && autoSettleOnMerge)

effectiveSettled: blockers first, then settledOverride, then
changeRequestAutoSettles(changeRequestState), then inactivity
(open PR blocks inactivity)
```

**Resolve by identity, not HEAD.** Use the existing `git.resolvePullRequest` path (URL / `#n` / number against the project's repo). Refresh state on the same cadence as today's VCS remote status, but keyed by the stored identity so GitButler HEAD cannot swap in a sibling PR. Do not require `status.refName === thread.branch`.

**Broken link.** If resolve fails, show the stored URL/number as stale/error and treat `changeRequestState` as unknown — no auto-settle from it, no fallback to HEAD-match until the user unlinks. Unknown is not "open" (would block inactivity forever) and not "merged".

**No GitButler product work.** The stored link is what makes GitButler workspaces usable. Do not parse virtual branches or call `but`.

**Entry points.** Link: the right panel's Pull request card (clickable with no PR on the branch, opening the picker rather than sitting disabled), thread action menu, command palette, thread inspector / PR empty state ("This thread has no pull request linked"), mobile equivalent, and the PR action menu — a "Link PR to this thread" item directly below "Fix findings in this thread" (with "Unlink PR from this thread" in its place when this thread already links this PR). Accept the same reference strings `git.resolvePullRequest` already accepts. Unlink next to the badge and in the same menus. Pull requests page may offer "Link to thread…" later; not required if the thread menu can pick from open PRs.

**Auto-create PR does not write the link.** The user can link afterwards. If that feels tedious after v1, a follow-up can opt-in auto-link; it is not this spec.

**Surfaces.** Web + desktop (same UI). Mobile: badge, settle classification, link/unlink in the thread inspector. Contracts change so every client sees the stored identity.

## Testing Decisions

- Tests assert: link persists on the thread; unlink clears it; `effectiveSettled` uses linked state when present and HEAD-match when absent; merged + setting on ⇒ settled; closed ⇒ settled; open ⇒ not inactivity-settled; local `refName !== thread.branch` does not drop a linked PR; two threads in one cwd can hold two different PRs; resolve failure does not adopt a different PR.
- Prefer existing seams: `threadSettled` unit tests, `use-thread-pr` / `resolveDisplayedThreadPr` logic tests, orchestration engine tests for the new command/event, `git.resolvePullRequest` already has GitManager coverage — reuse it, don't mock GitHub in the classifier.
- No sleeps. Wait on receipts if a server refresh is involved.

## Out of Scope

- GitButler integration (`but` CLI, virtual branches, stacked-lane UI).
- Multiple PRs per thread.
- Persisting `thread.settle` from a merge (keep client classification).
- Auto-link on `create_pr`.
- Changing how the Pull requests page lists reviews.
- Linking across repositories that are not this project's git identity.

## Further Notes

- **Upstream landed this on 2026-08-24** in `feat: link pull requests to threads (#8160)`: `linkedPullRequest` on the thread (`projectId` / `repository` / `number` / `url`, migration 042), set through `thread.meta.update`, resolved by `useLinkedThreadPullRequest`, feeding `resolveDisplayedThreadPr` on web, mobile, and the settle classification. Do not re-implement the store, the badge, or the settle seam — from the 2026-08-25 port on, the fork drops its own version of this commit and rebases on upstream's.
- What the fork still carries on top: the "Link PR to this thread" / "Unlink" entry in the PR action menu (`PullRequestDetailPanel`), the `useThreadPullRequestLinkActions` hook and `readEnvironmentSupportsPullRequestLink` capability read the panel and the draft route need, the stack rail's use of the resolved link, and the right panel's link picker (below). Upstream's shape has no `provider` / `title` / branch fields on the link — build the identity from `detail.projectId` plus the reference's repository.
- **Right panel link picker (fork, 2026-08-31).** The right panel's Pull request card used to sit disabled with "No pull request on this branch yet." — the exact dead end a GitButler workspace lands in. It now stays clickable and opens `LinkThreadPullRequestDialog` (a command-palette-shaped picker over the project's open PRs, plus a pasted URL / `#123` resolved through `git.resolvePullRequest` before it is stored). `RightPanelTabs` takes `pullRequestAction: "open" | "link"` so the card and the add-surface menu say which of the two they do; matching logic and tests live in `linkThreadPullRequest.logic.ts`. This covers user story 2 (pick from open PRs) from the panel; the thread action menu and command palette entries are still missing.
- Still missing upstream, if it ever matters again: link from the thread action menu and the command palette. The picker over open PRs now exists in the fork, from the right panel.
- Weekly application: rebase last week's commit if any; otherwise implement from this spec. No dice original.
- The GitButler setup that motivated this: one workspace at `~/delta`, local branch owned by GitButler, several opened PRs from that workspace. If a test needs a fixture, that is the picture — not a real `but` binary.
- Checkout-PR-into-thread (`git.preparePullRequestThread`) is a different flow (sets branch/worktree). It may *offer* to link after checkout, but it must not be the only way to pin a PR, and it must not imply a worktree.
