"""Normalize Hindi/Hinglish text and find spoken numbers in it.

Used to compare the caller's Devanagari script with what STT heard, without
counting script noise (punctuation, nukta, chandrabindu, "30" vs "तीस") as errors.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import yaml

LEXICON_PATH = Path(__file__).resolve().parent / "lexicon.yaml"

NUKTA = "़"
CHANDRABINDU, ANUSVARA = "ँ", "ं"
DECIMAL_MARK = ""  # private-use stand-in for a decimal point while punctuation is removed


def normalize_tokens(text: str) -> list[str]:
    """Lowercase, strip punctuation/symbols, drop nukta, chandrabindu -> anusvara, split."""
    text = unicodedata.normalize("NFD", text)  # splits precomposed nukta letters (ज़ -> ज + ़)
    text = text.replace(NUKTA, "").replace(CHANDRABINDU, ANUSVARA)
    text = unicodedata.normalize("NFC", text).lower()
    text = re.sub(r"(?<=\d),(?=\d)", "", text)  # 22,000 -> 22000
    text = re.sub(r"\b([ap])\.\s*m\b\.?", r"\1m", text)  # p.m. / p. m. -> pm, a.m. -> am
    # Numbers glued to a unit or suffix: 5pm -> 5 pm, 3बजे -> 3 बजे (30-minute: "-" goes below).
    text = re.sub(r"(?<=\d)(?=[^\W\d_])", " ", text)
    text = re.sub(r"(?<=[^\W\d_])(?=\d)", " ", text)
    text = re.sub(r"(?<=\d)\.(?=\d)", DECIMAL_MARK, text)  # keep 3.5 whole
    # Remove punctuation (P*) and symbols (S*) only; Devanagari vowel signs are marks (M*) and stay.
    text = "".join(" " if unicodedata.category(ch)[0] in "PS" else ch for ch in text)
    return text.replace(DECIMAL_MARK, ".").split()


def _keys(words: dict[str, float]) -> dict[str, float]:
    """Normalize dictionary keys the same way as the text."""
    return {normalize_tokens(w)[0]: v for w, v in words.items()}


HINDI_NUMBERS = _keys({
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छह": 6, "छः": 6, "सात": 7,
    "आठ": 8, "नौ": 9, "दस": 10, "ग्यारह": 11, "बारह": 12, "तेरह": 13, "चौदह": 14,
    "पंद्रह": 15, "पन्द्रह": 15, "सोलह": 16, "सत्रह": 17, "अठारह": 18, "उन्नीस": 19,
    "बीस": 20, "इक्कीस": 21, "बाईस": 22, "तेईस": 23, "चौबीस": 24, "पच्चीस": 25, "पचीस": 25,
    "छब्बीस": 26, "सत्ताईस": 27, "अट्ठाईस": 28, "उनतीस": 29, "तीस": 30, "पैंतीस": 35,
    "चालीस": 40, "पैंतालीस": 45, "पचास": 50, "साठ": 60, "सत्तर": 70, "अस्सी": 80, "नब्बे": 90,
})
ENGLISH_NUMBERS = _keys({
    "one": 1, "वन": 1, "two": 2, "टू": 2, "three": 3, "थ्री": 3, "four": 4, "फ़ोर": 4,
    "five": 5, "फ़ाइव": 5, "six": 6, "सिक्स": 6, "seven": 7, "सेवन": 7, "eight": 8,
    "nine": 9, "नाइन": 9, "ten": 10, "टेन": 10, "eleven": 11, "इलेवन": 11, "twelve": 12,
    "ट्वेल्व": 12, "fifteen": 15, "फ़िफ़्टीन": 15, "twenty": 20, "ट्वेंटी": 20, "thirty": 30,
    "थर्टी": 30, "forty": 40, "फ़ोर्टी": 40, "fifty": 50, "फ़िफ़्टी": 50, "sixty": 60, "सिक्सटी": 60,
})
NUMBER_WORDS = {**HINDI_NUMBERS, **ENGLISH_NUMBERS}
MULTIPLIERS = _keys({"हज़ार": 1000, "हजार": 1000, "थाउज़ंड": 1000, "थाउजेंड": 1000,
                     "thousand": 1000, "लाख": 100_000, "सौ": 100, "hundred": 100})
FIXED_FRACTIONS = _keys({"डेढ़": 1.5, "ढाई": 2.5})
PLUS_FRACTION = _keys({"साढ़े": 0.5, "सवा": 0.25})
ENGLISH_TENS = {v for k, v in ENGLISH_NUMBERS.items() if v >= 20}

# These are also ordinary words ("एक बात", "आप दो" = give, "टू" = to), so they only
# count as numbers next to a unit word or after an English tens word ("ट्वेंटी टू").
AMBIGUOUS = set(_keys({"एक": 1, "दो": 2, "टू": 2, "वन": 1}))
UNIT_WORDS = set(_keys(dict.fromkeys([
    "साल", "इयर्स", "ईयर्स", "years", "year", "दिन", "डेज़", "days", "महीना", "महीने", "मंथ",
    "month", "months", "बजे", "पी", "pm", "am", "ए", "हफ्ते", "हफ़्ता", "weeks", "रुपये",
], 0))) | set(MULTIPLIERS)


@dataclass(frozen=True)
class NumberPhrase:
    value: float
    start: int  # token index, inclusive
    end: int  # token index, exclusive
    text: str


def find_numbers(tokens: list[str]) -> list[NumberPhrase]:
    """Spoken or written numbers in normalized tokens: 'साढ़े तीन' -> 3.5, 'बीस हजार' -> 20000."""
    found, i = [], 0
    while i < len(tokens):
        value, j = _number_at(tokens, i)
        if value is None:
            i += 1
            continue
        while j < len(tokens) and tokens[j] in MULTIPLIERS:
            value *= MULTIPLIERS[tokens[j]]
            j += 1
        found.append(NumberPhrase(value, i, j, " ".join(tokens[i:j])))
        i = j
    return found


def _number_at(tokens: list[str], i: int) -> tuple[float | None, int]:
    tok = tokens[i]
    if re.fullmatch(r"\d+(\.\d+)?", tok):
        return float(tok), i + 1
    if tok in FIXED_FRACTIONS:
        return FIXED_FRACTIONS[tok], i + 1
    if tok in PLUS_FRACTION and i + 1 < len(tokens):
        base, j = _number_at(tokens, i + 1)
        return (base + PLUS_FRACTION[tok], j) if base is not None else (None, i + 1)
    if tok not in NUMBER_WORDS or (tok in AMBIGUOUS and not _number_context(tokens, i)):
        return None, i + 1
    value, j = NUMBER_WORDS[tok], i + 1
    if value in ENGLISH_TENS and j < len(tokens) and NUMBER_WORDS.get(tokens[j], 99) < 10:
        value, j = value + NUMBER_WORDS[tokens[j]], j + 1  # twenty two -> 22
    return value, j


def _number_context(tokens: list[str], i: int) -> bool:
    nxt = tokens[i + 1] if i + 1 < len(tokens) else ""
    prev = tokens[i - 1] if i > 0 else ""
    return nxt in UNIT_WORDS or NUMBER_WORDS.get(prev) in ENGLISH_TENS


def canonical_tokens(text: str) -> list[str]:
    """Tokens for WER: normalized, numbers as values ('तीस' -> '30'), and English words
    in Roman script spelled as in the case scripts ('experience' -> 'एक्सपीरियंस')."""
    tokens = normalize_tokens(text)
    out, last = [], 0
    for p in find_numbers(tokens):
        out += tokens[last:p.start] + [format_number(p.value)]
        last = p.end
    out += tokens[last:]
    lexicon = _lexicon()
    return [w for tok in out for w in lexicon.get(tok, [tok])]


def mostly_roman(text: str) -> bool:
    """True if most words are in Roman letters (e.g. Whisper wrote English)."""
    words = normalize_tokens(text)
    roman = sum(bool(re.search(r"[a-z]", w)) for w in words)
    return bool(words) and roman / len(words) > 0.5


@lru_cache(maxsize=1)
def _lexicon() -> dict[str, list[str]]:
    """evaluators/lexicon.yaml, normalized: roman word -> Devanagari token(s)."""
    raw = yaml.safe_load(LEXICON_PATH.read_text(encoding="utf-8")) or {}
    return {str(k).lower(): normalize_tokens(str(v)) for k, v in raw.items()}


def format_number(value: float) -> str:
    return str(int(value)) if value == int(value) else str(value)
