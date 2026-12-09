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


def test_numbers_split_from_attached_units() -> None:
    assert normalize_tokens("5pm") == ["5", "pm"]
    assert normalize_tokens("at 3PM") == ["at", "3", "pm"]
    assert normalize_tokens("22,000") == ["22000"]
    assert normalize_tokens("a 30-minute call") == ["a", "30", "minute", "call"]
    assert normalize_tokens("11बजे") == ["11", "बजे"]
    assert normalize_tokens("3.5 साल") == ["3.5", "साल"]  # decimals stay whole


def test_am_pm_spellings_are_equal() -> None:
    for pm in ("5 pm", "5pm", "5 PM", "5 p.m.", "5 P.M.", "5 p. m."):
        assert normalize_tokens(pm) == ["5", "pm"], pm
    for am in ("10 am", "10am", "10 a.m.", "10 A.M."):
        assert normalize_tokens(am) == ["10", "am"], am


def test_q5_five_pm_is_not_a_mishearing() -> None:
    from evaluators.audio_checks import number_mishearings, wer

    said, heard = "Okay, Wednesday 5 pm then.", "Okay, Wednesday 5pm then."
    assert wer(said, heard) == 0.0
    assert number_mishearings({"turn": 6, "caller_script": said, "heard_text": heard}) == []
    assert canonical_tokens("Wednesday 5 p.m.") == canonical_tokens("Wednesday 5PM")
