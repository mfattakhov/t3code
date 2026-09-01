import type { ThreadLinkedPullRequest } from "@t3tools/contracts";

/**
 * Pure derivation of pull-request stacks for the sidebar's active section.
 *
 * A stack is a chain of open PRs in one project where each PR's base ref is
 * another's head ref (the GitButler / stacked-PR workflow). Threads whose
 * displayed PRs chain render as one group; chain positions no active thread
 * drives render as slim ghost entries inside the group, whether they never had
 * a thread or their thread has settled. Everything here works on data the
 * sidebar already holds — no requests, no effects.
 */

export interface SidebarStackPullRequest {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly headRef: string;
  readonly baseRef: string;
  /** Prebuilt link payload for "open a thread on this PR". Present on
      open-list entries (ghost candidates); thread-backed PRs don't need it. */
  readonly link?: ThreadLinkedPullRequest;
}

interface StackThreadShape {
  readonly environmentId: string;
  readonly projectId: string;
  readonly id: string;
}

/** Why a chain position carries no card in the active section. */
export type SidebarStackPrBacking =
  /** A settled thread drove it. The chain still shows the position as a ghost:
      settling means "done with it for now", not "never offer it again". */
  | "settled"
  /** A pinned or snoozed thread drives it. That section renders the thread, so
      the rail skips the position entirely. */
  | "held";

export interface SidebarStackEntry<T extends StackThreadShape> {
  readonly pr: SidebarStackPullRequest;
  /** null = ghost: no thread in the active section drives this PR. */
  readonly thread: T | null;
  /** Ghosts only: a settled thread drove this PR, so the row says so instead
      of claiming the PR was never worked. */
  readonly settled: boolean;
}

export interface SidebarStackGroupModel<T extends StackThreadShape> {
  readonly key: string;
  /** The group's most recent member thread; carries the scoped project ref
      for actions (ghost click) without the module knowing branded types. */
  readonly anchor: T;
  /** Top of stack first, base last. */
  readonly entries: readonly SidebarStackEntry<T>[];
}

export type SidebarActiveListItem<T extends StackThreadShape> =
  | { readonly kind: "thread"; readonly thread: T }
  | { readonly kind: "stack"; readonly group: SidebarStackGroupModel<T> };

export function sidebarStackProjectKey(ref: {
  readonly environmentId: string;
  readonly projectId: string;
}): string {
  return `${ref.environmentId}:${ref.projectId}`;
}

/**
 * The head refs worth asking a host about, per project: the base ref of every chain member the
 * sidebar already knows that nothing it knows already sits under. Asking for a branch by name
 * costs one row, where finding the same change request in a listing costs however deep it
 * happens to sit — on a busy repository, deeper than any listing a sidebar should read.
 *
 * Answers feed back in through `foundPrsByProjectKey`, so a chain resolves a step per round and
 * stops as soon as nothing dangles. Sorted for stable query keys, and capped per project so a
 * repository whose refs disagree costs a bounded number of reads.
 */
