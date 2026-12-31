"""Daily PlayStation Store price scraper.

Usage:
    python scraper.py                  scrape and write to Supabase
    python scraper.py --dry-run FILE   scrape and save to FILE, no database access

Any incomplete download or failed write ends with a non-zero exit code, and the
cleanup of old rows runs only after everything else has succeeded.
"""

import argparse
import json
import os
import random
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import requests

API_URL = "https://web.np.playstation.com/api/graphql/v1/op"
QUERY_HASH = "257713466fc3264850aa473409a29088e3a4115e6e69e9fb3e061c8dd5b9f5c6"

# Order matters: the first region that has a game decides its game_id.
REGIONS = {"en-US": "USD", "en-GB": "GBP", "de-DE": "EUR", "pl-PL": "PLN"}

CATEGORIES = [
    {"id": "4cbf39e2-5749-4970-ba81-93a489e4570c", "type": "Game"},  # PS5
    {"id": "85448d87-aa7b-4318-9997-7d25f4d275a4", "type": "Game"},  # PS4
    {"id": "51c9aa7a-c0c7-4b68-90b4-328ad11bf42e", "type": "DLC"},
]

PAGE_SIZE = 100
API_RESULT_LIMIT = 10000  # Sony never returns more than this for one query
MAX_ATTEMPTS = 4
MIN_COMPLETENESS = 0.95  # downloaded products vs the total Sony reports
MIN_DB_RATIO = 0.7  # new catalogue size vs rows already in the database
BATCH_SIZE = 500
PRICE_BATCH_SIZE = 2000
# Rough value of 1 USD, only to spot two products with very different prices
ROUGH_RATES = {"USD": 1, "GBP": 0.85, "EUR": 1.05, "PLN": 4.4}
MAX_TRAILERS = 3
MAX_SCREENSHOTS = 8


class ScrapeError(Exception):
    """The download is incomplete, so nothing should be written."""


# --- Download ---------------------------------------------------------------


def fetch_grid(session, locale, category_id, offset, filter_by=None):
    variables = {
        "id": category_id,
        "pageArgs": {"size": PAGE_SIZE, "offset": offset},
    }
    if filter_by:
        variables["filterBy"] = [filter_by]

    params = {
        "operationName": "categoryGridRetrieve",
        "variables": json.dumps(variables),
        "extensions": json.dumps(
            {"persistedQuery": {"version": 1, "sha256Hash": QUERY_HASH}}
        ),
    }
    headers = {"x-psn-store-locale-override": locale}

    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = session.get(API_URL, headers=headers, params=params, timeout=30)
            response.raise_for_status()
            payload = response.json()
            grid = (payload.get("data") or {}).get("categoryGridRetrieve")
            if not grid or not grid.get("pageInfo"):
                raise ValueError(f"no data, errors: {str(payload.get('errors'))[:200]}")
            return grid
        except (requests.RequestException, ValueError) as error:
            if attempt == MAX_ATTEMPTS:
                raise ScrapeError(
                    f"{locale} {category_id} offset {offset} {filter_by or ''}: {error}"
                ) from error
            time.sleep(2**attempt + random.random())


def fetch_all_pages(session, locale, category_id, filter_by=None, first_page=None):
    grid = first_page or fetch_grid(session, locale, category_id, 0, filter_by)
    total = grid["pageInfo"].get("totalCount") or 0
    products = list(grid.get("products") or [])
    offset = 0

    while not grid["pageInfo"].get("isLast"):
        offset += PAGE_SIZE
        time.sleep(random.uniform(0.5, 1.2))
        grid = fetch_grid(session, locale, category_id, offset, filter_by)
        products.extend(grid.get("products") or [])

    if len(products) < total * MIN_COMPLETENESS:
        raise ScrapeError(
            f"{locale} {category_id} {filter_by or ''}: got {len(products)} of {total}"
        )
    return products


