# GitHub stacked PRs — show the stack in the thread list, enter it where a thread is missing

Status: ready-for-agent
Short: Stacked PRs

Today threads whose PRs form a GitHub stack (each PR based on the previous one's head branch, the normal GitButler workflow) render as unrelated sidebar rows in recency order. This spec groups them: threads whose open PRs chain via base/head refs collapse into one stack group on a vertical rail, top of stack first, with stack PRs that have no thread shown as slim ghost rows. Clicking a ghost opens a new draft thread that links to that PR on promotion. Grouping and ordering are client-side; finding a chain neighbour needs one small server-side addition, a head-ref filter on the pull-request listing. Re-applied each week; no dice reference.

## Problem Statement

I run stacked PRs out of a GitButler workspace: one checkout, several open PRs, each based on the previous. In T3 Code the threads driving those PRs are scattered through the sidebar by recency — in a list of five threads I cannot see that #25448 sits on #25356 sits on #25312, which one is the base, or that a PR in the middle has no thread at all. When I want to work on that missing PR I have to create a thread by hand and link the PR manually. Settling a thread makes it worse: the PR it drove disappears from the chain entirely, so a stack loses its base the moment I am done reviewing it.

## Solution

Derive stacks client-side from data the sidebar already has: every thread row resolves a displayed PR (linked, branch-matched, or retained snapshot) that carries `baseRef`/`headRef`. When ≥2 displayed PRs in one project chain (one's `baseRef` equals another's `headRef`), render those threads as one stack group: a small "Stack · N PRs" header, a vertical rail at the row content inset, member cards in stack order (top of stack first, base last), a tick per entry. For chain positions with no card — the PR never had a thread, or the thread that drove it has settled — ask the host for the PR whose head ref is the dangling base ref and render a slim ghost row, PR number and title aligned with card content, tagged `no thread` or `settled`, holding its true position on the rail. Clicking a ghost opens a new draft thread for that project with the PR stored as a pending link; when the draft promotes to a real thread, the existing manual-PR-link command attaches it.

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
12. As a maintainer, I want stack derivation to be pure client logic over data the sidebar holds, so ordering and grouping never depend on the server.
13. As a user, I want a PR whose thread I have settled to stay in the rail as a ghost, so settling means "done for now" rather than "hide this step of the stack".
14. As a user, I want to click that ghost and start a fresh session on the PR, so picking a settled review back up is the same one click as entering the stack anywhere else.
15. As a user with a stack in a busy repository, I want the neighbour found however many other PRs were opened since, so a monorepo behaves like a quiet repo.

## Implementation Decisions

**Derivation is pure and client-side.** A new logic module (`apps/web/src/components/Sidebar.stacks.ts` or similar) takes the per-thread displayed PRs (`Map<threadKey, ThreadPr>` — `ThreadPr` already carries `baseRef`/`headRef` on all three resolution paths of `resolveDisplayedThreadPr`) plus optional open-PR list entries, and returns stack groups: ordered entries of `{ pos, pr, threadKey | null }`. Chain rule: PR A sits on PR B when `A.baseRef === B.headRef`, same project. A group exists when ≥2 chained PRs are displayed by threads. Threads lift their displayed PR to the Sidebar the same way they already lift change-request snapshots (`onChangeRequestSnapshot` / row write-back); extend that mechanism rather than adding per-row subscriptions at the top.

**Ghosts are found by asking for the branch, not by reading a listing.** A listing deep enough to happen to contain a chain neighbour does not exist at sidebar scale: in `KosyanMedia/delta` a 30-row open-PR read covers #25696–#25739, while the stack under test is #25666–#25668, roughly fifty open PRs down. So the sidebar asks each host the exact question instead — for every chain member whose base ref nothing known supplies, one read for the PR whose _head_ ref is that branch (`stackHeadRefLookups`). Answers feed the next round, so a chain resolves a step at a time and stops when nothing dangles; capped at 4 lookups per project per round and 12 accumulated rows per project, which bounds a host that answers unnarrowed. List entries use `headBranch`/`baseBranch`; normalize to `headRef`/`baseRef` in the logic module and match rows to thread PRs by `number`, not branch names.

**Rendering follows the validated prototype.** Group header: layers icon + "Stack · N PRs", 11px secondary label. Rail: 1px `bg-border` vertical line at `var(--sidebar-row-content-inset)`, member column `pl-2`. Thread entries: the ordinary `SidebarThreadRow` card with a compact left inset and a horizontal tick to the rail at the card's visual center. Ghost entries: slim (h-7) row, PR number in the same open-change-request green the cards wear rather than a lighter step of it (a different green read as a different kind of row), truncated title, right-aligned `no thread` or `settled` tag, content left-aligned with card content, tick to the rail at mid-height, hover surface like other rows. Count appears only in the header. No per-row m/n chips, no "base" annotation, no animation.

**Placement.** The stack group renders in the active section at the position of its most recent member thread; member threads are removed from their individual positions. Pinned and snoozed threads keep their own sections: their PRs count as chain evidence, and the rail skips those positions rather than duplicating a row that is visible elsewhere.

**Settling leaves a ghost, not a hole.** A settled thread's PR renders as an ordinary ghost, tagged `settled` rather than `no thread` where the sidebar knows which thread drove it, and clicking it starts a fresh session the same way. This is the difference between the two ways a position can lack a card: a pinned or snoozed thread is one click away in its own section, while a settled one is finished — the PR is still a step of the stack and still worth re-entering.

**A group is worth drawing when two positions have been worked.** The floor is two entries backed by a thread, live or settled — not two _active_ threads. An active-thread floor put a cliff in the middle of ordinary use: settling one of a two-PR stack dissolved the group and left the survivor as a lone row with no way back to its base. The floor still exists to stop a single thread from sprouting a rail of whatever open PRs happen to share its base ref.

**Ghost click → draft with pending link.** Add optional `linkedPullRequest: ThreadLinkedPullRequest | null` to the draft session state in `composerDraftStore.ts` and thread it through `useNewThreadHandler` options. On draft promotion (the seam where the pre-minted `threadId` becomes a real server thread), call `linkPullRequest(threadRef, link)` from `useThreadPullRequestLinkActions`, gated on `readEnvironmentSupportsPullRequestLink`. This reuses `thread.meta.update`; no new command, no bootstrap-contract change. Build the `ThreadLinkedPullRequest` literal from the list entry (provider, number, url, title, headBranch, baseBranch) the same way `PullRequestDetailPanel` does.

**One server addition: a head-ref filter.** `PullRequestListFilters` gains `headRef`, one source branch as each host's own head-branch filter reads it. GitHub applies it as a `head:` search qualifier (covering both the per-repository and the cross-repository search paths), as `gh pr list --head` on the search-free fallback, and as a local match on the decoded row so an old `gh` that ignores the flag cannot widen the answer. GitLab, Bitbucket and Azure ignore `filters` wholesale today and answer unnarrowed, which stays safe here because the sidebar chains rows by ref equality — a wide answer yields no ghost rather than a wrong one — but it does mean deep-chain discovery is GitHub-only until those adapters grow the filter.

Note the trap that made the first attempt a silent no-op: `PullRequestService` serializes filters **positionally** into its list-cache key, and rebuilds the input from that tuple on a miss. A filter field with no slot collides every distinct value onto one key _and_ is stripped before the provider ever sees it. Any field added to `PullRequestListFilters` must be added to both halves of that round-trip (`filtersOfKey` and the key builder).

No new RPC, no GitButler (`but`) integration, no stack mutation (reorder/restack/merge) — display and entry only.

**Surfaces.** Web and desktop (same UI) in v1. Mobile renders threads ungrouped and unchanged; grouping logic lives in web components for now — move it to `client-runtime` only when mobile picks it up. Reverse state: a stack dissolves when its PRs merge or close, or when fewer than two positions are left with a thread behind them; settling alone does not dissolve it. No user-facing toggle in v1.

## Testing Decisions

- Pure logic tests for the stack module: chain building from displayed PRs; two independent chains yield two groups; a single displayed PR yields no group; ghost insertion at correct positions; `headBranch`/`baseBranch` normalization; matching by number when a snapshot's branch is stale; ordering top-of-stack first; groups keyed stably so React keys do not churn.
- Lookup tests: only base refs nothing known supplies are asked for; an answer retires the ref it supplied; the per-project cap holds.
- Settling tests: a settled thread's PR ghosts rather than vanishing; a pinned or snoozed thread's PR is skipped instead; a two-PR stack stays drawn after one of its threads settles.
- Server tests: the head ref reaches GitHub as a qualifier and as the fallback's own flag; two listings differing only in head ref are two cache entries and two host reads — that one fails without the key slot, which is the whole point of writing it.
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
- The head-ref read no longer shares a cache entry with `LinkPullRequestDialog`; that shape was only ever a way to avoid a second read, and it cannot answer the question the rail actually asks.
- A ghost's `settled` tag depends on the sidebar knowing which thread drove that PR, which today means the settled row has rendered at least once in the session. Without it the row still appears and still clicks through, tagged `no thread`. Resolving settled threads' PRs above the list would fix the tag at the cost of a query per settled linked thread — not worth it until the tag misleads someone.
