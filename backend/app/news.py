"""Market news: RSS headlines from Indian business sites, RBI, SEBI and NSE filings, tagged on this computer.

Only the headline, source, time and link are kept and shown (never article text). Each headline gets a
category, the F&O stocks it names, a scope (market / sector / stock) and a rough sentiment from -2 to +2,
from keyword rules. When an Anthropic key is set, ai.py replaces the rough tags with Claude's reading.
"""
from __future__ import annotations

import hashlib
import html
import re
import xml.etree.ElementTree as ET
from datetime import datetime
from email.utils import parsedate_to_datetime

from .clock import IST

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36")

FEEDS = [
    ("ET Markets", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    ("Livemint", "https://www.livemint.com/rss/markets"),
    ("Business Standard", "https://www.business-standard.com/rss/markets-106.rss"),
    ("NDTV Profit", "https://feeds.feedburner.com/ndtvprofit-latest"),
    ("CNBC-TV18", "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml"),
    ("BusinessLine", "https://www.thehindubusinessline.com/markets/feeder/default.rss"),
    ("Google News", "https://news.google.com/rss/search?q=nifty%20OR%20sensex%20when:1d&hl=en-IN&gl=IN&ceid=IN:en"),
    ("RBI", "https://www.rbi.org.in/pressreleases_rss.xml"),
    ("SEBI", "https://www.sebi.gov.in/sebirss.xml"),
    ("NSE filings", "https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml"),
]

# Filings worth a trader's attention (NSE announcement subjects); the rest are routine paperwork.
FILING_SUBJECTS = re.compile(
    r"financial result|outcome of board|acquisition|amalgamation|merger|scheme of arrangement|award of order|"
    r"bagging|receipt of order|order win|credit rating|resignation|fund raising|qualified institutions|buy ?back|"
    r"dividend|bonus|split|insolvency|fraud|default|search|raid|penalty|disinvestment|offer for sale|"
    r"change in (?:management|director)|cessation", re.I)

# ---- categories ------------------------------------------------------------------------------
CATEGORIES = [
    ("RBI & rates", r"\brbi\b|repo rate|monetary policy|\bmpc\b|reserve bank|\bcrr\b|liquidity|rate cut|rate hike"),
    ("Fed & US", r"\bfed\b|\bfomc\b|federal reserve|wall street|nasdaq|\bdow\b|s&p 500|us cpi|us inflation|"
                 r"treasury yield|us jobs|payroll|\bus economy|\btrump\b|white house"),
    ("Crude & commodities", r"\bcrude\b|\bbrent\b|oil price|\bopec\b|\bgold\b|\bsilver\b|copper|commodit"),
    ("Rupee & currency", r"\brupee\b|dollar index|\bforex\b|usd/inr|\bdxy\b"),
    ("FII flows", r"\bfiis?\b|\bfpis?\b|foreign investor|foreign portfolio|\bdiis?\b|foreign fund"),
    ("Economy", r"\bgdp\b|inflation|\bcpi\b|\bwpi\b|\biip\b|\bpmi\b|gst collection|fiscal deficit|trade deficit|"
                r"\bbudget\b|current account|core sector|exports|imports"),
    ("Geopolitics", r"\bwar\b|missile|attack|tension|sanction|tariff|conflict|ceasefire|\belection|geopolit"),
    ("Regulation", r"\bsebi\b|regulator|\bban\b|penalty|probe|\bnclt\b|supreme court|high court|ministry|"
                   r"government approves|cabinet|\bpolicy\b"),
    ("Results", r"\bq[1-4]\b|results?\b|earnings|net profit|profit (?:rises|falls|jumps|drops)|revenue|ebitda|"
                r"guidance|quarterly"),
    ("Deals & corporate", r"acqui|merger|\bstake\b|block deal|bulk deal|buyback|dividend|bonus issue|stock split|"
                          r"bags? order|order win|contract|fund ?rais|\bqip\b|\bipo\b|listing|demerger|"
                          r"outcome of board|credit rating"),
    ("Global", r"\bchina\b|japan|nikkei|hang seng|europe|global market|asian market|world market|\bkospi\b"),
    ("Market wrap", r"\bsensex\b|\bnifty\b|stock market|market today|closing bell|opening bell|markets? live|"
                    r"\bd-street\b|dalal street|market wrap|trade setup"),
]
_CAT_RE = [(name, re.compile(rx, re.I)) for name, rx in CATEGORIES]
MARKET_CATS = {"RBI & rates", "Fed & US", "Crude & commodities", "Rupee & currency", "FII flows", "Economy",
               "Geopolitics", "Global", "Market wrap"}

SECTORS = [
    ("Banks", r"\bbanks?\b|banking|lender|\bnbfc"), ("IT", r"\bit stocks|\bit sector|\bit companies|software|tech stocks"),
    ("Pharma", r"pharma|drug|\busfda\b|healthcare"), ("Auto", r"\bauto\b|automobile|car sales|two-wheeler|\bev\b"),
    ("Metals", r"\bmetal|steel|aluminium|zinc|mining"), ("Energy", r"oil & gas|\bpower\b|energy|refin|\bgas\b"),
    ("FMCG", r"\bfmcg\b|consumer goods"), ("Realty", r"realty|real estate|housing"),
    ("PSU", r"\bpsu\b|public sector|government-owned|state-run"), ("Defence", r"defence|defense"),
    ("Telecom", r"telecom|\b5g\b"), ("Capital goods", r"capital goods|infrastructure|\binfra\b"),
]
_SEC_RE = [(name, re.compile(rx, re.I)) for name, rx in SECTORS]

# ---- sentiment -------------------------------------------------------------------------------
POS = re.compile(
    r"\b(surge[sd]?|soar(?:s|ed)?|jump(?:s|ed)?|rall(?:y|ies|ied)|gain(?:s|ed)?|rises?|rose|climb(?:s|ed)?|"
    r"record high|all-time high|lifetime high|beats?|upgrade[sd]?|outperform|strong|robust|boost(?:s|ed)?|"
    r"approv(?:al|es|ed)|wins?|bags?|rebound(?:s|ed)?|recover(?:s|ed|y)?|inflows?|buying|upbeat|optimis|"
    r"ceasefire|eases?|easing|cools?|higher|green|bullish|positive|upside|expands?|growth)\b", re.I)
NEG = re.compile(
    r"\b(fall(?:s|en)?|fell|slump(?:s|ed)?|plunge[sd]?|drop(?:s|ped)?|decline[sd]?|slide[sd]?|slips?|tumble[sd]?|"
    r"crash(?:es|ed)?|sinks?|sank|lower|misses|missed|downgrade[sd]?|weak(?:ness|er)?|loss(?:es)?|outflows?|"
    r"sell-?off|selling|probe|penalty|ban(?:s|ned)?|raid|war|attack|tariffs?|tension|concerns?|fears?|worr(?:y|ies)|"
    r"slowdown|recession|default|fraud|resign(?:s|ed|ation)|red|bearish|negative|downside|shrinks?|contracts|"
    r"volatil|panic|bleed|crisis|exits?)\b", re.I)
# Moves that are bad for Indian stocks even though the words sound positive (and the reverse).
INVERT = re.compile(r"\b(crude|brent|oil prices?|dollar|dxy|bond yields?|treasury yields?|us yields?|inflation|vix)\b", re.I)
MOVE_UP = re.compile(r"\b(jump(?:s|ed)?|rise[sn]?|rose|surge[sd]?|soar(?:s|ed)?|climb(?:s|ed)?|gain(?:s|ed)?|higher|"
                     r"spike[sd]?|rall(?:y|ies|ied)|hits? (?:a )?(?:\d+-\w+ )?high|firm(?:s|er)?)\b", re.I)
MOVE_DOWN = re.compile(r"\b(fall(?:s|en)?|fell|drop(?:s|ped)?|slide[sd]?|slump(?:s|ed)?|plunge[sd]?|decline[sd]?|lower|"
                       r"eases?|eased|cool(?:s|ed)?|slips?|tumble[sd]?|retreat(?:s|ed)?|hits? (?:a )?(?:\d+-\w+ )?low)\b", re.I)
RATE_CUT = re.compile(r"rate cuts?|cuts? (?:the )?(?:repo|rates?)", re.I)
RATE_HIKE = re.compile(r"rate hikes?|hikes? (?:the )?(?:repo|rates?)", re.I)
FII_SELL = re.compile(r"\b(fii|fpi|foreign investor)s?\b.{0,30}\b(sell|pull|dump|outflow)", re.I)
FII_BUY = re.compile(r"\b(fii|fpi|foreign investor)s?\b.{0,30}\b(buy|pour|inflow|invest)", re.I)
RUPEE_WEAK = re.compile(r"rupee.{0,25}\b(falls?|slips?|weakens?|record low|all-time low|declines?|hits? low)", re.I)
RUPEE_STRONG = re.compile(r"rupee.{0,25}\b(rises?|gains?|strengthens?|jumps?|recovers?)", re.I)

# Common names and short forms that the symbol master's names don't catch.
ALIASES = {
    "SBIN": ["sbi", "state bank of india"], "LT": ["l&t", "larsen"], "M&M": ["m&m", "mahindra & mahindra", "mahindra and mahindra"],
    "BHARTIARTL": ["airtel", "bharti"], "HINDUNILVR": ["hul", "hindustan unilever"], "RELIANCE": ["reliance industries", "ril"],
    "INFY": ["infosys"], "TCS": ["tcs", "tata consultancy"], "HCLTECH": ["hcl tech", "hcltech"], "WIPRO": ["wipro"],
    "TECHM": ["tech mahindra"], "ITC": ["itc"], "ETERNAL": ["eternal", "zomato"], "INDIGO": ["indigo", "interglobe"],
    "TMPV": ["tata motors"], "TATASTEEL": ["tata steel"], "TATACONSUM": ["tata consumer"], "TATAPOWER": ["tata power"],
    "MARUTI": ["maruti"], "SUNPHARMA": ["sun pharma"], "DRREDDY": ["dr reddy", "dr. reddy"], "CIPLA": ["cipla"],
    "HDFCBANK": ["hdfc bank"], "ICICIBANK": ["icici bank"], "KOTAKBANK": ["kotak"], "AXISBANK": ["axis bank"],
    "BAJFINANCE": ["bajaj finance"], "BAJAJFINSV": ["bajaj finserv"], "BAJAJ-AUTO": ["bajaj auto"],
    "ADANIENT": ["adani enterprises"], "ADANIPORTS": ["adani ports"], "ADANIGREEN": ["adani green"],
    "ASIANPAINT": ["asian paints"], "ULTRACEMCO": ["ultratech"], "TITAN": ["titan"], "NESTLEIND": ["nestle"],
    "POWERGRID": ["power grid"], "NTPC": ["ntpc"], "ONGC": ["ongc"], "COALINDIA": ["coal india"], "HINDALCO": ["hindalco"],
    "JSWSTEEL": ["jsw steel"], "GRASIM": ["grasim"], "APOLLOHOSP": ["apollo hospitals"], "EICHERMOT": ["eicher", "royal enfield"],
    "HEROMOTOCO": ["hero motocorp"], "TRENT": ["trent"], "BEL": ["bharat electronics"], "SHRIRAMFIN": ["shriram finance"],
    "JIOFIN": ["jio financial"], "HDFCLIFE": ["hdfc life"], "SBILIFE": ["sbi life"], "MAXHEALTH": ["max healthcare"],
    "BSE": ["bse ltd", "bse shares"], "IDEA": ["vodafone idea", "vi shares"], "PAYTM": ["paytm"], "NYKAA": ["nykaa"],
    "HAL": ["hindustan aeronautics", "hal"], "IRFC": ["irfc"], "LICI": ["lic"], "DMART": ["dmart", "avenue supermarts"],
}
_STOP = {"india", "indian", "bharat", "national", "state", "bank", "power", "tata", "adani", "bajaj", "hdfc", "icici",
         "hindustan", "oil", "steel", "gas", "life", "general", "united", "union", "central", "the", "new", "global",
         "capital", "finance", "financial", "housing", "motors", "industries", "international", "max", "jsw", "aditya",
         "birla", "mahindra", "larsen", "sun", "godrej", "punjab", "canara", "indus", "federal", "bharti", "dr",
         "torrent", "shree", "city", "info", "page", "one", "first", "star", "prestige", "phoenix", "sona", "kei",
         "polycab", "apl", "premier", "asian", "titan", "trent", "eicher"}
_SUFFIX = re.compile(r"\b(limited|ltd\.?|corporation|corp|company|co|india|industries|enterprises|\(india\)|the)\b", re.I)


def _norm(name: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9& ]", " ", _SUFFIX.sub(" ", name.lower()))).strip()


class Tagger:
    """Keyword tagging. Built once from the F&O stock list."""

    def __init__(self, stocks: list) -> None:
        self.names: dict[str, str] = {}               # normalised company name -> symbol (for NSE filings)
        pats: list[tuple[str, str]] = []
        known = {st.symbol for st in stocks}
        for st in stocks:
            n = _norm(st.name)
            if n:
                self.names[n] = st.symbol
            words = n.split()
            if len(words) >= 2 and words[0] not in {"the"}:
                pats.append((" ".join(words[:2]), st.symbol))
            elif len(words) == 1 and len(words[0]) >= 5 and words[0] not in _STOP:
                pats.append((words[0], st.symbol))
        for sym, al in ALIASES.items():
            if sym in known:
                pats += [(a, sym) for a in al]
        pats.sort(key=lambda p: -len(p[0]))          # longest first: "sbi life" before "sbi"
        self.pats = [(re.compile(r"(?<![a-z0-9])" + re.escape(a) + r"(?![a-z0-9])"), s) for a, s in pats]
        # Upper-case tickers written as-is in headlines ("ONGC", "BHEL"), 4+ letters to avoid words.
        self.tickers = {s for s in known if len(s) >= 4 and s.isalpha()}

    def symbols(self, title: str) -> list[str]:
        low, out = title.lower(), []
        taken: list[tuple[int, int]] = []
        for rx, sym in self.pats:
            for m in rx.finditer(low):
                if any(a < m.end() and m.start() < b for a, b in taken):
                    continue
                taken.append((m.start(), m.end()))
                if sym not in out:
                    out.append(sym)
        for w in re.findall(r"\b[A-Z][A-Z&-]{3,}\b", title):
            if w in self.tickers and w not in out:
                out.append(w)
        return out[:6]

    def tag(self, title: str, src: str) -> dict:
        cat = next((name for name, rx in _CAT_RE if rx.search(title)), "Other")
        if src == "RBI":
            cat = "RBI & rates"
        elif src == "SEBI":
            cat = "Regulation"
        elif src == "NSE filings":
            cat = "Results" if re.search(r"result", title, re.I) else "Deals & corporate"
        syms = self.symbols(title)
        sector = next((name for name, rx in _SEC_RE if rx.search(title)), None)
        if syms and cat not in {"Market wrap", "FII flows", "Economy"}:
            scope = "stock"
        elif cat in MARKET_CATS:
            scope = "market"
        elif sector:
            scope = "sector"
        else:
            scope = "stock" if syms else "none"
        return {"cat": cat, "syms": syms, "sector": sector, "scope": scope, "sent": sentiment(title)}


def sentiment(title: str) -> int:
    """-2..+2 for Indian stocks. Rough: counts up/down words, flips them for crude, dollar, yields, inflation."""
    if RATE_CUT.search(title):
        return 1
    if RATE_HIKE.search(title):
        return -1
    if FII_SELL.search(title) or RUPEE_WEAK.search(title):
        return -1
    if FII_BUY.search(title) or RUPEE_STRONG.search(title):
        return 1
    if INVERT.search(title) and not re.search(r"\b(stocks?|shares?|sensex|nifty)\b", title, re.I):
        # crude, the dollar, yields, inflation: only the direction of the move counts, and up is bad for India
        return max(-2, min(2, len(MOVE_DOWN.findall(title)) - len(MOVE_UP.findall(title))))
    pos, neg = len(POS.findall(title)), len(NEG.findall(title))
    return max(-2, min(2, pos - neg))


# ---- RSS parsing -----------------------------------------------------------------------------
def _when(text: str | None) -> datetime | None:
    if not text:
        return None
    text = text.strip()
    try:
        dt = parsedate_to_datetime(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=IST)       # RBI writes IST times without a zone
    except (TypeError, ValueError, IndexError):
        pass
    for fmt in ("%d %b, %Y %z", "%d-%b-%Y %H:%M:%S", "%Y-%m-%dT%H:%M:%S%z", "%d %b %Y %H:%M:%S"):
        try:
            dt = datetime.strptime(text, fmt)
            return dt if dt.tzinfo else dt.replace(tzinfo=IST)
        except ValueError:
            continue
    return None


def news_id(title: str) -> str:
    key = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()[:90]
    return hashlib.sha1(key.encode()).hexdigest()[:16]


def parse_feed(src: str, xml_text: str, tagger: Tagger | None, now: datetime) -> list[dict]:
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    out = []
    for it in root.iter("item"):
        title = html.unescape(it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        when = _when(it.findtext("pubDate")) or now
        if not title:
            continue
        if src == "NSE filings":
            desc = it.findtext("description") or ""
            subject = desc.split("|SUBJECT:")[-1].strip() if "|SUBJECT:" in desc else ""
            if not tagger or not FILING_SUBJECTS.search(subject or desc):
                continue
            sym = tagger.names.get(_norm(title))
            if not sym:
                continue                                        # only filings of F&O stocks
            title = f"{title}: {subject or desc[:120]}"
        if src == "Google News":
            title = re.sub(r"\s+-\s+[^-]{2,40}$", "", title)    # drop the trailing " - Publisher"
        title = re.sub(r"\s+", " ", title)[:300]
        row = {"id": news_id(title), "ts": int(when.timestamp()), "src": src, "title": title, "link": link}
        if tagger:
            row.update(tagger.tag(title, src))
            if src == "NSE filings":
                sym = tagger.names.get(_norm(title.split(":")[0]))
                if sym:
                    row["syms"] = [sym] + [s for s in row["syms"] if s != sym]
                row["scope"] = "stock"
        out.append(row)
    return out
