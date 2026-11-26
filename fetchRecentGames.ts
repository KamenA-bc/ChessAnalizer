const DEFAULT_USER_AGENT = "ChessAnalyzerBeta/0.1 (contact: kikokiller757@gmail.com)";
const CHESS_COM_API_BASE = "https://api.chess.com/pub/player";

export const PlayerResult = {
  WIN: "WIN",
  LOSS: "LOSS",
  DRAW: "DRAW",
  UNKNOWN: "UNKNOWN",
} as const;

export type PlayerResult = (typeof PlayerResult)[keyof typeof PlayerResult];

const LOSS_RESULTS = new Set([
  "checkmated",
  "timeout",
  "resigned",
  "abandoned",
  "lose",
]);

const DRAW_RESULTS = new Set([
  "agreed",
  "repetition",
  "stalemate",
  "insufficient",
  "50move",
  "timevsinsufficient",
]);

export interface PlayerInfo {
  username: string;
  rating: number;
  result: PlayerResult;
}

export interface ChessGame {
  id: string;
  url: string;
  endTime: number;
  timeClass: string;
  timeControl: string;
  white: PlayerInfo;
  black: PlayerInfo;
  pgn: string;
}

export interface FetchRecentGamesOptions {
  userAgent?: string;
  fetchFn?: typeof fetch;
}

interface ChessComArchivesResponse {
  archives?: string[];
}

interface ChessComRawPlayer {
  username?: string;
  rating?: number;
  result?: string;
}

interface ChessComRawGame {
  url?: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  time_class?: string;
  rules?: string;
  white?: ChessComRawPlayer;
  black?: ChessComRawPlayer;
}

interface ChessComMonthlyGamesResponse {
  games?: ChessComRawGame[];
}

function buildHeaders(userAgent: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  // Browsers forbid setting User-Agent programmatically; only attach in non-browser runtimes.
  if (!("window" in globalThis)) {
    headers["User-Agent"] = userAgent;
  }

  return headers;
}

function extractGameId(url: string): string {
  const segments = url.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? "";
}

function normalizeResult(result?: string): PlayerResult {
  if (result === "win") {
    return PlayerResult.WIN;
  }
  if (result !== undefined && LOSS_RESULTS.has(result)) {
    return PlayerResult.LOSS;
  }
  if (result !== undefined && DRAW_RESULTS.has(result)) {
    return PlayerResult.DRAW;
  }
  return PlayerResult.UNKNOWN;
}

function normalizePlayer(player?: ChessComRawPlayer): PlayerInfo {
  return {
    username: player?.username ?? "",
    rating: player?.rating ?? 0,
    result: normalizeResult(player?.result),
  };
}

function normalizeGame(game: ChessComRawGame): ChessGame {
  const url = game.url ?? "";
  return {
    id: extractGameId(url),
    url,
    endTime: game.end_time ?? 0,
    timeClass: game.time_class ?? "",
    timeControl: game.time_control ?? "",
    white: normalizePlayer(game.white),
    black: normalizePlayer(game.black),
    pgn: game.pgn ?? "",
  };
}

async function fetchJson<T>(
  url: string,
  fetchFn: typeof fetch,
  headers: Record<string, string>,
  notFoundUsername?: string,
): Promise<T> {
  const response = await fetchFn(url, { headers });

  if (response.status === 404 && notFoundUsername !== undefined) {
    throw new Error(`Player '${notFoundUsername}' not found on Chess.com.`);
  }

  if (response.status === 429) {
    throw new Error("Rate limited by Chess.com API. Please wait and retry.");
  }

  if (!response.ok) {
    throw new Error(`Chess.com API request failed with status ${response.status} for ${url}.`);
  }

  return (await response.json()) as T;
}

/**
 * Fetches the most recent standard chess games for a Chess.com player (newest first).
 */
export async function fetchRecentGames(
  username: string,
  limit = 10,
  options: FetchRecentGamesOptions = {},
): Promise<ChessGame[]> {
  if (typeof username !== "string") {
    throw new Error("Username must be a non-empty string.");
  }

  const normalizedUsername = username.trim().toLowerCase();
  if (normalizedUsername.length === 0) {
    throw new Error("Username must be a non-empty string.");
  }

  if (!Number.isInteger(limit) || limit < 0) {
    throw new RangeError("Limit must be a non-negative integer.");
  }

  if (limit === 0) {
    return [];
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const headers = buildHeaders(options.userAgent ?? DEFAULT_USER_AGENT);

  const archivesUrl = `${CHESS_COM_API_BASE}/${encodeURIComponent(normalizedUsername)}/games/archives`;
  const archivesData = await fetchJson<ChessComArchivesResponse>(
    archivesUrl,
    fetchFn,
    headers,
    normalizedUsername,
  );
  const archives = Array.isArray(archivesData.archives) ? archivesData.archives : [];
  if (archives.length === 0) {
    return [];
  }

  const collectedGames: ChessGame[] = [];

  // Fetch monthly archives sequentially (newest to oldest) to respect Chess.com rate limits.
  for (let i = archives.length - 1; i >= 0 && collectedGames.length < limit; i -= 1) {
    const monthlyData = await fetchJson<ChessComMonthlyGamesResponse>(
      archives[i],
      fetchFn,
      headers,
    );

    const games = Array.isArray(monthlyData.games) ? monthlyData.games : [];

    for (let j = games.length - 1; j >= 0 && collectedGames.length < limit; j -= 1) {
      const game = games[j];
      if (game.rules !== "chess") {
        continue;
      }
      if (typeof game.pgn !== "string" || game.pgn.trim().length === 0) {
        continue;
      }

      collectedGames.push(normalizeGame(game));
    }
  }

  return collectedGames;
}
