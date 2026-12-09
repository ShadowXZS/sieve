#!/usr/bin/env python3
"""
High-realism, O(1)-memory Google Ads Search Terms Report CSV generator (USD).
Reproduces real Google Ads UI export quirks, linguistic query variety,
fractional DDA conversions, Search Partner URLs, and exact Decimal accounting.
"""

import argparse
import csv
import math
import random
from decimal import Decimal, ROUND_HALF_EVEN

CENT = Decimal("0.01")
ZERO = Decimal("0.00")

CAMPAIGN_STRUCTURE = [
    ("Search - US - Brand - Exact", ["Brand - Core", "Brand - Product Lines"]),
    ("Search - US - NonBrand - Exact", ["Exact - Ergonomic Seating", "Exact - Desks & Accessories", "Exact - Audio"]),
    ("Search - US - NonBrand - Phrase", ["Phrase - Office Furniture", "Phrase - Home Gym", "Phrase - Coffee Gear"]),
    ("Search - US - NonBrand - Broad", ["Broad - Discovery & Auto", "Broad - Competitor Conquest"]),
    ("Search - US - Dynamic Search Ads", ["DSA - All Product Pages", "DSA - Category Catch-All"]),
]

PRODUCTS = [
    ("ergonomic office chair", ["ergonimic office chair", "ergonomic desk chair", "mesh task chair"]),
    ("standing desk", ["sit stand desk", "standing desk converter", "electric standing desk"]),
    ("noise cancelling headphones", ["wireless headphones", "anc headphons", "over ear headphones"]),
    ("mechanical keyboard", ["mech keyboard", "wireless mechanical keyboard", "tactile keyboard"]),
    ("espresso machine", ["home espresso maker", "expresso machine", "semi automatic espresso"]),
    ("adjustable dumbbells", ["select tech dumbbells", "adjustable dumbells", "home gym dumbbells"]),
    ("running shoes", ["runing shoes", "marathon running shoes", "stability running shoes"]),
    ("ultrawide monitor", ["34 inch curved monitor", "ultrawide gaming monitor", "usb c monitor"]),
    ("air purifier", ["hepa air purifier", "bedroom air purifier", "air purifer"]),
    ("pour over coffee maker", ["chemex style coffee maker", "glass pour over", "drip coffee brewer"]),
]

BRANDS = ["aeroflex", "lumina", "kinetix", "veloce", "nordicpro", "zenithgear"]
COMPETITORS = ["herman miller", "steelcase", "secretlab", "bose", "sony", "breville", "bowflex", "hoka"]
CITIES = ["new york", "chicago", "austin", "seattle", "denver", "boston", "san diego", "atlanta", "near me"]

COMMERCIAL_MODIFIERS = [
    "buy", "best", "top rated", "pro", "2026", "online", "store", "official site",
    "sale", "discount code", "free shipping", "in stock", "bundle", "reviews",
]

SAFE_LIST_COLLISIONS = [
    "clearance", "discontinued", "replacement parts", "used", "refurbished",
    "warranty claim", "outlet", "vintage", "broken", "spare cylinder", "ear pads only",
]

STOPWORD_QUERIES = [
    "chair for lower back pain",
    "shoes for flat feet and plantar fasciitis",
    "headphones with detachable boom mic",
    "desk with built in cable management",
    "keyboard for mac and windows switch",
    "machine with integrated burr grinder",
    "purifier for large master bedroom",
    "dumbbells with heavy duty stand",
    "monitor with 90w usb c power delivery",
    "shoes in extra wide 4e width",
]

POISON_ROOTS = [
    "free", "manual", "pdf", "repair", "jobs", "salary", "cheap",
    "torrent", "diy", "schematic", "drivers", "forum", "reddit",
    "wikipedia", "definition", "how to build", "stl file", "youtube",
]

BLEEDER_INTENTS = [
    "vs", "alternatives", "reddit", "under 50", "how to fix",
    "dimensions", "weight limit", "assembly instructions", "comparison", "consumer reports",
]

SEARCH_PARTNER_DOMAINS = [
    "www.officegearlab.com/reviews/best-chairs",
    "www.techbuyerforum.org/threads/desk-setup-2026",
    "www.homegymdigest.net/guides/adjustable-weights",
    "www.audiophileweekly.com/comparisons/anc-models",
    "www.coffeebrewershub.com/tutorials/dial-in-shots",
]

DDA_CONVERSION_FRACTIONS = [
    Decimal("0.25"), Decimal("0.33"), Decimal("0.50"), Decimal("0.67"),
    Decimal("0.75"), Decimal("1.00"), Decimal("1.25"), Decimal("1.50"),
    Decimal("2.00"), Decimal("2.33"), Decimal("3.00"),
]

