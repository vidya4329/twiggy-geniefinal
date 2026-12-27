# Twiggy Genie (core: commerce logic + MCP server)
1. Put the dataset's restaurants.json and dishes.json in `data/`.
2. `npm install`, `npm test`, `npm start` (port 3000).
3. Test token: POST /api/eval/token with {"diet":"veg","allergens":[],"city":"...","budget":500}
4. MCP endpoint: /mcp with header `Authorization: Bearer <token>`.

Web chat and Genie agent: copy .env.example to .env and add a Gemini key.

Not built yet: evals, deployment. Storage is a local JSON file.
