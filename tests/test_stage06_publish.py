from agents.db import DatabaseClient
from agents.stage06_publish import run_publish
from agents.stage06_analytics import run_analytics_loop


def test_publish_covers_all_6_platforms_and_analytics_triggers_viral_pause(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "pub.db"))
    db.init_schemas()
    adapters = {
        p: (lambda item, p=p: "ok")
        for p in ["youtube", "instagram", "facebook", "linkedin", "tiktok_bundle", "x_bundle"]
    }
    res = run_publish(db, {"render_id": "r1", "mp4_path": "a.mp4", "caption": "Test"}, adapters=adapters)
    assert len(res) == 6

    fb = tmp_path / "feedback.json"
    fb.write_text('{"hook_weights": {"contrarian": 1.0}}')
    out = run_analytics_loop(
        db,
        [{"views": 50000, "median_views": 5000, "hook_type": "contrarian"}],
        ["Great tip!"],
        fb,
    )
    assert out["viral_alert"] is True
    assert db.get_pause_state()["reason"] == "viral_post"
