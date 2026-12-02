from __future__ import annotations

import os


def gemini_api_key() -> str | None:
    value = os.getenv("GEMINI_API_KEY", "").strip()
    if not value or value.lower().startswith("replace_with_"):
        return None
    return value
