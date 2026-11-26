# Module Specification: Fetch Games from Chess.com API

## Objective

Implement a standalone, zero-API-key module/function that takes a Chess.com `username` and returns their most recent standard chess games (newest first), complete with PGN strings, player details, and metadata.

## API Endpoints & Requirements

### 1. Monthly Archives Endpoint

- **Method:** `GET`
    
- **URL:** `https://api.chess.com/pub/player/{username}/games/archives`
    
- **Path Parameter:** `username` (must be lowercased and trimmed).
    
- **Response Schema:**
    
    ```
    {
      "archives": [
        "https://api.chess.com/pub/player/hikaru/games/2026/09",
        "https://api.chess.com/pub/player/hikaru/games/2026/10"
      ]
    }
    ```
    
    _Note: The `archives` array is sorted chronologically from oldest to newest._
    

### 2. Monthly Games Endpoint

- **Method:** `GET`
    
- **URL:** Taken directly from the `archives` array (starting from the last element `archives[archives.length - 1]`).
    
- **Response Schema:**
    
    ```
    {
      "games": [
        {
          "url": "https://www.chess.com/game/live/123456789",
          "pgn": "[Event \"Live Chess\"]\n...",
          "time_control": "180",
          "end_time": 1730000000,
          "rated": true,
          "time_class": "blitz",
          "rules": "chess",
          "white": {
            "rating": 2850,
            "result": "win",
            "username": "Hikaru"
          },
          "black": {
            "rating": 2810,
            "result": "checkmated",
            "username": "Opponent"
          }
        }
      ]
    }
    ```
    

## Mandatory Request Headers

- **Server-side / CLI (Node.js, Python, Go, etc.):** You **MUST** include a descriptive `User-Agent` header, or Chess.com's WAF/CDN will reject the request with `403 Forbidden` or `429 Too Many Requests`.
    
    ```
    User-Agent: ChessAnalyzerBeta/0.1 (contact: your-email@example.com)
    ```
    
- **Browser (`fetch`):** Browsers disallow overriding `User-Agent` programmatically; standard browser `fetch()` requests work out of the box without custom headers.
    

## Step-by-Step Implementation Logic

Implement a function `fetchRecentGames(username, limit = 10)` that executes the following steps:

1. **Validate & Normalize Input:**
    
    - Trim whitespace and convert `username` to lowercase.
        
    - Reject empty strings early.
        
2. **Fetch Archives List:**
    
    - Request `GET https://api.chess.com/pub/player/${username}/games/archives`.
        
    - If HTTP status is `404`, throw a user-friendly error: `"Player '${username}' not found on Chess.com."`
        
    - If HTTP status is `429`, throw: `"Rate limited by Chess.com API. Please wait and retry."`
        
    - Parse JSON and extract `archives` array. If `archives.length === 0`, return `[]`.
        
3. **Iterate Backward Through Archives Until `limit` Is Met:**
    
    - Initialize `collectedGames = []`.
        
    - Loop backward from `i = archives.length - 1` down to `0` while `collectedGames.length < limit`:
        
        - Fetch `archives[i]`.
            
        - Extract the `games` array (sorted oldest-to-newest within that month).
            
        - Reverse the monthly `games` array so newest games come first.
            
        - Filter each game where:
            
            - `game.rules === "chess"` (excludes variants like Chess960, Bughouse, King of the Hill).
                
            - `typeof game.pgn === "string" && game.pgn.trim().length > 0` (excludes aborted games without moves).
                
        - Append valid games to `collectedGames` until `collectedGames.length === limit`.
            
4. **Normalize Output Shape:** Map each raw game object into a clean, predictable structure for downstream PGN parsing:
    
    ```
    {
      "id": "123456789",
      "url": "https://www.chess.com/game/live/123456789",
      "endTime": 1730000000,
      "timeClass": "blitz",
      "timeControl": "180",
      "white": {
        "username": "Hikaru",
        "rating": 2850,
        "result": "win"
      },
      "black": {
        "username": "Opponent",
        "rating": 2810,
        "result": "checkmated"
      },
      "pgn": "[Event \"Live Chess\"]..."
    }
    ```
    

## Edge Cases to Handle

- **Start-of-Month Boundary:** If a player has only played 1 game in the current month, fetching only `archives[last]` will only yield 1 game. The backward loop in Step 3 ensures older months are automatically fetched until `limit` games are collected.
    
- **Sequential Requests:** Do not fetch all monthly archives in parallel with `Promise.all`; Chess.com enforces strict concurrency rate limits and will return `429` errors. Always fetch one archive month at a time sequentially.
    
- **Clock Annotations in PGN:** Chess.com PGNs include `{[%clk 0:02:59.1]}` comments after every move. Keep the raw `pgn` intact in this module; the downstream PGN parser (`chess.js` or `python-chess`) will handle stripping or reading them.
    

## Verification Checklist

- [ ] Calling `fetchRecentGames("hikaru", 5)` returns exactly 5 games ordered from newest to oldest.
    
- [ ] Every returned game has `rules === "chess"` and a non-empty `pgn` string.
    
- [ ] Calling `fetchRecentGames("nonexistent_user_99999999", 5)` handles the `404` gracefully without crashing.
    
- [ ] If tested on an account with < 5 games in the current month, it seamlessly pulls remaining games from the previous month's archive.