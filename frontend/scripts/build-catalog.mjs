// Saves the game catalog from Supabase as public/catalog.json. The site loads
// this file from GitHub Pages, so a visit does not have to read the database.
//
// Any problem ends with an error: the deploy stops and the last good site stays.
import { writeFile } from "node:fs/promises";

const FIELDS = "game_id,title,alt_titles,type,platforms,cover_url,prices";
const PAGE_SIZE = 1000;
const MIN_GAMES = 10000; // fewer means that something is wrong with the data

const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key } = process.env;
if (!url || !key)
  throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.");

async function fetchPage(lastId, attempt = 1) {
  const query = new URLSearchParams({
    select: `id,${FIELDS}`,
    id: `gt.${lastId}`,
    order: "id",
    limit: PAGE_SIZE,
  });
  try {
    const response = await fetch(`${url}/rest/v1/deals?${query}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    return await response.json();
  } catch (error) {
    if (attempt === 4) throw error;
    console.warn(`Attempt ${attempt} failed: ${error.message}`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
    return fetchPage(lastId, attempt + 1);
  }
}

// Pages start after the last ID, so rows deleted meanwhile cannot shift them.
const games = [];
let lastId = 0;
for (;;) {
  const page = await fetchPage(lastId);
  if (page.length === 0) break;
  lastId = page.at(-1).id;
  for (const { id: _, ...game } of page) games.push(game);
}

if (games.length < MIN_GAMES)
  throw new Error(`Only ${games.length} games, expected at least ${MIN_GAMES}.`);

const file = new URL("../public/catalog.json", import.meta.url);
await writeFile(file, JSON.stringify(games));
console.log(`Saved ${games.length} games to catalog.json.`);
