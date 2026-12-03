"""The AI coach: short, plain-English commentary from Claude.

The engine makes every decision (where to mix, which technique, the grade).
The coach only turns those numbers into a couple of sentences a learner can
act on. Without an API key Segue falls back to the engine's own wording, so
the app never breaks during a demo.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from collections.abc import Iterator

from .. import config

log = logging.getLogger("segue.coach")

SYSTEM = """You are the coach inside Segue, a DJ app that teaches people how to mix two songs.
The app's engine has already analysed the tracks and made every decision; you explain them.

Style:
- Two to four short sentences, plain text, no markdown, no lists, no emojis.
- Talk like a calm, encouraging DJ mentor next to the learner in the booth.
- Use concrete musical terms the learner can hear: beats, bars, phrases, bass, kick, vocals, energy.
- Ground every claim in the numbers you are given. Never invent facts about the songs.
- Lead with the single most useful thing to listen for or do."""

_cache: dict[str, str] = {}
_client = None


def available() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


def _get_client():
    global _client
    if _client is None:
        import anthropic
        _client = anthropic.Anthropic()
    return _client


def _stream(prompt: str, fallback: str) -> Iterator[str]:
    key = hashlib.sha1(prompt.encode()).hexdigest()
    if key in _cache:
        yield _cache[key]
        return
    if not available():
        yield fallback
        return
    import anthropic
    parts: list[str] = []
    try:
        with _get_client().beta.messages.stream(
            model=config.COACH_MODEL,
            max_tokens=1024,
            system=SYSTEM,
            output_config={"effort": "low"},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            messages=[{"role": "user", "content": prompt}],
        ) as stream:
            for text in stream.text_stream:
                parts.append(text)
                yield text
        _cache[key] = "".join(parts)
    except (anthropic.APIConnectionError, anthropic.RateLimitError, anthropic.APIStatusError) as e:
        log.warning("coach unavailable: %s", e)
        if not parts:
            yield fallback


def transition(context: dict, fallback: str) -> Iterator[str]:
    prompt = ("Explain this transition to a beginner who is about to try it. Say why this moment works "
              "and what to listen for.\n\n" + json.dumps(context, indent=1))
    return _stream(prompt, fallback)


def performance(context: dict, fallback: str) -> Iterator[str]:
    prompt = ("The learner just performed this transition live. Give feedback: one thing they did well, "
              "then the one change that would raise their score the most next time.\n\n"
              + json.dumps(context, indent=1))
    return _stream(prompt, fallback)
