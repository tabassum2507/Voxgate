from evaluators.hindi_text import canonical_tokens, find_numbers, normalize_tokens


def _values(text: str) -> list[float]:
    return [p.value for p in find_numbers(normalize_tokens(text))]


def test_normalize_strips_punctuation_nukta_and_chandrabindu() -> None:
    assert normalize_tokens("हाँ जी, सैलरी बाईस हज़ार।") == normalize_tokens("हां जी सैलरी बाईस हजार")
    assert normalize_tokens("सेलरी 22,000!") == ["सेलरी", "22000"]


def test_numbers_in_words_digits_and_fractions() -> None:
    assert _values("मेरा साढ़े तीन साल का एक्सपीरियंस है") == [3.5]
    assert _values("नोटिस पीरियड डेढ़ महीना") == [1.5]
    assert _values("सैलरी बाईस हज़ार") == [22000]
    assert _values("आई एक्सपेक्ट ट्वेंटी टू थाउज़ंड") == [22000]
    assert _values("I want thirty five thousand") == [35000]
    assert _values("मंडे 11 बजे") == [11]


def test_ambiguous_words_need_number_context() -> None:
    assert _values("सैलरी जितना आप दो") == []  # दो = "give"
    assert _values("एक बात बताओ") == []
    assert _values("आई मूव्ड टू एन ई-कॉमर्स") == []  # टू = "to"
    assert _values("दो साल") == [2]


def test_canonical_tokens_make_words_and_digits_equal() -> None:
    assert canonical_tokens("नोटिस तीस दिन का है।") == canonical_tokens("नोटिस 30 दिन का है")
