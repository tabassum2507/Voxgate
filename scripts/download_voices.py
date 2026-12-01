"""Download the Piper voices Voxgate needs into models/piper/.

Usage: python scripts/download_voices.py
Checks Piper's voice catalog first and tells you if a Hindi voice is missing.
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

BASE_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main"
OUT_DIR = Path(__file__).resolve().parent.parent / "models" / "piper"

# Priya (agent) is female; callers use a male voice so the two are easy to tell apart.
WANTED = {
    "agent": "hi_IN-priyamvada-medium",
    "caller": "hi_IN-pratham-medium",
    "caller_en": "en_US-ryan-medium",  # English-language cases
}
ENGLISH_FALLBACK = {
    "agent": "en_US-amy-medium",
    "caller": "en_US-ryan-medium",
    "caller_en": "en_US-ryan-medium",
}


def fetch_catalog() -> dict:
    with urllib.request.urlopen(f"{BASE_URL}/voices.json", timeout=30) as resp:
        return json.load(resp)


def download(url: str, dest: Path) -> None:
    if dest.exists():
        print(f"  already have {dest.name}")
        return
    print(f"  downloading {dest.name} ...")
    tmp = dest.with_suffix(dest.suffix + ".part")
    urllib.request.urlretrieve(url, tmp)
    tmp.replace(dest)


def download_voice(catalog: dict, key: str) -> None:
    for rel_path in catalog[key]["files"]:
        if rel_path.endswith((".onnx", ".onnx.json")):
            download(f"{BASE_URL}/{rel_path}", OUT_DIR / Path(rel_path).name)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    catalog = fetch_catalog()

    hindi = sorted(k for k in catalog if k.startswith("hi_"))
    if hindi:
        print(f"Piper has Hindi voices: {', '.join(hindi)}")
    else:
        print("Piper has NO Hindi voice. Falling back to English voices;")
        print("update tts.agent_voice / tts.caller_voice in config.yaml to match.")

    for role, key in WANTED.items():
        if key not in catalog:
            print(f"'{key}' is not in Piper's catalog; using {ENGLISH_FALLBACK[role]} for {role}.")
            key = ENGLISH_FALLBACK[role]
        print(f"{role} voice: {key}")
        download_voice(catalog, key)

    print(f"Done. Voices are in {OUT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