STRESS_CPCS = [
    Decimal("0.33"), Decimal("0.67"), Decimal("1.17"), Decimal("2.09"),
    Decimal("0.07"), Decimal("1.33"), Decimal("2.67"), Decimal("0.19"),
]


def q2(val: Decimal) -> Decimal:
    return val.quantize(CENT, rounding=ROUND_HALF_EVEN)


def fmt_int(val: int, use_commas: bool) -> str:
    return f"{val:,}" if use_commas else str(val)


def fmt_dec(val: Decimal, use_commas: bool) -> str:
    quantized = q2(val)
    return f"{quantized:,.2f}" if use_commas else f"{quantized:.2f}"


class RealisticGoogleAdsSynthesizer:
    def __init__(self, seed: int, target_cpa: Decimal = Decimal("48.00")):
        self.rng = random.Random(seed)
        self.target_cpa = target_cpa
        self._poison_weights = [1.0 / (i + 1) ** 1.18 for i in range(len(POISON_ROOTS))]

    def _pick_product(self) -> tuple[str, str]:
        canonical, variants = self.rng.choice(PRODUCTS)
        # 25% chance of realistic user misspelling or close variant phrasing
        chosen = self.rng.choice(variants) if self.rng.random() < 0.25 else canonical
        return canonical, chosen

    def _pick_campaign(self, tier: str) -> tuple[str, str]:
        if tier == "brand":
            camp, groups = CAMPAIGN_STRUCTURE[0]
        elif tier == "exact":
            camp, groups = CAMPAIGN_STRUCTURE[1]
        elif tier == "phrase":
            camp, groups = CAMPAIGN_STRUCTURE[2]
        elif tier == "broad":
            camp, groups = CAMPAIGN_STRUCTURE[3]
        else:
            camp, groups = self.rng.choice(CAMPAIGN_STRUCTURE[2:])
        return camp, self.rng.choice(groups)

    def _finalize_metrics(
        self,
        clicks: int,
        cpc: Decimal,
        conversions: Decimal,
        aov: Decimal,
        ctr_min: float,
        ctr_max: float,
    ) -> tuple[int, int, Decimal, Decimal, Decimal, Decimal]:
        ctr = self.rng.uniform(ctr_min, ctr_max)
        impressions = max(clicks, int(math.ceil(clicks / ctr)))
        cost = q2(Decimal(clicks) * cpc)

        if conversions > ZERO:
            cost_per_conv = q2(cost / conversions)
            conv_value = q2(conversions * aov)
        else:
            cost_per_conv = ZERO
            conv_value = ZERO

        return impressions, clicks, cost, conversions, cost_per_conv, conv_value

    def generate_row(self, index: int) -> tuple[str, str, str, str, int, int, Decimal, Decimal, Decimal, Decimal]:
        bucket = index % 20

        # ---------------------------------------------------------------------
        # 1. PROFITABLE CORE (15%: buckets 0, 1, 2)
        # Includes Brand terms, High-Intent Product Queries, Geo-Local, and DDA Fractions
        # ---------------------------------------------------------------------
        if bucket in (0, 1, 2):
            canonical, query_base = self._pick_product()
            style = index % 5

            if style == 0:
                brand = self.rng.choice(BRANDS)
                term = f"{brand} {query_base}"
                match_type = "Exact match"
                camp, ad_group = self._pick_campaign("brand")
                ctr_range = (0.09, 0.22)
            elif style == 1:
                mod = self.rng.choice(COMMERCIAL_MODIFIERS)
                term = f"{mod} {query_base}" if self.rng.random() < 0.5 else f"{query_base} {mod}"
                match_type = self.rng.choice(["Exact match", "Exact match (close variant)"])
                camp, ad_group = self._pick_campaign("exact")
                ctr_range = (0.05, 0.12)
            elif style == 2:
                city = self.rng.choice(CITIES)
                term = f"{query_base} {city}"
                match_type = "Phrase match"
                camp, ad_group = self._pick_campaign("phrase")
                ctr_range = (0.045, 0.10)
            elif style == 3:
                sku = f"{self.rng.choice(['pro', 'x', 'mk', 'v'])}{self.rng.randint(100, 999)}"
                term = f"{self.rng.choice(BRANDS)} {sku} {canonical.split()[-1]}"
                match_type = "Exact match (close variant)"
                camp, ad_group = self._pick_campaign("exact")
                ctr_range = (0.06, 0.14)
            else:
                term = f"best {query_base} for home office"
                match_type = "Phrase match (close variant)"
                camp, ad_group = self._pick_campaign("phrase")
                ctr_range = (0.04, 0.09)

            clicks = self.rng.randint(12, 165)
            # Mix whole conversions with realistic Data-Driven Attribution fractional conversions
            if self.rng.random() < 0.35:
                conversions = self.rng.choice(DDA_CONVERSION_FRACTIONS)
            else:
                conv_int = max(1, int(round(clicks * self.rng.uniform(0.055, 0.13))))
                conversions = Decimal(f"{conv_int}.00")

            max_cpc = (self.target_cpa * Decimal("0.72") * conversions) / Decimal(clicks)
            cpc = max(Decimal("0.42"), q2(max_cpc * Decimal(str(round(self.rng.uniform(0.50, 0.92), 3)))))
            aov = Decimal(f"{self.rng.randint(65, 240)}.{self.rng.choice(['00', '49', '95', '99'])}")
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(
                clicks, cpc, conversions, aov, ctr_range[0], ctr_range[1]
            )
            return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        # ---------------------------------------------------------------------
        # 2. DIMINISHING RETURN & DEAD ZONE (15%: buckets 3, 4, 5)
        # Competitor conquesting & generic broad terms with elevated CPA (1.2x - 2.6x target)
        # ---------------------------------------------------------------------
        if bucket in (3, 4, 5):
            canonical, query_base = self._pick_product()
            if self.rng.random() < 0.35:
                comp = self.rng.choice(COMPETITORS)
                term = f"{comp} {canonical.split()[-1]} alternative"
                camp, ad_group = CAMPAIGN_STRUCTURE[3][0], CAMPAIGN_STRUCTURE[3][1][1]
            else:
                term = f"{query_base} {self.rng.choice(['comparison', 'price', 'top 10', 'worth it', 'sale'])}"
                camp, ad_group = self._pick_campaign("broad")

            match_type = self.rng.choice(["Broad match", "Phrase match (close variant)"])
            conversions = self.rng.choice([Decimal("1.00"), Decimal("2.00"), Decimal("0.50"), Decimal("1.50")])
            clicks = self.rng.randint(24, 72)
            mult = Decimal(str(round(self.rng.uniform(1.25, 2.55), 2)))
            cpc = q2((self.target_cpa * mult * conversions) / Decimal(clicks))
            aov = Decimal(f"{self.rng.randint(50, 115)}.00")
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, conversions, aov, 0.020, 0.052)
            return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        # ---------------------------------------------------------------------
        # 3. HIGH-CLICK ZERO-CONVERSION BLEEDERS (10%: buckets 6, 7)
        # Includes competitor brand traps, research queries, and Search Partner URLs
        # ---------------------------------------------------------------------
        if bucket in (6, 7):
            canonical, query_base = self._pick_product()
            if self.rng.random() < 0.12:
                # Real Google Ads Search Partner directory URL appearing as a search term
                base_url = self.rng.choice(SEARCH_PARTNER_DOMAINS)
                term = f"{base_url}?page={index % 40}"
            elif self.rng.random() < 0.35:
                term = f"{self.rng.choice(COMPETITORS)} {canonical}"
            else:
                term = f"{query_base} {self.rng.choice(BLEEDER_INTENTS)}"

            match_type = self.rng.choice(["Broad match", "Phrase match (close variant)"])
            camp, ad_group = self._pick_campaign("any")
            clicks = self.rng.randint(6, 48)
            cpc = q2(Decimal(str(round(self.rng.uniform(1.25, 5.10), 2))))
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, ZERO, ZERO, 0.012, 0.038)
            return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        # ---------------------------------------------------------------------
        # 4. FRAGMENTED SUB-CLICK LONG TAIL (45%: buckets 8..16)
        # Zipf-distributed 1-2 click queries with poisoned n-grams & DSA catch-alls
        # ---------------------------------------------------------------------
        if 8 <= bucket <= 16:
            root = self.rng.choices(POISON_ROOTS, weights=self._poison_weights, k=1)[0]
            canonical, query_base = self._pick_product()
            tail_num = index // 20
            variant = index % 6

            if variant == 0:
                term = f"{root} {query_base} {tail_num}"
            elif variant == 1:
                term = f"{query_base} {root} download {tail_num}"
            elif variant == 2:
                term = f"how to get {root} {canonical} {tail_num}"
            elif variant == 3:
                term = f"{self.rng.choice(COMPETITORS)} {canonical} {root} {tail_num}"
            elif variant == 4:
                term = f"{canonical} {root} reddit {tail_num}"
            else:
                term = f"where to find {root} {query_base} {tail_num}"

            match_type = self.rng.choice(["Broad match", "Phrase match (close variant)"])
            camp, ad_group = self._pick_campaign("any")
            clicks = 1 if self.rng.random() < 0.80 else 2
            cpc = (
                self.rng.choice(STRESS_CPCS)
                if self.rng.random() < 0.30
                else q2(Decimal(str(round(self.rng.uniform(0.28, 2.65), 2))))
            )
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, ZERO, ZERO, 0.007, 0.030)
            return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        # ---------------------------------------------------------------------
        # 5. COLLISION & MATCH-DILUTION PAIRS (15%: buckets 17, 18, 19)
        # Safe-list collisions, Exact vs Broad CPC dilution, stopwords, & decimal stressors
        # ---------------------------------------------------------------------
        sub = index % 4
        if sub == 0:
            # Safe-list collision: shares profitable root token + non-converting modifier
            canonical, _ = self._pick_product()
            mod = self.rng.choice(SAFE_LIST_COLLISIONS)
            term = f"{canonical} {mod}"
            match_type = "Phrase match"
            camp, ad_group = self._pick_campaign("phrase")
            clicks = self.rng.randint(4, 19)
            cpc = q2(Decimal(str(round(self.rng.uniform(0.90, 2.80), 2))))
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, ZERO, ZERO, 0.018, 0.048)
            return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        if sub == 1:
            # Match dilution: identical core query across Exact (low CPC) vs Broad (1.3x-1.9x CPC)
            canonical, _ = self._pick_product()
            is_exact = (index // 4) % 2 == 0
            base_cpc = Decimal("1.18")
            if is_exact:
                match_type = "Exact match"
                cpc = base_cpc
                camp, ad_group = CAMPAIGN_STRUCTURE[1][0], CAMPAIGN_STRUCTURE[1][1][0]
                clicks = self.rng.randint(16, 44)
                conversions = Decimal("2.00")
            else:
                match_type = "Broad match"
                inflation = Decimal(str(round(self.rng.uniform(1.32, 1.88), 2)))
                cpc = q2(base_cpc * inflation)
                camp, ad_group = CAMPAIGN_STRUCTURE[3][0], CAMPAIGN_STRUCTURE[3][1][0]
                clicks = self.rng.randint(16, 44)
                conversions = Decimal("1.00")
            aov = Decimal("94.99")
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, conversions, aov, 0.035, 0.088)
            return canonical, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        if sub == 2:
            # Stopword co-occurrence: high-converting queries containing prepositions/articles
            term = self.rng.choice(STOPWORD_QUERIES)
            match_type = self.rng.choice(["Exact match", "Phrase match"])
            camp, ad_group = self._pick_campaign("exact")
            clicks = self.rng.randint(14, 52)
            conversions = Decimal(f"{max(1, clicks // 11)}.00")
            cpc = q2(Decimal(str(round(self.rng.uniform(0.82, 1.90), 2))))
            aov = Decimal("129.00")
            imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, conversions, aov, 0.042, 0.095)
            return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val

        # Decimal precision stressors: repeating non-binary fractions & fractional DDA conversions
        canonical, _ = self._pick_product()
        term = f"{canonical} series {index % 89}"
        match_type = "Exact match (close variant)"
        camp, ad_group = self._pick_campaign("exact")
        clicks = self.rng.choice([3, 7, 9, 11, 13])
        cpc = self.rng.choice(STRESS_CPCS)
        conversions = Decimal("0.33") if clicks >= 9 else ZERO
        aov = Decimal("66.67")
        imp, clk, cost, conv, cpa, val = self._finalize_metrics(clicks, cpc, conversions, aov, 0.030, 0.072)
        return term, match_type, camp, ad_group, imp, clk, cost, conv, cpa, val


