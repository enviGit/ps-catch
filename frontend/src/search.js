// Game search: ignores accents and punctuation, understands acronyms (GTA, RDR2),
// treats Roman and Arabic numerals alike, and tolerates typos when nothing matches.

const ROMAN = new Map(Object.entries({
  ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9",
  x: "10", xi: "11", xii: "12", xiii: "13", xiv: "14", xv: "15", xvi: "16",
}));

// Nicknames that cannot be worked out from the title.
const ALIASES = new Map([
  ["wiesiek", "witcher"],
  ["wiesiu", "witcher"],
  ["wiedzmin", "witcher"],
]);

const SCORE = {
  word: 5,
  acronymAtStart: 4,
  prefix: 3,
  acronym: 2,
  inside: 1,
};

const tokenize = (text) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f™®©'’`]/g, "")
    .replace(/ł/g, "l")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((token) => ROMAN.get(token) ?? token);

const isNumber = (token) => /^\d+$/.test(token);

const indexTitle = (title) => {
  const words = tokenize(title);
  // "Part" is skipped so that TLOU2 finds The Last of Us Part II
  const spelled = words.filter((word) => word !== "part");
  const initials = spelled.map((word) => (isNumber(word) ? word : word[0]));
  return {
    text: words.join(" "),
    words,
    spelled,
    // Every way to start reading the title from a word boundary
    joined: words.map((_, i) => words.slice(i).join("")),
    acronyms: initials.map((_, i) => initials.slice(i).join("")),
  };
};

export const buildSearchIndex = (games) => {
  const byGame = new Map();
  const vocabulary = new Set();
  // How many titles start with the same words, e.g. "call of duty" -> 150
  const seriesSize = new Map();
  for (const game of games) {
    const titles = [game.title, ...(game.alt_titles ?? [])].map(indexTitle);
    for (const title of titles) title.words.forEach((w) => vocabulary.add(w));
    for (let n = 2; n <= Math.min(5, titles[0].spelled.length); n++) {
      const start = titles[0].spelled.slice(0, n).join(" ");
      seriesSize.set(start, (seriesSize.get(start) ?? 0) + 1);
    }
    byGame.set(game, titles);
  }
  return { byGame, vocabulary, seriesSize };
};

// "gtav" -> "gta5", "ffvii" -> "ff7"
const splitRoman = (token) => {
  const match = token.match(/^([a-z]{2,}?)(viii|vii|iii|xiv|xiii|xii|xvi|xv|xi|iv|vi|ix|ii|v|x)$/);
  return match ? match[1] + ROMAN.get(match[2]) : null;
};

const scoreToken = (token, title, seriesSize) => {
  if (title.words.includes(token)) return SCORE.word;

  const acronym = [token, splitRoman(token)].find(
    (form) => form && /^\p{L}{2,}\d*$/u.test(form) && title.acronyms[0]?.startsWith(form),
  );
  if (acronym) {
    // Bigger series first: COD is Call of Duty rather than Cats on Duty
    const letters = acronym.replace(/\d+$/, "").length;
    const size = seriesSize.get(title.spelled.slice(0, letters).join(" ")) ?? 1;
    return SCORE.acronymAtStart + (0.9 * size) / (size + 5);
  }

  if (title.joined.some((text) => text.startsWith(token))) {
    // A bare number must match whole, so that "5" does not find "50"
    return isNumber(token) ? 0 : SCORE.prefix;
  }
  if (token.length >= 3) {
    const forms = [token, splitRoman(token)].filter(Boolean);
    if (
      /^\p{L}{2,}\d*$/u.test(token) &&
      title.acronyms.some((text) => forms.some((form) => text.startsWith(form)))
    )
      return SCORE.acronym;
    if (!isNumber(token) && title.words.some((word) => word.includes(token)))
      return SCORE.inside;
  }
  return 0;
};

const scoreTitle = (tokens, query, title, seriesSize) => {
  let total = 0;
  for (const forms of tokens) {
    const best = Math.max(...forms.map((form) => scoreToken(form, title, seriesSize)));
    if (best === 0) return 0;
    total += best;
  }
  total /= tokens.length;
  if (title.text === query) return total + 3;
  if (title.text.startsWith(query)) return total + 1;
  return total;
};

const withinDistance = (a, b, limit) => {
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    if (Math.min(...current) > limit) return false;
    previous = current;
  }
  return previous[b.length] <= limit;
};

const similarWords = (token, vocabulary) => {
  if (token.length < 5 || isNumber(token)) return [];
  const limit = token.length >= 8 ? 2 : 1;
  return [...vocabulary].filter(
    (word) => word[0] === token[0] && withinDistance(token, word, limit),
  );
};

/** Returns a Map of game -> score, or null when the query is empty. */
export const searchGames = (index, text) => {
  const words = tokenize(text);
  if (words.length === 0) return null;
  const query = words.join(" ");

  const run = (tokens) => {
    const results = new Map();
    for (const [game, titles] of index.byGame) {
      const score = Math.max(
        ...titles.map((t) => scoreTitle(tokens, query, t, index.seriesSize)),
      );
      if (score > 0) results.set(game, score + (game.type === "Game" ? 0.5 : 0));
    }
    return results;
  };

  const exact = run(words.map((w) => (ALIASES.has(w) ? [w, ALIASES.get(w)] : [w])));
  if (exact.size > 0) return exact;

  return run(words.map((w) => [w, ...similarWords(w, index.vocabulary)]));
};