export function stackHeadRefLookups<T extends StackThreadShape>(input: {
  readonly activeThreads: readonly T[];
  readonly threadKeyOf: (thread: T) => string;
  readonly displayedOpenPrByThreadKey: ReadonlyMap<string, SidebarStackPullRequest>;
  /** What earlier rounds turned up, per project key. */
  readonly foundPrsByProjectKey: ReadonlyMap<string, readonly SidebarStackPullRequest[]>;
  readonly maxPerProject?: number;
}): Array<{
  environmentId: T["environmentId"];
  projectId: T["projectId"];
  headRef: string;
}> {
  const byProject = new Map<string, { thread: T; prs: SidebarStackPullRequest[] }>();
  for (const thread of input.activeThreads) {
    const pr = input.displayedOpenPrByThreadKey.get(input.threadKeyOf(thread));
    if (pr === undefined) continue;
    const projectKey = sidebarStackProjectKey(thread);
    const existing = byProject.get(projectKey);
    if (existing) existing.prs.push(pr);
    else byProject.set(projectKey, { thread, prs: [pr] });
  }

  const lookups: Array<{
    environmentId: T["environmentId"];
    projectId: T["projectId"];
    headRef: string;
  }> = [];
  for (const [projectKey, project] of [...byProject.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const known = [...project.prs, ...(input.foundPrsByProjectKey.get(projectKey) ?? [])];
    const headRefs = new Set(known.map((pr) => pr.headRef));
    const dangling = [...new Set(known.map((pr) => pr.baseRef))]
      .filter((baseRef) => !headRefs.has(baseRef))
      .sort();
    for (const headRef of dangling.slice(0, input.maxPerProject ?? 4)) {
      lookups.push({
        environmentId: project.thread.environmentId,
        projectId: project.thread.projectId,
        headRef,
      });
    }
  }
  return lookups;
}

interface StackMember<T extends StackThreadShape> {
  readonly pr: SidebarStackPullRequest;
  readonly thread: T | null;
  readonly threadKey: string | null;
}

export function planActiveThreadsWithStacks<T extends StackThreadShape>(input: {
  readonly activeThreads: readonly T[];
  readonly threadKeyOf: (thread: T) => string;
  /** Each active thread's displayed pull request, open state only. */
  readonly displayedOpenPrByThreadKey: ReadonlyMap<string, SidebarStackPullRequest>;
  /** Open PRs per project key (ghost candidates), from the head-ref lookups. */
  readonly openPrsByProjectKey: ReadonlyMap<string, readonly SidebarStackPullRequest[]>;
  /** How open PRs outside the active section are backed by a visible thread,
      per project key. Decides whether a chain position is skipped or ghosted. */
  readonly threadBackingByProjectKey: ReadonlyMap<
    string,
    ReadonlyMap<number, SidebarStackPrBacking>
  >;
}): Array<SidebarActiveListItem<T>> {
  const nodesByProject = new Map<string, Array<{ thread: T; threadKey: string }>>();
  for (const thread of input.activeThreads) {
    const threadKey = input.threadKeyOf(thread);
    if (!input.displayedOpenPrByThreadKey.has(threadKey)) continue;
    const projectKey = sidebarStackProjectKey(thread);
    const nodes = nodesByProject.get(projectKey);
    if (nodes) nodes.push({ thread, threadKey });
    else nodesByProject.set(projectKey, [{ thread, threadKey }]);
  }

  const groupByAnchorThreadKey = new Map<string, SidebarStackGroupModel<T>>();
  const groupedThreadKeys = new Set<string>();

  for (const [projectKey, nodes] of nodesByProject) {
    // One active thread is enough to reach a chain; whether the chain is worth
    // drawing is decided per component, once its members are known.
    if (nodes.length === 0) continue;
    const backingByNumber = input.threadBackingByProjectKey.get(projectKey);
    // Membership: active threads' PRs win over list entries with the same
    // number, so a slightly stale list can never demote a thread to a ghost.
    const members = new Map<number, StackMember<T>>();
    for (const node of nodes) {
      const pr = input.displayedOpenPrByThreadKey.get(node.threadKey);
      if (pr === undefined || members.has(pr.number)) continue;
      members.set(pr.number, { pr, thread: node.thread, threadKey: node.threadKey });
    }
    for (const pr of input.openPrsByProjectKey.get(projectKey) ?? []) {
      if (members.has(pr.number)) continue;
      members.set(pr.number, { pr, thread: null, threadKey: null });
    }

    // A sits on B when A.baseRef === B.headRef. Duplicate head refs keep the
    // first claimant; a repo in that state has no honest chain to draw.
    const numberByHeadRef = new Map<string, number>();
    for (const member of members.values()) {
      if (!numberByHeadRef.has(member.pr.headRef)) {
        numberByHeadRef.set(member.pr.headRef, member.pr.number);
      }
    }
    const belowOf = (number: number): number | undefined => {
      const member = members.get(number);
      if (member === undefined) return undefined;
      const below = numberByHeadRef.get(member.pr.baseRef);
      return below === number ? undefined : below;
    };

    // Connected components via union-find over PR numbers.
    const parent = new Map<number, number>();
    const find = (start: number): number => {
      let n = start;
      while ((parent.get(n) ?? n) !== n) n = parent.get(n) ?? n;
      parent.set(start, n);
      return n;
    };
    for (const number of members.keys()) parent.set(number, number);
    for (const number of members.keys()) {
      const below = belowOf(number);
      if (below !== undefined) parent.set(find(number), find(below));
    }
    const componentsByRoot = new Map<number, number[]>();
    for (const number of members.keys()) {
      const root = find(number);
      const component = componentsByRoot.get(root);
      if (component) component.push(number);
      else componentsByRoot.set(root, [number]);
    }

    for (const component of componentsByRoot.values()) {
      const threadMembers = component
        .map((number) => members.get(number))
        .filter((member): member is StackMember<T> => member?.thread != null);

      // Depth from the base (0), walking baseRef links; cycles bottom out at 0.
      const depthCache = new Map<number, number>();
      const depthOf = (start: number): number => {
        const cached = depthCache.get(start);
        if (cached !== undefined) return cached;
        const chain: number[] = [];
        const seen = new Set<number>();
        let current: number | undefined = start;
        let base = -1;
        while (current !== undefined) {
          const known = depthCache.get(current);
          if (known !== undefined) {
            base = known;
            break;
          }
          if (seen.has(current)) break;
          seen.add(current);
          chain.push(current);
          current = belowOf(current);
        }
        for (let index = chain.length - 1; index >= 0; index -= 1) {
          base += 1;
          depthCache.set(chain[index] as number, base);
        }
        return depthCache.get(start) ?? 0;
      };

      const entries = component
        .map((number) => members.get(number))
        .filter((member): member is StackMember<T> => member !== undefined)
        .filter(
          (member) => member.thread !== null || backingByNumber?.get(member.pr.number) !== "held",
        )
        .sort((left, right) => {
          const depthDelta = depthOf(right.pr.number) - depthOf(left.pr.number);
          return depthDelta !== 0 ? depthDelta : right.pr.number - left.pr.number;
        })
        .map((member) => ({
          pr: member.pr,
          thread: member.thread,
          settled: member.thread === null && backingByNumber?.get(member.pr.number) === "settled",
        }));
      // A rail is worth drawing once two positions have a thread behind them,
      // live or settled. Without that floor an ordinary thread would sprout a
      // rail of whatever open PRs happen to share its base ref.
      if (entries.filter((entry) => entry.thread !== null || entry.settled).length < 2) continue;

      const componentNumbers = new Set(component);
      const anchorNode = nodes.find((node) => {
        const pr = input.displayedOpenPrByThreadKey.get(node.threadKey);
        return pr !== undefined && componentNumbers.has(pr.number);
      });
      if (anchorNode === undefined) continue;
      for (const member of threadMembers) {
        if (member.threadKey !== null) groupedThreadKeys.add(member.threadKey);
      }
      groupByAnchorThreadKey.set(anchorNode.threadKey, {
        key: `stack:${projectKey}:${Math.min(...component)}`,
        anchor: anchorNode.thread,
        entries,
      });
    }
  }

  const items: Array<SidebarActiveListItem<T>> = [];
  for (const thread of input.activeThreads) {
    const threadKey = input.threadKeyOf(thread);
    const group = groupByAnchorThreadKey.get(threadKey);
    if (group) {
      items.push({ kind: "stack", group });
      continue;
    }
    if (groupedThreadKeys.has(threadKey)) continue;
    items.push({ kind: "thread", thread });
  }
  return items;
}
