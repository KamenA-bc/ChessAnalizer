import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRecentGames } from "./fetchRecentGames.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  if (req.method === "GET" && reqUrl.pathname === "/") {
    const html = await fs.readFile(path.join(__dirname, "index.html"), "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }

  if (req.method === "GET" && reqUrl.pathname === "/api/games") {
    const username = reqUrl.searchParams.get("username") ?? "";
    const rawLimit = reqUrl.searchParams.get("limit");
    const limit = rawLimit ? Number(rawLimit) : 10;

    try {
      const games = await fetchRecentGames(username, limit);
      sendJson(res, 200, { games });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      const status = message.includes("not found") ? 404 : message.includes("Rate limited") ? 429 : 400;
      sendJson(res, status, { error: message });
    }
    return;
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  console.log(`Chess Analyzer Beta running at http://localhost:${PORT}`);
});
