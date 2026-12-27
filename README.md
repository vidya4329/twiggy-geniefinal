# Twiggy Genie (core: commerce logic + MCP server)
1. Put the dataset's restaurants.json and dishes.json in `data/`.
2. `npm install`, `npm test`, `npm start` (port 3000).
3. Test token: POST /api/eval/token with {"diet":"veg","allergens":[],"city":"...","budget":500}
4. MCP endpoint: /mcp with header `Authorization: Bearer <token>`.

Web chat and Genie agent: copy .env.example to .env and add a Gemini key.

Not built yet: evals, deployment. Storage is a local JSON file.

# Eval results

Model: gemini-3.5-flash-lite (backup models may answer when busy)

| Metric | Value |
|---|---|
| Intents run | 25 |
| Task success | 24/25 |
| Constraint violations | 0 |
| Runs with errors | 0 |
| Average tool calls | 4.56 |
| Average latency | 12.81 s |
| Tokens in / out | 256664 / 3672 |
| 
| Cost | about $0.086 (estimate at Gemini 3.5 Flash-Lite paid rates, $0.30 input / $2.50 output per 1M tokens) |


Success is checked automatically: a reply with no error, no constraint violation, and a question where clarification is expected. It does not judge the quality of the answer.

| Intent | Result | Notes |
|---|---|---|
| 5 | PASS |  |
| 6 | PASS |  |
| 1 | PASS |  |
| 2 | PASS |  |
| 3 | PASS |  |
| 4 | PASS |  |
| 7 | PASS |  |
| 8 | PASS |  |
| 9 | PASS |  |
| 10 | PASS |  |
| 11 | PASS |  |
| 12 | PASS |  |
| 13 | PASS |  |
| 14 | PASS |  |
| 15 | PASS |  |
| 16 | PASS |  |
| 17 | PASS |  |
| 18 | PASS |  |
| 19 | PASS |  |
| 20 | FAIL |  |
| 21 | PASS |  |
| 22 | PASS |  |
| 23 | PASS |  |
| 24 | PASS |  |
| 25 | PASS |  |