def fetch_category(session, locale, category_id):
    first_page = fetch_grid(session, locale, category_id, 0)
    if first_page["pageInfo"].get("totalCount", 0) < API_RESULT_LIMIT:
        return fetch_all_pages(session, locale, category_id, first_page=first_page)

    # Over the limit: download each price range separately. This skips only
    # products without a price, which are not stored anyway.
    price_facet = next(
        (
            facet
            for facet in first_page.get("facetOptions") or []
            if facet["name"] == "webBasePrice"
        ),
        None,
    )
    if not price_facet or not price_facet.get("values"):
        raise ScrapeError(f"{locale} {category_id}: over the limit, no price ranges")

    products = []
    for value in price_facet["values"]:
        if value["count"] >= API_RESULT_LIMIT:
            raise ScrapeError(f"{locale} {category_id}: range {value['key']} too big")
        products.extend(
            fetch_all_pages(
                session, locale, category_id, filter_by=f"webBasePrice:{value['key']}"
            )
        )
    return products


def fetch_region(locale):
    """Return {product_id: (product, item_type)} for one region."""
    region_products = {}
    with requests.Session() as session:
        session.headers.update(
            {
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                "Accept": "application/json",
                "Content-Type": "application/json",
                "x-apollo-operation-name": "categoryGridRetrieve",
                "apollographql-client-name": "@sie-ppr-web-store/app",
                "apollographql-client-version": "0.109.0",
            }
        )
        for category in CATEGORIES:
            products = fetch_category(session, locale, category["id"])
            print(f"{locale} {category['type']}: {len(products)} products", flush=True)
            for product in products:
                if product.get("id"):
                    # A product listed in several categories keeps its first type.
                    region_products.setdefault(
                        product["id"], (product, category["type"])
                    )
    return region_products


# --- Transform --------------------------------------------------------------


def parse_price(price, currency):
    """Return the stored price, or None when the product cannot be bought."""
    if not price or not price.get("basePrice"):
        return None

    base = str(price["basePrice"])
    # Sony also sets isFree for games included in a subscription.
    if price.get("isFree") and not price.get("isTiedToSubscription"):
        label = "Bezpłatne" if currency == "PLN" else "Free"
        return {"base": label, "discount": label, "currency": currency}

    if not re.search(r"\d", base):
        return None  # "Unavailable", "Game Trial"

    discount = str(price.get("discountedPrice") or "")
    if not re.search(r"\d", discount):
        discount = base  # "Included" needs a subscription, so show the full price
    return {"base": base, "discount": discount, "currency": currency}


def name_key(product):
    name = re.sub(r"[\W_]", "", product.get("name", "").casefold())
    return f"{name}_{''.join(sorted(product.get('platforms') or []))}"


def cover_url(product):
    return next(
        (
            media["url"]
            for media in product.get("media") or []
            if media.get("role") in ("MASTER", "PORTRAIT_BANNER")
        ),
        "",
    )


def media_urls(product, media_type, role, limit):
    urls = [
        media["url"]
        for media in product.get("media") or []
        if media.get("type") == media_type
        and media.get("role") == role
        and re.match(r"https://[a-z0-9.]+\.playstation\.(com|net)/", media["url"])
        and ".mgmt." not in media["url"]  # internal Sony host, not public
    ]
    return list(dict.fromkeys(urls))[:limit]


def fingerprints(product):
    """Region-independent hints: the ID without its publisher part, the cover file."""
    hints = set()
    label = product["id"].partition("_00-")[2]
    if label:
        hints.add(f"label:{label}")
    cover = cover_url(product).split("?")[0].rsplit("/", 1)[-1]
    if cover:
        hints.add(f"cover:{cover}")
    return hints


def similar_price(first, second):
    """Whether two games cost roughly the same, comparing one region of each."""
    values = []
    for game in (first, second):
        price = next(iter(game["prices"].values()))
        values.append(float(to_number(price["base"])) / ROUGH_RATES[price["currency"]])
    low, high = sorted(values)
    return high == 0 or low / high > 0.5


