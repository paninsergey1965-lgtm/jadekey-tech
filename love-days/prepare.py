"""Validate the daily text calendar before publication."""
import json
from datetime import date, timedelta
from pathlib import Path

rows = json.loads(Path(__file__).with_name("calendar.json").read_text(encoding="utf-8"))
previous = None
messages = set()
english_messages = set()
for row in rows:
    day = date.fromisoformat(row["date"])
    text = row["text"].strip()
    if previous and day != previous + timedelta(days=1):
        raise ValueError(f"Missing or out-of-order date before {day}")
    previous = day
    if not text:
        raise ValueError(f"Empty message on {day}")
    english = row.get("en", "").strip()
    if not english or english in english_messages:
        raise ValueError(f"Missing or duplicate English message on {day}")
    english_messages.add(english)
    if day >= date(2026, 12, 2):
        if text in messages:
            raise ValueError(f"Duplicate message on {day}")
        messages.add(text)
if len(messages) < 365:
    raise ValueError("The calendar must contain at least one full year of text messages")
