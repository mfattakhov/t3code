import { describe, expect, it } from "vite-plus/test";
import {
  planActiveThreadsWithStacks,
  sidebarStackProjectKey,
  stackHeadRefLookups,
  type SidebarStackPrBacking,
  type SidebarStackPullRequest,
} from "./Sidebar.stacks";

interface TestThread {
  environmentId: string;
  projectId: string;
  id: string;
}

const thread = (id: string, projectId = "p1"): TestThread => ({
  environmentId: "env1",
  projectId,
  id,
});
const keyOf = (t: TestThread) => `${t.environmentId}:${t.id}`;

const pr = (
  number: number,
  headRef: string,
  baseRef: string,
  overrides?: Partial<SidebarStackPullRequest>,
): SidebarStackPullRequest => ({
  number,
  title: `PR ${number}`,
  url: `https://example.com/pull/${number}`,
  headRef,
  baseRef,
  ...overrides,
});

const projectKey = sidebarStackProjectKey({ environmentId: "env1", projectId: "p1" });

// The motivating fixture: a GitButler workspace with the stack
// #25448 → #25390 (no thread) → #25356 → #25312, plus unrelated threads.
const top = pr(25448, "feat/configs", "feat/tour-codes");
const ghost = pr(25390, "feat/tour-codes", "feat/units");
const mid = pr(25356, "feat/units", "feat/base");
const base = pr(25312, "feat/base", "main");
const unrelated = pr(25366, "feat/passthrough", "main");

const tTop = thread("t-25448");
const tWork = thread("t-work");
const tUnrelated = thread("t-25366");
const tMid = thread("t-25356");
const tBase = thread("t-25312");
const activeThreads = [tTop, tWork, tUnrelated, tMid, tBase];

const displayed = new Map([
  [keyOf(tTop), top],
  [keyOf(tUnrelated), unrelated],
  [keyOf(tMid), mid],
  [keyOf(tBase), base],
]);

const backingOf = (entries: ReadonlyArray<readonly [number, SidebarStackPrBacking]>) =>
  new Map([[projectKey, new Map(entries)]]);

describe("stackHeadRefLookups", () => {
  const lookups = (found: readonly SidebarStackPullRequest[] = []) =>
    stackHeadRefLookups({
      activeThreads: [tTop, tWork, tUnrelated, tMid, tBase],
      threadKeyOf: keyOf,
      displayedOpenPrByThreadKey: displayed,
      foundPrsByProjectKey: new Map([[projectKey, found]]),
    });

  it("asks only for base refs nothing known already sits under", () => {
    // #25448 sits on feat/tour-codes, which nothing known supplies, so it is
    // asked for. #25356 sits on feat/base, which #25312's own head supplies —
    // that link is already drawn and costs no read.
    expect(lookups().map((lookup) => lookup.headRef)).toEqual(["feat/tour-codes", "main"]);
  });

  it("stops asking for a ref once an answer supplies it", () => {
    // #25390 answers feat/tour-codes and sits on feat/units, which #25356
    // already supplies — so the chain is closed and only the trunk dangles.
    expect(lookups([ghost]).map((lookup) => lookup.headRef)).toEqual(["main"]);
  });

  it("carries the project ref and skips projects with no open-PR thread", () => {
    const refs = stackHeadRefLookups({
      activeThreads: [tWork],
      threadKeyOf: keyOf,
      displayedOpenPrByThreadKey: displayed,
      foundPrsByProjectKey: new Map(),
    });
    expect(refs).toEqual([]);

    const single = stackHeadRefLookups({
      activeThreads: [tTop],
      threadKeyOf: keyOf,
      displayedOpenPrByThreadKey: new Map([[keyOf(tTop), top]]),
      foundPrsByProjectKey: new Map(),
    });
    expect(single).toEqual([
      { environmentId: "env1", projectId: "p1", headRef: "feat/tour-codes" },
    ]);
  });

  it("caps the reads one project can cost", () => {
    expect(lookups().length).toBe(2);
    expect(
      stackHeadRefLookups({
        activeThreads: [tTop, tWork, tUnrelated, tMid, tBase],
        threadKeyOf: keyOf,
        displayedOpenPrByThreadKey: displayed,
        foundPrsByProjectKey: new Map(),
        maxPerProject: 1,
      }),
    ).toHaveLength(1);
  });
});

