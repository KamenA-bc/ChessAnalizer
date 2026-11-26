import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fetchRecentGames, PlayerResult } from "./fetchRecentGames.ts";

interface MockRouteResult {
  status?: number;
  body?: unknown;
}

function createMockFetch(
  routes: Record<string, MockRouteResult>,
  recordedCalls: Array<{ url: string; headers: Record<string, string> }> = [],
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    recordedCalls.push({ url, headers });

    const route = routes[url];
    if (!route) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }

    const status = route.status ?? 200;
    return new Response(JSON.stringify(route.body ?? {}), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

function makeRawGame(
  id: number,
  endTime: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    url: `https://www.chess.com/game/live/${id}`,
    pgn: `[Event "Live Chess"]\n1. e4 {[%clk 0:02:59.1]} e5 {[%clk 0:02:58.9]} 1-0`,
    time_control: "180",
    end_time: endTime,
    rated: true,
    time_class: "blitz",
    rules: "chess",
    white: { username: "Hikaru", rating: 2850, result: "win" },
    black: { username: "Opponent", rating: 2810, result: "checkmated" },
    ...overrides,
  };
}

describe("fetchRecentGames", () => {
  it("rejects empty or whitespace-only usernames", async () => {
    await assert.rejects(() => fetchRecentGames(""), /non-empty string/);
    await assert.rejects(() => fetchRecentGames("   "), /non-empty string/);
  });

  it("rejects negative or non-integer limits and returns [] for limit 0", async () => {
    await assert.rejects(() => fetchRecentGames("hikaru", -1), RangeError);
    await assert.rejects(() => fetchRecentGames("hikaru", 1.5), RangeError);

    let called = false;
    const mockFetch = (() => {
      called = true;
      return Promise.resolve(new Response("{}"));
    }) as typeof fetch;

    const result = await fetchRecentGames("hikaru", 0, { fetchFn: mockFetch });
    assert.deepEqual(result, []);
    assert.equal(called, false);
  });

  it("normalizes username and sends descriptive User-Agent header", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch = createMockFetch(
      {
        "https://api.chess.com/pub/player/hikaru/games/archives": {
          body: { archives: [] },
        },
      },
      calls,
    );

    const games = await fetchRecentGames("  HiKaRu  ", 5, { fetchFn: mockFetch });
    assert.deepEqual(games, []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.chess.com/pub/player/hikaru/games/archives");
    assert.match(calls[0].headers["User-Agent"], /^ChessAnalyzerBeta\/0\.1/);
  });

  it("throws user-friendly error on 404 player not found", async () => {
    const mockFetch = createMockFetch({
      "https://api.chess.com/pub/player/nonexistent_user_99999999/games/archives": {
        status: 404,
      },
    });

    await assert.rejects(
      () => fetchRecentGames("nonexistent_user_99999999", 5, { fetchFn: mockFetch }),
      (err: Error) => err.message === "Player 'nonexistent_user_99999999' not found on Chess.com.",
    );
  });

  it("throws rate-limit error on 429 response", async () => {
    const mockFetch = createMockFetch({
      "https://api.chess.com/pub/player/hikaru/games/archives": {
        status: 429,
      },
    });

    await assert.rejects(
      () => fetchRecentGames("hikaru", 5, { fetchFn: mockFetch }),
      (err: Error) => err.message === "Rate limited by Chess.com API. Please wait and retry.",
    );
  });

  it("returns newest-first games across month boundaries and filters variants/aborted games", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const sepUrl = "https://api.chess.com/pub/player/hikaru/games/2026/09";
    const octUrl = "https://api.chess.com/pub/player/hikaru/games/2026/10";
    const augUrl = "https://api.chess.com/pub/player/hikaru/games/2026/08";

    const mockFetch = createMockFetch(
      {
        "https://api.chess.com/pub/player/hikaru/games/archives": {
          body: { archives: [augUrl, sepUrl, octUrl] },
        },
        [octUrl]: {
          body: {
            games: [
              makeRawGame(101, 1730000100, { rules: "chess960" }),
              makeRawGame(102, 1730000200, { pgn: "   " }),
              makeRawGame(103, 1730000300),
            ],
          },
        },
        [sepUrl]: {
          body: {
            games: [
              makeRawGame(91, 1727000100),
              makeRawGame(92, 1727000200),
              makeRawGame(93, 1727000300),
            ],
          },
        },
        [augUrl]: {
          body: {
            games: [makeRawGame(81, 1724000100)],
          },
        },
      },
      calls,
    );

    const games = await fetchRecentGames("hikaru", 3, { fetchFn: mockFetch });

    assert.equal(games.length, 3);
    assert.deepEqual(
      games.map((g) => g.id),
      ["103", "93", "92"],
    );

    // Ensure August archive was never fetched because limit=3 was satisfied in September.
    assert.deepEqual(
      calls.map((c) => c.url),
      [
        "https://api.chess.com/pub/player/hikaru/games/archives",
        octUrl,
        sepUrl,
      ],
    );

    // Verify normalized output shape and preserved clock annotation in PGN.
    assert.deepEqual(games[0], {
      id: "103",
      url: "https://www.chess.com/game/live/103",
      endTime: 1730000300,
      timeClass: "blitz",
      timeControl: "180",
      white: { username: "Hikaru", rating: 2850, result: PlayerResult.WIN },
      black: { username: "Opponent", rating: 2810, result: PlayerResult.LOSS },
      pgn: `[Event "Live Chess"]\n1. e4 {[%clk 0:02:59.1]} e5 {[%clk 0:02:58.9]} 1-0`,
    });
  });

  it("maps player results to WIN, LOSS, DRAW, and UNKNOWN", async () => {
    const monthUrl = "https://api.chess.com/pub/player/hikaru/games/2026/10";
    const mockFetch = createMockFetch({
      "https://api.chess.com/pub/player/hikaru/games/archives": {
        body: { archives: [monthUrl] },
      },
      [monthUrl]: {
        body: {
          games: [
            makeRawGame(201, 1730000100, {
              white: { username: "Hikaru", rating: 2850, result: "unexpected_code" },
              black: { username: "Opponent", rating: 2810 },
            }),
            makeRawGame(202, 1730000200, {
              white: { username: "Hikaru", rating: 2850, result: "agreed" },
              black: { username: "Opponent", rating: 2810, result: "repetition" },
            }),
            makeRawGame(203, 1730000300, {
              white: { username: "Hikaru", rating: 2850, result: "timeout" },
              black: { username: "Opponent", rating: 2810, result: "win" },
            }),
          ],
        },
      },
    });

    const games = await fetchRecentGames("hikaru", 3, { fetchFn: mockFetch });
    assert.equal(games[0].white.result, PlayerResult.LOSS);
    assert.equal(games[0].black.result, PlayerResult.WIN);
    assert.equal(games[1].white.result, PlayerResult.DRAW);
    assert.equal(games[1].black.result, PlayerResult.DRAW);
    assert.equal(games[2].white.result, PlayerResult.UNKNOWN);
    assert.equal(games[2].black.result, PlayerResult.UNKNOWN);
  });
});
