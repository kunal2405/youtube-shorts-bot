from pathlib import Path
from agents.db import DatabaseClient, load_global_context


def test_db_schemas_and_pause_state(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "test.db"))
    db.init_schemas()
    state = db.get_pause_state()
    assert state["paused"] is False
    db.set_pause_state(True, "risky_claim")
    assert db.get_pause_state()["paused"] is True
    assert db.get_pause_state()["reason"] == "risky_claim"


def test_load_global_context_counts_30_knowledge_files():
    ctx = load_global_context(Path("."))
    assert ctx["business_info"]["niche"]
    assert ctx["voice_profile"]["voice"]
    assert len(ctx["knowledge_files"]) == 30
