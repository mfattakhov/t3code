import { describe, expect, it } from "vite-plus/test";

import {
  filterLinkablePullRequests,
  pullRequestLinkRepository,
} from "./linkThreadPullRequest.logic";

describe("pullRequestLinkRepository", () => {
  it("reads the repository out of a pasted URL", () => {
    expect(
      pullRequestLinkRepository({
        reference: "https://github.com/other/repo/pull/12",
        projectRepository: "t3dotgg/t3code",
      }),
    ).toBe("other/repo");
  });

  it("keeps the project's spelling when the URL names the same repository", () => {
    expect(
      pullRequestLinkRepository({
        reference: "https://github.com/T3dotgg/T3Code/pull/12",
        projectRepository: "T3dotgg/T3Code",
      }),
    ).toBe("T3dotgg/T3Code");
  });

  it("falls back to the project's repository for a bare number", () => {
    expect(
      pullRequestLinkRepository({ reference: "#8160", projectRepository: "t3dotgg/t3code" }),
    ).toBe("t3dotgg/t3code");
  });

  it("has no repository for a number outside a project", () => {
    expect(pullRequestLinkRepository({ reference: "8160", projectRepository: null })).toBeNull();
  });
});

describe("filterLinkablePullRequests", () => {
  const rows = [
    {
      repository: "t3dotgg/t3code",
      number: 8160,
      title: "Link pull requests",
      headBranch: "pr-link",
    },
    { repository: "t3dotgg/t3code", number: 42, title: "Fix tab spike", headBranch: "tabs-cpu" },
    { repository: "other/repo", number: 7, title: "Bump deps", headBranch: "deps" },
  ];

  it("lists the newest rows up to the limit when nothing is typed", () => {
    expect(filterLinkablePullRequests(rows, "   ", 2)).toEqual([rows[0], rows[1]]);
  });

  it("matches a number with or without its hash", () => {
    expect(filterLinkablePullRequests(rows, "#42", 10)).toEqual([rows[1]]);
    expect(filterLinkablePullRequests(rows, "816", 10)).toEqual([rows[0]]);
  });

  it("matches the title, the head branch and the repository", () => {
    expect(filterLinkablePullRequests(rows, "spike", 10)).toEqual([rows[1]]);
    expect(filterLinkablePullRequests(rows, "pr-link", 10)).toEqual([rows[0]]);
    expect(filterLinkablePullRequests(rows, "other/", 10)).toEqual([rows[2]]);
  });

  it("returns nothing when no row matches", () => {
    expect(filterLinkablePullRequests(rows, "nothing here", 10)).toEqual([]);
  });
});