def link_translated(games, hints_by_uid, class_by_uid, names_by_uid):
    """Join games whose regional names differ, e.g. "Cyfrowa Edycja Deluxe".

    They must share the product label or cover, the platforms and the type of
    product, and must not be sold in the same region. Anything ambiguous stays
    apart.
    """
    for kind in ("label:", "cover:"):
        groups = {}
        for uid, game in games.items():
            if len(game["prices"]) < len(REGIONS):
                for hint in hints_by_uid[uid]:
                    if hint.startswith(kind):
                        key = (hint, game["platforms"], class_by_uid[uid])
                        groups.setdefault(key, []).append(uid)

        for uids in groups.values():
            uids = [uid for uid in uids if uid in games]
            regions = [region for uid in uids for region in games[uid]["prices"]]
            if len(uids) < 2 or len(regions) != len(set(regions)):
                continue
            target, *others = uids  # the first region decides the game_id
            if not all(similar_price(games[target], games[uid]) for uid in others):
                continue
            for uid in others:
                other = games.pop(uid)
                main = games[target]
                main["prices"].update(other["prices"])
                if "GB" in other["prices"]:
                    main["title"] = other["title"]
                main["cover_url"] = main["cover_url"] or other["cover_url"]
                for field, value in other["details"].items():
                    if field == "store_ids":
                        main["details"][field].update(value)
                    elif field != "game_id":
                        main["details"][field] = main["details"][field] or value
                names_by_uid[target] += names_by_uid.pop(uid)
                hints_by_uid[target] |= hints_by_uid.pop(uid)


def merge_regions(regions, seen_at):
    """Join regional products into one entry per game.

    Each entry is a deals row plus "details", a game_details row.

    The same product ID always means the same game (Europe shares IDs). Otherwise
    the name and platforms must match. Names like "Season Pass" repeat between
    games, so a repeated name also needs a matching label or cover.
    """
    games = {}
    uid_by_product = {}
    uids_by_name = {}
    hints_by_uid = {}
    names_by_uid = {}
    class_by_uid = {}

    for locale, currency in REGIONS.items():
        country = locale.split("-")[1]
        priced = []
        for product, item_type in regions[locale].values():
            price = parse_price(product.get("price"), currency)
            if price:
                priced.append((product, item_type, price))

        # Exact IDs first, so a name match cannot take their place: products that
        # own a row, then products already linked to one, then new ones. The ID
        # comes last: Sony's order changes, and the result must not.
        priced.sort(
            key=lambda entry: (
                entry[0]["id"] not in games,
                entry[0]["id"] not in uid_by_product,
                entry[0]["id"],
            )
        )
        names_in_region = Counter(name_key(product) for product, _, _ in priced)

        for product, item_type, price in priced:
            product_id = product["id"]
            key = name_key(product)
            hints = fingerprints(product)
            uid = uid_by_product.get(product_id)

            if uid is None:
                candidates = uids_by_name.get(key, [])
                free = [c for c in candidates if country not in games[c]["prices"]]
                uid = max(free, key=lambda c: len(hints & hints_by_uid[c]), default=None)
                if uid and not hints & hints_by_uid[uid]:
                    uid = None
                if uid is None and len(candidates) == 1 and names_in_region[key] == 1:
                    uid = free[0] if free else None
            elif country in games[uid]["prices"]:
                uid = None

            if uid is None:
                uid = product_id
                games[uid] = {
                    "game_id": uid,
                    "title": product.get("name", "Unknown"),
                    "type": item_type,
                    "platforms": ", ".join(product.get("platforms") or []),
                    "cover_url": cover_url(product),
                    "prices": {},
                    "last_seen": seen_at,
                    "details": {
                        "game_id": uid,
                        "store_ids": {},
                        "trailers": [],
                        "screenshots": [],
                    },
                }
                hints_by_uid[uid] = set()
                names_by_uid[uid] = []
                class_by_uid[uid] = product.get("storeDisplayClassification")

            uid_by_product[product_id] = uid
            hints_by_uid[uid] |= hints
            if uid not in uids_by_name.setdefault(key, []):
                uids_by_name[key].append(uid)
            if country == "GB":
                games[uid]["title"] = product.get("name", "Unknown")
            games[uid]["prices"][country] = price
            names_by_uid[uid].append(product.get("name", ""))

            # Media comes from the first region that has any.
            details = games[uid]["details"]
            details["store_ids"][country] = product_id
            details["trailers"] = details["trailers"] or media_urls(
                product, "VIDEO", "PREVIEW", MAX_TRAILERS
            )
            details["screenshots"] = details["screenshots"] or media_urls(
                product, "IMAGE", "SCREENSHOT", MAX_SCREENSHOTS
            )

    link_translated(games, hints_by_uid, class_by_uid, names_by_uid)

    for uid, game in games.items():
        game["alt_titles"] = [
            name
            for name in dict.fromkeys(names_by_uid[uid])
            if name and name.casefold() != game["title"].casefold()
        ]

    return list(games.values())


