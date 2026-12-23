from agents.llm_client import generate_json
from agents.stage02_competitor import run_stage_02
from agents.db import DatabaseClient


def test_llm_client_falls_back_on_primary_failure():
    def bad_gemini(p):
        raise RuntimeError("429 quota")

    def good_groq(p):
        return '{"hook_style": "story_twist"}'

    out = generate_json("decode", {"hook_style": "str"}, providers=[bad_gemini, good_groq])
    assert out["hook_style"] == "story_twist"


def test_stage02_picks_highest_outlier_and_decodes_format(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s2.db"))
    db.init_schemas()
    videos = [
        {"id": "v1", "title": "Normal tip", "views": 1000, "subs": 50000},
        {"id": "v2", "title": "He lost $40k in 1 day", "views": 180000, "subs": 50000},
    ]
    res = run_stage_02(
        db,
        ["UC1"],
        yt_fetcher=lambda c: videos,
        llm_fn=lambda p, s: {"hook_style": "loss_story", "beats": 3},
    )
    assert res["winner"]["id"] == "v2"
    assert res["decoded_format"]["hook_style"] == "loss_story"
