# GitHub stacked PRs — show the stack in the thread list, enter it where a thread is missing

Status: ready-for-agent
Short: Stacked PRs

Today threads whose PRs form a GitHub stack (each PR based on the previous one's head branch, the normal GitButler workflow) render as unrelated sidebar rows in recency order. This spec groups them: threads whose open PRs chain via base/head refs collapse into one stack group on a vertical rail, top of stack first, with stack PRs that have no thread shown as slim ghost rows. Clicking a ghost opens a new draft thread that links to that PR on promotion. Client-side only; no contracts or server changes. Re-applied each week; no dice reference.

## Problem Statement

I run stacked PRs out of a GitButler workspace: one checkout, several open PRs, each based on the previous. In T3 Code the threads driving those PRs are scattered through the sidebar by recency — in a list of five threads I cannot see that #25448 sits on #25356 sits on #25312, which one is the base, or that a PR in the middle has no thread at all. When I want to work on that missing PR I have to create a thread by hand and link the PR manually.

## Solution

Derive stacks client-side from data the sidebar already has: every thread row resolves a displayed PR (linked, branch-matched, or retained snapshot) that carries `baseRef`/`headRef`. When ≥2 displayed PRs in one project chain (one's `baseRef` equals another's `headRef`), render those threads as one stack group: a small "Stack · N PRs" header, a vertical rail at the row content inset, member cards in stack order (top of stack first, base last), a tick per entry. For chain positions whose PR has no thread, fetch the project's open-PR list (same cached query the link dialog uses) and render a slim ghost row — PR number and title aligned with card content, "no thread" tag — holding its true position on the rail. Clicking a ghost opens a new draft thread for that project with the PR stored as a pending link; when the draft promotes to a real thread, the existing manual-PR-link command attaches it.

The prototype that settled the visual design (variant A of seven explored) lived at `apps/web/src/components/SidebarStackPrototype.tsx`; the winning representation is described above and the losing ones (inline chips on recency-ordered rows, stack-as-collapsible-entity, dot nodes, collapsed gaps, numbered nodes) are recorded here as rejected.

## User Stories

1. As a user, I want threads whose PRs form a stack to appear as one visual group in the sidebar, so I can see the stack instead of reconstructing it from PR numbers.
2. As a user, I want the group ordered by stack position, top of stack first and base last, so merge order is visible at a glance.
3. As a user, I want the stack size stated once in the group header ("Stack · N PRs") and nowhere else, so the count does not repeat on every row.
4. As a user, I want a stack PR that has no thread to appear as a slim ghost row in its true position, so the rail never lies about adjacency or completeness.
5. As a user, I want to click a ghost row and get a new thread with that PR attached, so entering the stack mid-way is one click.
6. As a user, I want that click to open a draft (composer, nothing sent), so a misclick costs nothing and no junk thread is created.
7. As a user, I want the PR link applied automatically when I send the first message, so the new thread settles on merge like a hand-linked one.
8. As a user, I want threads not in any stack to render exactly as today, so the feature is invisible until I actually stack PRs.
9. As a user, I want stacks scoped to the active/pinned card sections, so settled and snoozed shelves stay flat and compact.
10. As a user, I want stack membership to update live as PRs open, merge, or re-target, on the same cadence the sidebar already refreshes PR state.
11. As a user with two independent stacks in one project, I want two separate groups, so unrelated chains do not merge visually.
12. As a maintainer, I want stack derivation to be pure client logic over already-fetched data, so orchestration and contracts stay untouched.

## Implementation Decisions

**Derivation is pure and client-side.** A new logic module (`apps/web/src/components/Sidebar.stacks.ts` or similar) takes the per-thread displayed PRs (`Map<threadKey, ThreadPr>` — `ThreadPr` already carries `baseRef`/`headRef` on all three resolution paths of `resolveDisplayedThreadPr`) plus optional open-PR list entries, and returns stack groups: ordered entries of `{ pos, pr, threadKey | null }`. Chain rule: PR A sits on PR B when `A.baseRef === B.headRef`, same project. A group exists when ≥2 chained PRs are displayed by threads. Threads lift their displayed PR to the Sidebar the same way they already lift change-request snapshots (`onChangeRequestSnapshot` / row write-back); extend that mechanism rather than adding per-row subscriptions at the top.

**Ghosts come from the open-PR list, fetched lazily.** Only when a project has a detected chain does the sidebar read the open-PR list for that project, with a byte-identical input to `LinkPullRequestDialog`'s — `{ state: "open", projectId, limit: 30 }` — so the sidebar, the dialog, and the PR page share one atom-family entry and one 30s server cache. Do not add fields or reorder keys; the family key is `JSON.stringify`. List entries use `headBranch`/`baseBranch`; normalize to `headRef`/`baseRef` in the logic module and match list rows to thread PRs by `number`, not branch names.

**Rendering follows the validated prototype.** Group header: layers icon + "Stack · N PRs", 11px secondary label. Rail: 1px `bg-border` vertical line at `var(--sidebar-row-content-inset)`, member column `pl-2`. Thread entries: the ordinary `SidebarThreadRow` card with a compact left inset and a horizontal tick to the rail at the card's visual center. Ghost entries: slim (h-7) row, PR number in the muted PR green, truncated title, right-aligned "no thread" tag, content left-aligned with card content, tick to the rail at mid-height, hover surface like other rows. Count appears only in the header. No per-row m/n chips, no "base" annotation, no animation.

**Placement.** The stack group renders in the active section at the position of its most recent member thread; member threads are removed from their individual positions. Pinned threads stay pinned (a pinned member renders in the pinned block as today and also counts for chain detection but is not duplicated into the group; the group shows a ghost-like reference or simply omits it — pick omission if the reference adds complexity). Settled/snoozed threads never join groups; their PRs may still count as chain evidence.

**Ghost click → draft with pending link.** Add optional `linkedPullRequest: ThreadLinkedPullRequest | null` to the draft session state in `composerDraftStore.ts` and thread it through `useNewThreadHandler` options. On draft promotion (the seam where the pre-minted `threadId` becomes a real server thread), call `linkPullRequest(threadRef, link)` from `useThreadPullRequestLinkActions`, gated on `readEnvironmentSupportsPullRequestLink`. This reuses `thread.meta.update`; no new command, no bootstrap-contract change. Build the `ThreadLinkedPullRequest` literal from the list entry (provider, number, url, title, headBranch, baseBranch) the same way `PullRequestDetailPanel` does.

**No server work.** No contracts change, no new RPC, no GitButler (`but`) integration, no stack mutation (reorder/restack/merge) — display and entry only.

**Surfaces.** Web and desktop (same UI) in v1. Mobile renders threads ungrouped and unchanged; grouping logic lives in web components for now — move it to `client-runtime` only when mobile picks it up. Reverse state: a stack dissolves automatically when PRs merge/close or threads settle (group of 1 thread renders as a plain row); no user-facing toggle in v1.

## Testing Decisions

- Pure logic tests for the stack module: chain building from displayed PRs; two independent chains yield two groups; a single displayed PR yields no group; ghost insertion from list entries at correct positions; `headBranch`/`baseBranch` normalization; matching by number when a snapshot's branch is stale; ordering top-of-stack first; groups keyed stably so React keys do not churn.
- Draft-link tests: pending `linkedPullRequest` survives in draft session state; promotion applies the link exactly once; promotion without capability does not call the command.
- No sleeps; the logic is synchronous and the link call is awaited on the existing command seam.
- One integrated pass in the real web client upon request, per repo verification rules.

## Out of Scope

- Stack mutation: reordering, rebasing, restacking, merging the stack (see `merge-stack` skill — CLI concern).
- Server-side stack topology, new contracts, or persistence of stack membership.
- GitButler CLI integration or virtual-branch parsing.
- Mobile grouping UI.
- Stacks across different projects or repositories.
- Representing closed/merged PRs inside a group (they simply drop out).

## Further Notes

- Weekly application: rebase last week's commit if any; otherwise implement from this spec. No dice original.
- The motivating picture: one GitButler workspace, threads for PRs #25448 → (#25390, no thread) → #25356 → #25312, plus unrelated threads from the same project interleaved by recency. A fixture should look like that.
- The prototype explored, and this spec rejects: per-row `m/n` position chips (count belongs to the header alone); a "#base" annotation in the header; hiding threadless PRs behind a "+1" expander (rail must not lie about adjacency); the stack as a collapsible single entity; recency-ordered rows with stack chips only.
- Depends on manual-pr-link (order 4) for `linkedPullRequest`, `useThreadPullRequestLinkActions`, and the link dialog's query shape.
