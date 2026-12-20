"""Rule-based parser for free-text warm-item requests.

This is the fallback for the language-model parser planned in P13. It reads English, Hindi and Marathi
(Devanagari and romanised) and turns a sentence into items and quantities. It never calls a model, so it
cannot follow instructions hidden in the text. Rules:

* A quantity is only accepted when it sits right next to the item word. A missing or doubtful quantity is
  never guessed: the item is left out and the reply asks for it.
* Everything returned is a draft. The caller must confirm it before anything is saved.
"""
import re
import unicodedata

MAX_TEXT = 500
MAX_QTY = 500
PARSER_NAME = "rules"


def _n(word):
    return unicodedata.normalize("NFKC", word).lower()


def _set(*words):
    return frozenset(_n(w) for w in words)


def _table(mapping):
    return {_n(word): value for word, value in mapping.items()}


ITEM_WORDS = {
    **dict.fromkeys(_set("blanket", "blankets", "blankit", "kambal", "kambals", "kambl", "kambale",
                         "कंबल", "कम्बल", "कंबले", "कंबलें", "कंबलों", "कांबळ", "कांबळे", "कांबळा",
                         "ब्लँकेट", "ब्लैंकेट", "ब्लँकेट्स"), "BLANKET"),
    **dict.fromkeys(_set("jacket", "jackets", "jaket", "jakit", "coat", "coats", "जैकेट", "जैकेट्स", "जॅकेट",
                         "जॅकेट्स", "जाकीट", "जाकिट", "कोट"), "JACKET"),
    **dict.fromkeys(_set("sweater", "sweaters", "sweatar", "swetar", "स्वेटर", "स्वेटर्स", "स्वेटरें"), "SWEATER"),
}
CHILD_WORDS = _set("child", "children", "kid", "kids", "baby", "babies", "bachche", "bachchon", "bachcha",
                   "bacche", "bachhe", "mulansathi", "mulanche", "mulanna", "बच्चे", "बच्चों", "बच्चा",
                   "मुलांसाठी", "मुलांचे", "मुलांना", "मुले", "मुलं", "लहान")
ADULT_WORDS = _set("adult", "adults", "men", "women", "elderly", "बड़ों", "मोठ्यांसाठी", "मोठ्या")
SEPARATOR_WORDS = _set("and", "aur", "ani", "plus", "also", "और", "आणि", "तथा", "&")
GENERIC_WORDS = _set("clothes", "clothing", "kapde", "garam", "कपडे", "कपड़े", "कपडा")

# Words allowed between a number and the item ("20 warm blankets") and after the item ("blankets x 20").
BEFORE_FILLER = _set("warm", "woolen", "wool", "thick", "extra", "more", "new", "old", "used", "winter",
                     "additional", "pieces", "piece", "pcs", "nos", "units", "of", "garam", "naye", "naya",
                     "jyada", "adhik", "ke", "ka", "की", "के", "गरम", "नए", "नवीन", "उबदार")
AFTER_FILLER = _set("x", "qty", "quantity", "count", "total", "needed", "are", "is", "pieces", "piece", "pcs",
                    "nos", "units", "चाहिए")

HUNDREDS = _set("hundred", "sau", "सौ", "शंभर", "shambhar")
NUMBER_WORDS = _table({
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40,
    "fifty": 50, "sixty": 60, "dozen": 12,
    "ek": 1, "do": 2, "don": 2, "teen": 3, "char": 4, "paanch": 5, "panch": 5, "paach": 5, "chhe": 6,
    "chhah": 6, "chah": 6, "saha": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10, "daha": 10, "gyarah": 11,
    "barah": 12, "pandrah": 15, "pandhra": 15, "bees": 20, "vis": 20, "tees": 30, "chalis": 40, "pachas": 50,
    "pannas": 50, "saath": 60,
    "एक": 1, "दो": 2, "दोन": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाच": 5, "छह": 6, "छः": 6, "सहा": 6,
    "सात": 7, "आठ": 8, "नौ": 9, "नऊ": 9, "दस": 10, "दहा": 10, "ग्यारह": 11, "बारह": 12, "पंद्रह": 15,
    "पंधरा": 15, "बीस": 20, "वीस": 20, "तीस": 30, "चालीस": 40, "पचास": 50, "पन्नास": 50, "साठ": 60,
})
for _word in HUNDREDS:
    NUMBER_WORDS[_word] = 100

LABELS = {"BLANKET": "blankets", "JACKET_ADULT": "adult jackets", "JACKET_CHILD": "child jackets",
          "SWEATER": "sweaters", "JACKET": "jackets"}
DEVANAGARI_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
NOT_FOUND = ("I could not find any blankets, jackets or sweaters in that. Say what you need and how many, "
             "for example: 20 blankets and 10 child jackets.")


