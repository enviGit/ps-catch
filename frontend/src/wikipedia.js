// Game descriptions from Wikipedia (CC BY-SA 4.0, no API key needed).

const API = "https://en.wikipedia.org/w/api.php";

const EDITION =
  /\s*[-–—:|(]*\s*\b(remastered|remaster|(digital |super )?deluxe|ultimate|gold|premium|standard|complete|definitive|game of the year|goty|cross-gen|launch|special|anniversary)\b.*$/i;

// Exact page names to try, best first. A close match could be the wrong game.
const pageNames = (title) => {
  const clean = title
    .replace(/[™®©]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/\s*\(?PS[45]\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const names = [clean, clean.replace(EDITION, "").trim()].filter(Boolean);
  return [...new Set(names)].flatMap((name) => [`${name} (video game)`, name]);
};

export async function fetchWikipediaSummary(title, signal) {
  const names = pageNames(title);
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    redirects: "1",
    titles: names.join("|"),
    prop: "extracts|description|info",
    exintro: "1",
    explaintext: "1",
    exlimit: "max",
    inprop: "url",
  });
  const response = await fetch(`${API}?${params}`, { signal });
  if (!response.ok) return null;
  const { query } = await response.json();
  if (!query?.pages) return null;

  // Follow title clean-ups and redirects from the requested name to the page
  const moved = new Map(
    [...(query.normalized ?? []), ...(query.redirects ?? [])].map((step) => [
      step.from,
      step.to,
    ]),
  );
  for (const name of names) {
    let target = name;
    for (let i = 0; i < 3 && moved.has(target); i++) target = moved.get(target);
    const page = query.pages.find((p) => p.title === target && !p.missing);
    if (page?.extract && /video game/i.test(page.description ?? ""))
      return {
        title: page.title,
        text: page.extract.split("\n")[0],
        url: page.fullurl,
      };
  }
  return null;
}
