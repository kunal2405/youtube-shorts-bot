"""Stage 03: Script Writer, Hooks & Fact Checker (5 agents — Storybook Style)."""

from __future__ import annotations

import re
from typing import Any, Callable

from agents.db import DatabaseClient
from agents.llm_client import generate_json


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return (slug[:48] or "finance-story").strip("-")


def style_learner(context: dict[str, Any]) -> dict[str, str]:
    """Agent 1: Extracts tone, word cadence, and hook style from knowledge/."""
    kf = context.get("knowledge_files", {})
    return {
        "tone.style": kf.get("brand-voice/01-tone.md", "simple, vivid, story-first"),
        "words.style": kf.get("brand-voice/02-words.md", "short 6-12 word sentences, concrete dollars"),
        "hook.style": kf.get("hooks/01-curiosity-gap.md", "curiosity gap + human dilemma"),
    }


def script_writer(
    topic: dict[str, Any],
    decoded_format: dict[str, Any],
    style_profile: dict[str, str],
    llm_fn: Callable[[str, dict[str, Any]], dict[str, Any]],
) -> dict[str, Any]:
    """Agent 2: Drafts an 8-scene illustrated US personal finance story script."""
    schema = {
        "title_banner": "str (4-6 uppercase words for top paper banner)",
        "hook": "str (opening line)",
        "character_desc": "str (consistent main character appearance, e.g. 'young woman in yellow sweater and glasses')",
        "scenes": [
            {
                "narration": "str (8-14 words spoken)",
                "visual_prompt": "str (what is happening visually in this scene)",
                "highlight_word": "str (1-2 key words to highlight red in caption)",
                "camera": "zoom-in|zoom-out|pan-left|pan-right",
            }
        ],
    }
    prompt = (
        f"Write a 45-second US Personal Finance illustrated storybook script on '{topic.get('topic')}'. "
        f"Use format {decoded_format} and style {style_profile}. "
        "Return 8 sequential scenes telling one emotional, relatable character story (hook -> financial mistake/trap -> hidden money rule -> clear payoff -> CTA). "
        "Keep narration punchy and conversational."
    )
    script = llm_fn(prompt, schema)
    script.setdefault("slug", _slugify(str(topic.get("topic", "finance-story"))))
    script.setdefault("category", "FINANCE STORY")
    script.setdefault("hook_type", decoded_format.get("hook_style", "story_open"))
    script.setdefault("title_banner", str(script.get("hook", "THE HIDDEN MONEY RULE"))[:48].upper())
    script.setdefault("character_desc", "young adult in casual sweater, expressive 2D storybook character")
    if not isinstance(script.get("scenes"), list) or not script["scenes"]:
        script["scenes"] = [
            {
                "narration": str(script.get("hook", "She checked her bank app at 2 AM.")),
                "visual_prompt": "sitting at desk at night looking shocked at phone",
                "highlight_word": "2 AM",
                "camera": "zoom-in",
            }
        ]
    return script


def hook_generator(
    topic: dict[str, Any],
    script: dict[str, Any],
    llm_fn: Callable[[str, dict[str, Any]], dict[str, Any]],
) -> list[str]:
    """Agent 3: Generates multiple scroll-stopping hook variations."""
    schema = {"hooks": ["str"], "best_index": "int"}
    prompt = f"Generate 5 short-form opening hooks for topic '{topic.get('topic')}' and script '{script.get('hook')}'."
    res = llm_fn(prompt, schema)
    hooks = res.get("hooks") or [str(script.get("hook", "Stop losing money silently."))]
    return [str(h) for h in hooks]


def hook_scorer(hooks: list[str], feedback_weights: dict[str, float] | None = None) -> str:
    """Agent 4: Scores hooks on curiosity, clarity, and number/tension cues."""
    del feedback_weights
    if not hooks:
        return "Here is the money rule nobody told you."

    def _score(h: str) -> tuple[int, int]:
        has_num = 1 if re.search(r"\$?\d+", h) else 0
        concise = 1 if 4 <= len(h.split()) <= 14 else 0
        return (has_num + concise, -len(h))

    return max(hooks, key=_score)


def fact_checker(
    db: DatabaseClient,
    script: dict[str, Any],
    llm_fn: Callable[[str, dict[str, Any]], dict[str, Any]],
) -> dict[str, Any]:
    """Agent 5: Verifies financial claims and triggers Safeguard #3 on high-risk or invalid output."""
    schema = {"risk_level": "low|medium|high", "flagged_claims": ["str"], "notes": "str"}
    prompt = f"Fact-check all US financial, tax, APY, or IRS claims in this script: {script}"
    try:
        check = llm_fn(prompt, schema)
    except Exception as exc:
        db.set_pause_state(True, "risky_claim")
        return {"risk_level": "high", "flagged_claims": [f"Fact-check error: {exc}"], "notes": "Halted safely"}

    risk = str(check.get("risk_level", "")).lower()
    if risk not in {"low", "medium"}:
        db.set_pause_state(True, "risky_claim")
        check["risk_level"] = "high"
    return check


def run_stage_03(
    db: DatabaseClient,
    topic: dict[str, Any],
    decoded_format: dict[str, Any],
    context: dict[str, Any],
    llm_fn: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run all 5 Stage 03 Script Writer & Hooks agents."""
    fn = llm_fn or generate_json
    style_profile = style_learner(context)
    script = script_writer(topic, decoded_format, style_profile, fn)
    hooks = hook_generator(topic, script, fn)
    winning_hook = hook_scorer(hooks)
    script["hook"] = winning_hook
    if script.get("scenes"):
        script["scenes"][0]["narration"] = winning_hook
    fact_check = fact_checker(db, script, fn)
    approved_for_render = fact_check.get("risk_level") in {"low", "medium"}
    return {
        "approved_for_render": approved_for_render,
        "script": script,
        "winning_hook": winning_hook,
        "fact_check": fact_check,
    }