def _tokens(text):
    text = unicodedata.normalize("NFKC", text or "")[:MAX_TEXT].lower().translate(DEVANAGARI_DIGITS)
    text = "".join(ch for ch in text if ch == "\n" or not unicodedata.category(ch).startswith("C"))
    text = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", text)           # 1,000 -> 1000
    text = re.sub(r"[,;.\n\r|]+", " | ", text)                      # clause breaks
    text = re.sub(r"[^\w\s|\u0900-\u097F]", " ", text)              # keep Devanagari marks and digits
    text = re.sub(r"(?<=\d)(?=[^\d\s])|(?<=[^\d\s])(?=\d)", " ", text)  # 20blankets -> 20 blankets
    return ["|" if tok in SEPARATOR_WORDS else tok for tok in text.split()]


def _classify(tokens):
    """Turn tokens into (kind, value) entries: sep, item, child, adult, num or word."""
    entries, i = [], 0
    while i < len(tokens):
        tok = tokens[i]
        nxt = tokens[i + 1] if i + 1 < len(tokens) else ""
        if tok == "|":
            entries.append(("sep", None))
        elif re.fullmatch(r"[0-9]+", tok):
            entries.append(("num", int(tok) if len(tok) <= 6 else MAX_QTY * 1000))
        elif tok in ITEM_WORDS:
            entries.append(("item", ITEM_WORDS[tok]))
        elif tok in CHILD_WORDS:
            entries.append(("child", tok))
        elif tok in ADULT_WORDS:
            entries.append(("adult", tok))
        elif tok in NUMBER_WORDS and not (tok == "do" and nxt not in ITEM_WORDS and nxt not in HUNDREDS):
            total = current = 0  # "do" alone is also an English verb, so it counts only before an item or "sau"
            while i < len(tokens) and tokens[i] in NUMBER_WORDS:
                value = NUMBER_WORDS[tokens[i]]
                if value == 100:
                    current = (current or 1) * 100
                else:
                    total, current = total + current, value
                i += 1
            entries.append(("num", total + current))
            continue
        else:
            entries.append(("word", tok))
        i += 1
    return entries


def _quantity_index(entries, at, used):
    """Index of an unclaimed number touching the item at `at`, or None. Never reaches across other words."""
    gap, j = 0, at - 1
    while j >= 0 and gap <= 3:
        kind, value = entries[j]
        if kind == "num":
            if j not in used:
                return j
            break
        if kind in ("sep", "item") or (kind == "word" and value not in BEFORE_FILLER):
            break
        gap, j = gap + 1, j - 1
    gap, j = 0, at + 1
    while j < len(entries) and gap <= 2:
        kind, value = entries[j]
        if kind == "num":
            return None if j in used else j
        if kind != "word" or value not in AFTER_FILLER:
            break
        gap, j = gap + 1, j + 1
    return None


def _audience(entries, at):
    """'child', 'adult' or None, from words just before or after a jacket."""
    found = []
    for step, reach in ((-1, 4), (1, 3)):
        j = at + step
        for _ in range(reach):
            if not 0 <= j < len(entries) or entries[j][0] in ("sep", "item"):
                break
            if entries[j][0] in ("child", "adult"):
                found.append(entries[j][0])
            j += step
    if "adult" in found:
        return "adult"
    return "child" if "child" in found else None


def parse_text(text):
    """Return {"items", "needs_clarification", "assumptions", "parser"} for one sentence."""
    tokens = _tokens(text)
    entries = _classify(tokens)
    totals, missing, too_big, used, assumed_adult = {}, [], [], set(), False
    for at, (kind, base) in enumerate(entries):
        if kind != "item":
            continue
        item_type, label = base, LABELS[base]
        if base == "JACKET":
            who = _audience(entries, at)
            item_type = "JACKET_CHILD" if who == "child" else "JACKET_ADULT"
            label = LABELS[item_type] if who else LABELS["JACKET"]
            assumed_adult = assumed_adult or who is None
        index = _quantity_index(entries, at, used)
        if index is None:
            missing.append(label)
            continue
        used.add(index)
        quantity = entries[index][1]
        if quantity < 1:
            missing.append(label)
        elif quantity > MAX_QTY:
            too_big.append(label)
        else:
            totals[item_type] = totals.get(item_type, 0) + quantity
    items = []
    for item_type, quantity in totals.items():
        if quantity > MAX_QTY:
            too_big.append(LABELS[item_type])
        else:
            items.append({"item_type": item_type, "quantity": quantity})
    messages = [f"How many {label} do you need?" for label in dict.fromkeys(missing)]
    messages += [f"The limit is {MAX_QTY} per request, so enter {label} yourself."
                 for label in dict.fromkeys(too_big)]
    if not items and not messages:
        generic = any(tok in GENERIC_WORDS for tok in tokens)
        messages.append("Please say which items you need: blankets, adult jackets, child jackets or sweaters."
                        if generic else NOT_FOUND)
    assumptions = []
    if assumed_adult and any(i["item_type"] == "JACKET_ADULT" for i in items):
        assumptions.append("Jackets that did not say child were read as adult jackets.")
    return {"items": items, "needs_clarification": " ".join(messages) or None,
            "assumptions": assumptions, "parser": PARSER_NAME}