describe("planActiveThreadsWithStacks", () => {
  const plan = (options?: {
    openPrs?: readonly SidebarStackPullRequest[];
    backing?: ReadonlyArray<readonly [number, SidebarStackPrBacking]>;
    threads?: readonly TestThread[];
    displayedPrs?: ReadonlyMap<string, SidebarStackPullRequest>;
  }) =>
    planActiveThreadsWithStacks({
      activeThreads: options?.threads ?? activeThreads,
      threadKeyOf: keyOf,
      displayedOpenPrByThreadKey: options?.displayedPrs ?? displayed,
      openPrsByProjectKey: new Map([[projectKey, options?.openPrs ?? []]]),
      threadBackingByProjectKey: backingOf(options?.backing ?? []),
    });

  it("groups directly chained threads into one stack, top of stack first", () => {
    // No open-PR list fetched: #25448's base (#25390) is unknown, so it stays
    // a plain row and only the directly linked 25356→25312 pair groups,
    // anchored at its most recent member.
    const items = plan();
    expect(items.map((item) => item.kind)).toEqual(["thread", "thread", "thread", "stack"]);
    const stack = items[3];
    if (stack?.kind !== "stack") throw new Error("expected stack");
    expect(stack.group.anchor).toBe(tMid);
    expect(stack.group.entries.map((entry) => entry.pr.number)).toEqual([25356, 25312]);
  });

  it("inserts ghosts from the open-PR list at their true position", () => {
    const items = plan({ openPrs: [ghost, unrelated] });
    const stack = items.find((item) => item.kind === "stack");
    if (stack?.kind !== "stack") throw new Error("expected stack");
    expect(stack.group.entries.map((entry) => entry.pr.number)).toEqual([
      25448, 25390, 25356, 25312,
    ]);
    expect(stack.group.entries.map((entry) => entry.thread?.id ?? null)).toEqual([
      "t-25448",
      null,
      "t-25356",
      "t-25312",
    ]);
    // The unrelated open PR joins no chain and creates no ghost-only group.
    expect(items.filter((item) => item.kind === "stack")).toHaveLength(1);
  });

  it("keeps non-member threads in their original order", () => {
    const items = plan({ openPrs: [ghost] });
    const threadIds = items.flatMap((item) => (item.kind === "thread" ? [item.thread.id] : []));
    expect(threadIds).toEqual(["t-work", "t-25366"]);
  });

  it("omits PRs a pinned or snoozed thread drives instead of ghosting them", () => {
    const items = plan({ openPrs: [ghost], backing: [[25390, "held"]] });
    const stack = items.find((item) => item.kind === "stack");
    if (stack?.kind !== "stack") throw new Error("expected stack");
    expect(stack.group.entries.map((entry) => entry.pr.number)).toEqual([25448, 25356, 25312]);
  });

  it("ghosts a PR whose thread has settled, and marks the row as settled", () => {
    const items = plan({ openPrs: [ghost], backing: [[25390, "settled"]] });
    const stack = items.find((item) => item.kind === "stack");
    if (stack?.kind !== "stack") throw new Error("expected stack");
    expect(stack.group.entries.map((entry) => entry.pr.number)).toEqual([
      25448, 25390, 25356, 25312,
    ]);
    expect(stack.group.entries.map((entry) => entry.settled)).toEqual([false, true, false, false]);
  });

  it("keeps a two-PR stack drawn after one of its threads settles", () => {
    // The motivating regression: settling the base thread used to drop the
    // group entirely, leaving the top PR as a lone row with no way back.
    const items = plan({
      threads: [tMid, tWork],
      displayedPrs: new Map([[keyOf(tMid), mid]]),
      openPrs: [base],
      backing: [[base.number, "settled"]],
    });
    const stack = items.find((item) => item.kind === "stack");
    if (stack?.kind !== "stack") throw new Error("expected stack");
    expect(stack.group.entries.map((entry) => [entry.pr.number, entry.thread?.id ?? null])).toEqual(
      [
        [25356, "t-25356"],
        [25312, null],
      ],
    );
  });

  it("yields two groups for two independent chains", () => {
    const otherTop = pr(30, "feat/x2", "feat/x1");
    const otherBase = pr(29, "feat/x1", "main");
    const tOtherTop = thread("t-30");
    const tOtherBase = thread("t-29");
    const items = plan({
      threads: [...activeThreads, tOtherTop, tOtherBase],
      displayedPrs: new Map([
        ...displayed,
        [keyOf(tOtherTop), otherTop],
        [keyOf(tOtherBase), otherBase],
      ]),
    });
    expect(items.filter((item) => item.kind === "stack")).toHaveLength(2);
  });

  it("requires two worked PRs per group: a lone thread grows no rail of ghosts", () => {
    const items = plan({
      threads: [tTop, tWork],
      displayedPrs: new Map([[keyOf(tTop), top]]),
      openPrs: [ghost, mid, base],
    });
    expect(items.every((item) => item.kind === "thread")).toBe(true);
  });

  it("survives ref cycles without hanging or throwing", () => {
    const cycleA = pr(1, "a", "b");
    const cycleB = pr(2, "b", "a");
    const tA = thread("t-1");
    const tB = thread("t-2");
    const items = plan({
      threads: [tA, tB],
      displayedPrs: new Map([
        [keyOf(tA), cycleA],
        [keyOf(tB), cycleB],
      ]),
    });
    const stack = items.find((item) => item.kind === "stack");
    if (stack?.kind !== "stack") throw new Error("expected stack");
    expect(stack.group.entries).toHaveLength(2);
  });

  it("does not group threads across projects", () => {
    const tOther = thread("t-other", "p2");
    const items = planActiveThreadsWithStacks({
      activeThreads: [tTop, tOther],
      threadKeyOf: keyOf,
      displayedOpenPrByThreadKey: new Map([
        [keyOf(tTop), top],
        [keyOf(tOther), pr(99, "feat/tour-codes", "main")],
      ]),
      openPrsByProjectKey: new Map(),
      threadBackingByProjectKey: new Map(),
    });
    expect(items.every((item) => item.kind === "thread")).toBe(true);
  });
});
