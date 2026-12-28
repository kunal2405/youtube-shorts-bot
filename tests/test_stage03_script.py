from agents.db import DatabaseClient
from agents.stage03_script import run_stage_03


def test_stage03_pauses_loop_on_high_risk_claim(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s3.db"))
    db.init_schemas()

    def mock_llm(prompt, schema):
        if "risk_level" in schema:
            return {"risk_level": "high", "flagged_claims": ["Guaranteed 40% return"]}
        if "hooks" in schema:
            return {"hooks": ["Hook A", "Hook B"], "best_index": 0}
        return {
            "title_banner": "CRYPTO TRAP",
            "hook": "Hook A",
            "character_desc": "young man in blue hoodie",
            "scenes": [
                {
                    "narration": "Hook A",
                    "visual_prompt": "looking at phone at night",
                    "highlight_word": "Hook",
                    "camera": "zoom-in",
                }
            ],
        }

    res = run_stage_03(
        db,
        {"topic": "Crypto"},
        {"hook_style": "story"},
        {"knowledge_files": {}},
        llm_fn=mock_llm,
    )
    assert res["approved_for_render"] is False
    assert db.get_pause_state()["paused"] is True
    assert db.get_pause_state()["reason"] == "risky_claim"