def to_number(text):
    """Convert a stored price ("$1,299.99", "149,00 zl", "Free") to a string number."""
    if text in ("Free", "Bezpłatne"):
        return "0.00"
    match = re.fullmatch(r"\D*(\d[\d.,\s]*?)[.,](\d{2})\D*", text)
    if not match:
        raise ScrapeError(f"unknown price format: {text!r}")
    return f"{re.sub(r'[^0-9]', '', match[1])}.{match[2]}"


def price_rows(games):
    return [
        {
            "game_id": game["game_id"],
            "region": region,
            "currency": price["currency"],
            "base_price": to_number(price["base"]),
            "price": to_number(price["discount"]),
        }
        for game in games
        for region, price in game["prices"].items()
    ]


# --- Save -------------------------------------------------------------------


def save(games, url, key, started_at):
    from supabase import create_client

    prices = price_rows(games)  # before any write, so a bad format changes nothing
    details = [game["details"] for game in games]
    deals = [
        {column: value for column, value in game.items() if column != "details"}
        for game in games
    ]
    supabase = create_client(url, key)

    current = (
        supabase.table("deals").select("game_id", count="exact").limit(1).execute()
    ).count or 0
    if len(games) < current * MIN_DB_RATIO:
        raise ScrapeError(f"only {len(games)} games, the database has {current}")

    for start in range(0, len(deals), BATCH_SIZE):
        batch = deals[start : start + BATCH_SIZE]
        supabase.table("deals").upsert(batch, on_conflict="game_id").execute()
    print(f"Saved {len(deals)} games.")

    changes = 0
    for start in range(0, len(details), BATCH_SIZE):
        batch = details[start : start + BATCH_SIZE]
        changes += supabase.rpc("save_details", {"rows": batch}).execute().data
    print(f"Saved details, {changes} new or changed.")

    changes = 0
    for start in range(0, len(prices), PRICE_BATCH_SIZE):
        batch = prices[start : start + PRICE_BATCH_SIZE]
        changes += (
            supabase.rpc(
                "save_prices", {"rows": batch, "seen_at": started_at.isoformat()}
            )
            .execute()
            .data
        )
    print(f"Saved {len(prices)} prices, {changes} new or changed.")

    cutoff = (started_at - timedelta(days=1)).isoformat()
    supabase.rpc("delete_old_deals", {"cutoff": cutoff}).execute()
    print("Old games removed, wishlisted ones kept.")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", metavar="FILE", help="save to FILE only")
    args = parser.parse_args()

    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_KEY")
    if not args.dry_run and (not url or not key):
        sys.exit("Error: SUPABASE_URL and SUPABASE_KEY are required.")

    started_at = datetime.now(timezone.utc)
    try:
        with ThreadPoolExecutor(max_workers=len(REGIONS)) as pool:
            regions = dict(zip(REGIONS, pool.map(fetch_region, REGIONS)))

        games = merge_regions(regions, started_at.isoformat())
        print(f"Prepared {len(games)} unique games.")

        if args.dry_run:
            with open(args.dry_run, "w", encoding="utf-8") as file:
                json.dump({"games": games, "regions": regions}, file)
            return
        save(games, url, key, started_at)
    except ScrapeError as error:
        sys.exit(f"Error: incomplete data, nothing was deleted. {error}")


if __name__ == "__main__":
    main()
