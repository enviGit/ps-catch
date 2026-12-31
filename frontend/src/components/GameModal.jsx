import { useEffect, useRef, useState } from "react";
import { ExternalLink, Heart, Loader2, X } from "lucide-react";
import { supabase } from "../supabase";
import { fetchWikipediaSummary } from "../wikipedia";
import {
  REGIONS,
  availabilityLabel,
  calculateDiscount,
  formatPrice,
  isFreePrice,
  parsePrice,
  storeUrl,
} from "../utils";

const thumbnail = (url, width) => `${url.split("?")[0]}?w=${width}`;

const SectionTitle = ({ children }) => (
  <h3 className="text-xs font-black uppercase tracking-widest text-slate-500 mb-3">
    {children}
  </h3>
);

// Mounted with key={game_id}, so every game starts with a fresh state.
export default function GameModal({
  game,
  activeRegion,
  isLiked,
  onToggleWishlist,
  onClose,
}) {
  const dialogRef = useRef(null);
  const [details, setDetails] = useState(null);
  const [prices, setPrices] = useState([]);
  const [history, setHistory] = useState([]);
  const [wiki, setWiki] = useState(undefined);
  const [trailer, setTrailer] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      dialog.close();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const load = (query, set) =>
      query.abortSignal(controller.signal).then(({ data }) => {
        if (!controller.signal.aborted) set(data ?? []);
      });

    load(
      supabase.from("game_details").select("*").eq("game_id", game.game_id),
      (rows) => setDetails(rows[0] ?? {}),
    );
    load(
      supabase
        .from("prices")
        .select("region, price, lowest_price, lowest_at")
        .eq("game_id", game.game_id),
      setPrices,
    );
    if (game.type === "Game")
      fetchWikipediaSummary(game.title, controller.signal)
        .catch(() => null)
        .then((summary) => {
          if (!controller.signal.aborted) setWiki(summary);
        });
    return () => controller.abort();
  }, [game]);

  useEffect(() => {
    const controller = new AbortController();
    supabase
      .from("price_history")
      .select("days, cents")
      .eq("game_id", game.game_id)
      .eq("region", activeRegion)
      .abortSignal(controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        const { days = [], cents = [] } = data?.[0] ?? {};
        setHistory(
          days
            .map((day, i) => ({ day, price: cents[i] / 100 }))
            .slice(-6)
            .reverse(),
        );
      });
    return () => controller.abort();
  }, [game.game_id, activeRegion]);

  const trailers = details?.trailers ?? [];
  const screenshots = details?.screenshots ?? [];
  const youtubeUrl = `https://www.youtube.com/results?${new URLSearchParams({
    search_query: `${game.title.replace(/[™®©]/g, "")} PlayStation trailer`,
  })}`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="game-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      className="m-auto w-[calc(100vw-1.5rem)] max-w-4xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-3xl bg-[#fcfbf9] dark:bg-[#111827] text-slate-800 dark:text-slate-200 border border-black/5 dark:border-white/10 shadow-2xl backdrop:bg-slate-950/70"
    >
      <div className="p-5 md:p-8 space-y-8">
        <div className="flex gap-5">
          {game.cover_url && (
            <img
              src={thumbnail(game.cover_url, 300)}
              alt=""
              className="hidden sm:block w-32 aspect-[3/4] object-cover rounded-xl shrink-0"
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-3">
              <h2
                id="game-modal-title"
                className="flex-1 text-2xl font-black leading-tight dark:text-white"
              >
                {game.title}
              </h2>
              <button
                onClick={onClose}
                aria-label="Close"
                className="p-2 -mt-1 -mr-1 rounded-full text-slate-500 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X size={22} />
              </button>
            </div>
            {game.alt_titles?.length > 0 && (
              <p className="mt-1 text-sm text-slate-500">
                Also sold as {game.alt_titles.join(", ")}
              </p>
            )}
            <p className="mt-3 text-sm font-semibold text-slate-600 dark:text-slate-300">
              {[game.type, game.platforms, availabilityLabel(game)]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={() => onToggleWishlist(game.game_id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold border ${isLiked ? "bg-rose-500 text-white border-rose-400" : "border-black/10 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"}`}
              >
                <Heart size={16} fill={isLiked ? "currentColor" : "none"} />
                {isLiked ? "On wishlist" : "Add to wishlist"}
              </button>
              <a
                href={youtubeUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold border border-black/10 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
              >
                Trailers on YouTube <ExternalLink size={14} />
              </a>
            </div>
          </div>
        </div>

        {details === null ? (
          <Loader2 className="animate-spin text-blue-500 mx-auto" size={28} />
        ) : (
          (trailers.length > 0 || screenshots.length > 0) && (
            <section>
              {trailers.length > 0 && (
                <>
                  <video
                    key={trailers[trailer]}
                    src={trailers[trailer]}
                    poster={
                      screenshots[0] && thumbnail(screenshots[0], 1080)
                    }
                    controls
                    playsInline
                    preload="none"
                    className="w-full aspect-video rounded-2xl bg-black"
                  />
                  {trailers.length > 1 && (
                    <div className="mt-3 flex gap-2">
                      {trailers.map((url, i) => (
                        <button
                          key={url}
                          onClick={() => setTrailer(i)}
                          aria-pressed={i === trailer}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold ${i === trailer ? "bg-blue-600 text-white" : "bg-black/5 dark:bg-white/10"}`}
                        >
                          Video {i + 1}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              {screenshots.length > 0 && (
                <div className="mt-3 flex gap-3 overflow-x-auto pb-2">
                  {screenshots.map((url, i) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0"
                    >
                      <img
                        src={thumbnail(url, 440)}
                        alt={`Screenshot ${i + 1}`}
                        loading="lazy"
                        className="h-28 aspect-video object-cover rounded-xl bg-black/10"
                      />
                    </a>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-slate-500">
                Trailers and screenshots: PlayStation Store. All rights belong to
                their owners.
              </p>
            </section>
          )
        )}

        {wiki && (
          <section>
            <SectionTitle>About</SectionTitle>
            <p className="leading-relaxed">{wiki.text}</p>
            <p className="mt-2 text-xs text-slate-500">
              Source:{" "}
              <a
                href={wiki.url}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                {wiki.title} on Wikipedia
              </a>
              ,{" "}
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/"
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                CC BY-SA 4.0
              </a>
            </p>
          </section>
        )}

        <section>
          <SectionTitle>Prices by region</SectionTitle>
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {Object.entries(REGIONS).map(([region, { label }]) => {
              const price = game.prices?.[region];
              const recorded = prices.find((row) => row.region === region);
              const discount =
                price && !isFreePrice(price)
                  ? calculateDiscount(
                      parsePrice(price.base),
                      parsePrice(price.discount || price.base),
                    )
                  : 0;
              const productId = details?.store_ids?.[region];
              return (
                <li
                  key={region}
                  className="py-3 flex flex-wrap items-center gap-x-4 gap-y-1"
                >
                  <span
                    className={`flex-1 min-w-40 text-sm ${region === activeRegion ? "font-black" : "font-medium"}`}
                  >
                    {label}
                  </span>
                  {price ? (
                    <>
                      {recorded && recorded.lowest_price < recorded.price && (
                        <span className="text-xs text-slate-500">
                          Lowest {formatPrice(recorded.lowest_price, region)}
                        </span>
                      )}
                      {discount > 0 && (
                        <span className="text-xs text-slate-500">
                          <s>{price.base}</s>{" "}
                          <b className="text-rose-500">-{discount}%</b>
                        </span>
                      )}
                      <b className="dark:text-white">
                        {price.discount || price.base}
                      </b>
                      {productId && (
                        <a
                          href={storeUrl(region, productId)}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 text-sm font-bold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          PS Store <ExternalLink size={13} />
                        </a>
                      )}
                    </>
                  ) : (
                    <span className="text-sm text-slate-500">Not sold here</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {history.length > 1 && (
          <section>
            <SectionTitle>
              Price changes, {REGIONS[activeRegion].label}
            </SectionTitle>
            <ul className="text-sm space-y-1.5">
              {history.map((row) => (
                <li key={row.day} className="flex justify-between">
                  <span className="text-slate-500">
                    {new Date(row.day).toLocaleDateString()}
                  </span>
                  <b>{formatPrice(row.price, activeRegion)}</b>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </dialog>
  );
}
