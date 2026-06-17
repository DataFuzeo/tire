const BRANDS = [
  "Michelin",
  "Bridgestone",
  "Goodyear",
  "Pirelli",
  "Continental",
  "Toyo Tires",
  "Hankook",
  "BFGoodrich",
  "Dunlop",
  "Yokohama",
];

/** Scrolling red brand ticker bar — matches Simply Tires marquee strip. */
export default function BrandTicker() {
  // Duplicate brands so the scroll looks seamless (two full sets)
  const items = [...BRANDS, ...BRANDS];

  return (
    <div className="bg-[#DF313F] py-3 overflow-hidden select-none" aria-hidden="true">
      <div className="marquee-track">
        {items.map((brand, i) => (
          <span
            key={i}
            className="mx-8 text-xs font-bold uppercase tracking-widest text-white whitespace-nowrap"
          >
            {brand}
            <span className="inline-block w-1 h-1 rounded-full bg-white/60 align-middle mx-3" />
          </span>
        ))}
      </div>
    </div>
  );
}
