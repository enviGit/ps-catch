export const REGIONS = {
  US: { label: "USD (United States)", currency: "USD", maxSlider: 150, step: 1 },
  GB: { label: "GBP (United Kingdom)", currency: "GBP", maxSlider: 120, step: 1 },
  DE: { label: "EUR (Europe)", currency: "EUR", maxSlider: 150, step: 1 },
  PL: { label: "PLN (Poland)", currency: "PLN", maxSlider: 500, step: 5 },
};

export const ALPHABET = ["All", "#", ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i))];

export const parsePrice = (priceStr) => {
  if (!priceStr || priceStr === "Free" || priceStr === "Bezpłatne") return 0;
  const numStr = priceStr.replace(/[^0-9,.]/g, "").replace(",", ".");
  return parseFloat(numStr) || 0;
};

const LOCALES = { US: "en-US", GB: "en-GB", DE: "de-DE", PL: "pl-PL" };

export const formatPrice = (amount, region) =>
  amount === 0
    ? "Free"
    : new Intl.NumberFormat(LOCALES[region], {
        style: "currency",
        currency: REGIONS[region].currency,
      }).format(amount);

export const isFreePrice = (price) =>
  price?.base === "Free" || price?.base === "Bezpłatne";

export const PLATFORMS = {
  All: { label: "All platforms", matches: () => true },
  PS5: { label: "PS5", matches: (p) => p.includes("PS5") },
  PS4: { label: "PS4", matches: (p) => p.includes("PS4") },
  Both: {
    label: "PS4 & PS5",
    matches: (p) => p.includes("PS4") && p.includes("PS5"),
  },
};

const soldIn = (game) => Object.keys(REGIONS).filter((r) => game.prices?.[r]);

// "Global" means every region tracked here, not every PlayStation Store.
export const AVAILABILITY = {
  All: { label: () => "Any availability", matches: () => true },
  Global: {
    label: () => "Global",
    matches: (game) => soldIn(game).length === Object.keys(REGIONS).length,
  },
  Limited: {
    label: () => "Some regions",
    matches: (game) => soldIn(game).length < Object.keys(REGIONS).length,
  },
  Only: {
    label: (region) => `Only ${region}`,
    matches: (game) => soldIn(game).length === 1,
  },
};

export const availabilityLabel = (game) =>
  AVAILABILITY.Global.matches(game)
    ? "Global"
    : `Only in ${soldIn(game).join(", ")}`;

export const storeUrl = (region, productId) =>
  `https://store.playstation.com/${LOCALES[region].toLowerCase()}/product/${encodeURIComponent(productId)}`;

export const calculateDiscount = (basePrice, currentPrice) => {
  if (basePrice === 0 || basePrice === currentPrice) return 0;
  return Math.round((1 - currentPrice / basePrice) * 100);
};

export const getSortPriority = (title) => {
  const cleanTitle = title.replace(/^['"\[\]\s\-]+/, ''); 
  const firstChar = cleanTitle.charAt(0).toUpperCase();
  if (/[A-Z]/.test(firstChar)) return 1;
  if (/[0-9]/.test(firstChar)) return 2;
  return 3;
};

export const customSort = (gamesList) => {
  return gamesList.sort((a, b) => {
    const priorityA = getSortPriority(a.title);
    const priorityB = getSortPriority(b.title);
    
    if (priorityA !== priorityB) {
      return priorityA - priorityB;
    }
    
    const cleanA = a.title.replace(/^['"\[\]\s\-]+/, '');
    const cleanB = b.title.replace(/^['"\[\]\s\-]+/, '');
    return cleanA.localeCompare(cleanB);
  });
};