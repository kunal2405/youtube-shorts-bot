from agents.db import DatabaseClient
from agents.stage06_approval import send_for_approval, handle_approval_action


def test_approval_idempotency_and_rejection_pauses_loop(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s6.db"))
    db.init_schemas()
    send_for_approval(
        db,
        {"render_id": "r1", "slug": "story-1", "mp4_path": "a.mp4", "fact_check": {"risk_level": "low"}},
        telegram_fn=lambda p: {"ok": True},
    )
    first = handle_approval_action(db, "r1", "approve")
    second = handle_approval_action(db, "r1", "approve")
    assert first["transitioned"] is True
    assert second["transitioned"] is False

    send_for_approval(
        db,
        {"render_id": "r2", "slug": "story-2", "mp4_path": "b.mp4", "fact_check": {"risk_level": "low"}},
        telegram_fn=lambda p: {"ok": True},
    )
    rej = handle_approval_action(db, "r2", "reject", feedback="Hook too slow", knowledge_dir=tmp_path)
    assert rej["reroute_stage"] == "stage03"
    assert db.get_pause_state()["paused"] is True
    assert db.get_pause_state()["reason"] == "rejected"