def generate_google_ads_csv(
    output_path: str,
    rows: int,
    seed: int = 42,
    include_preamble: bool = True,
    include_totals: bool = True,
    format_commas: bool = True,
    with_bom: bool = True,
) -> None:
    synthesizer = RealisticGoogleAdsSynthesizer(seed=seed)

    total_impressions = 0
    total_clicks = 0
    total_cost = ZERO
    total_conversions = ZERO
    total_conv_value = ZERO

    headers = [
        "Search term",
        "Match type",
        "Campaign",
        "Ad group",
        "Impressions",
        "Clicks",
        "Cost",
        "Conversions",
        "Cost / conv.",
        "Conv. value",
    ]

    # Real Google Ads UI CSV downloads include a UTF-8 BOM (utf-8-sig)
    encoding = "utf-8-sig" if with_bom else "utf-8"

    with open(output_path, mode="w", newline="", encoding=encoding) as fh:
        writer = csv.writer(fh, quoting=csv.QUOTE_MINIMAL, lineterminator="\n")

        if include_preamble:
            writer.writerow(["Search terms report"])
            writer.writerow(["December 1, 2026 - December 30, 2026"])

        writer.writerow(headers)

        for idx in range(rows):
            (
                term,
                match_type,
                camp,
                ad_group,
                imp,
                clk,
                cost,
                conv,
                cpa,
                val,
            ) = synthesizer.generate_row(idx)

            total_impressions += imp
            total_clicks += clk
            total_cost += cost
            total_conversions += conv
            total_conv_value += val

            writer.writerow(
                [
                    term,
                    match_type,
                    camp,
                    ad_group,
                    fmt_int(imp, format_commas),
                    fmt_int(clk, format_commas),
                    fmt_dec(cost, format_commas),
                    fmt_dec(conv, format_commas),
                    fmt_dec(cpa, format_commas),
                    fmt_dec(val, format_commas),
                ]
            )

        if include_totals:
            total_cpa = q2(total_cost / total_conversions) if total_conversions > ZERO else ZERO

            # Real Google Ads exports include an "Other search terms" privacy-threshold row
            other_imp = int(round(total_impressions * 0.14))
            other_clk = int(round(total_clicks * 0.11))
            other_cost = q2(total_cost * Decimal("0.11"))
            other_conv = q2(total_conversions * Decimal("0.09"))
            other_cpa = q2(other_cost / other_conv) if other_conv > ZERO else ZERO
            other_val = q2(total_conv_value * Decimal("0.09"))

            search_imp = total_impressions + other_imp
            search_clk = total_clicks + other_clk
            search_cost = total_cost + other_cost
            search_conv = total_conversions + other_conv
            search_cpa = q2(search_cost / search_conv) if search_conv > ZERO else ZERO
            search_val = total_conv_value + other_val

            footer_rows = [
                (
                    "Total: Filtered search terms",
                    total_impressions,
                    total_clicks,
                    total_cost,
                    total_conversions,
                    total_cpa,
                    total_conv_value,
                ),
                (
                    "Total: Other search terms",
                    other_imp,
                    other_clk,
                    other_cost,
                    other_conv,
                    other_cpa,
                    other_val,
                ),
                (
                    "Total: Search",
                    search_imp,
                    search_clk,
                    search_cost,
                    search_conv,
                    search_cpa,
                    search_val,
                ),
                (
                    "Total: Account",
                    search_imp,
                    search_clk,
                    search_cost,
                    search_conv,
                    search_cpa,
                    search_val,
                ),
            ]

            for label, f_imp, f_clk, f_cost, f_conv, f_cpa, f_val in footer_rows:
                writer.writerow(
                    [
                        label,
                        " --",
                        " --",
                        " --",
                        fmt_int(f_imp, format_commas),
                        fmt_int(f_clk, format_commas),
                        fmt_dec(f_cost, format_commas),
                        fmt_dec(f_conv, format_commas),
                        fmt_dec(f_cpa, format_commas),
                        fmt_dec(f_val, format_commas),
                    ]
                )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate 1:1 authentic Google Ads Search Terms CSV exports (USD)."
    )
    parser.add_argument(
        "--rows",
        type=int,
        default=100000,
        help="Number of search term rows to generate (default: 100000).",
    )
    parser.add_argument(
        "--output",
        type=str,
        default="google_ads_search_terms_100k.csv",
        help="Output .csv path (default: google_ads_search_terms_100k.csv).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Deterministic PRNG seed (default: 42).",
    )
    parser.add_argument(
        "--no-preamble",
        action="store_true",
        help="Omit the 2-line Google Ads report title & date range preamble.",
    )
    parser.add_argument(
        "--no-totals",
        action="store_true",
        help="Omit the 4 Google Ads summary footer rows.",
    )
    parser.add_argument(
        "--no-commas",
        action="store_true",
        help="Disable thousands comma formatting on numbers.",
    )
    parser.add_argument(
        "--no-bom",
        action="store_true",
        help="Write plain UTF-8 without the native Google Ads UTF-8 BOM.",
    )
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    if args.rows < 1:
        raise SystemExit("--rows must be >= 1")
    generate_google_ads_csv(
        output_path=args.output,
        rows=args.rows,
        seed=args.seed,
        include_preamble=not args.no_preamble,
        include_totals=not args.no_totals,
        format_commas=not args.no_commas,
        with_bom=not args.no_bom,
    )