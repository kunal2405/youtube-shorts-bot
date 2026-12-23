from agents.db import DatabaseClient
from agents.orchestrator import run_pipeline


def test_orchestrator_blocks_when_paused(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "orch.db"))
    db.init_schemas()
    db.set_pause_state(True, "rejected")
    res = run_pipeline("generate", db)
    assert res["status"] == "paused"
    assert res["reason"] == "rejected"
