import re

_ALEF = re.compile(r"[إأآا]")
_STRIP = re.compile(r"[\s\-+()]")


def normalize(s: str) -> str:
    """Same normalization as the frontend mock: Arabic letter variants, case, spacing, phone punctuation."""
    s = (s or "").lower()
    s = _ALEF.sub("ا", s).replace("ى", "ي").replace("ة", "ه")
    return _STRIP.sub("", s)


def normalize_query(q: str) -> str:
    n = normalize(q.strip())
    # "0101…" should match "+20101…"
    return n[1:] if n.startswith("0") else n
