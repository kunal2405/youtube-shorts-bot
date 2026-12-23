from agents.db import DatabaseClient
from agents.stage01_researcher import run_stage_01


def test_stage01_ranks_topics_and_survives_failed_feed(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s1.db"))
    db.init_schemas()

    def failing_reddit():
        raise RuntimeError("HTTP 429")

    mock_fetchers = {
        "reddit": failing_reddit,
        "trends": lambda: [{"topic": "High Yield Savings 2026", "spike_ratio": 3.4}],
        "youtube": lambda: [{"topic": "Why 401k Fees Eat 30%", "velocity": 12000}],
        "keywords": lambda q: ["high yield savings account rules"],
    }
    ctx = {"business_info": {"niche": "personal finance", "keywords": ["savings", "401k"]}}
    ranked = run_stage_01(db, ctx, fetchers=mock_fetchers)
    assert len(ranked) >= 1
    assert ranked[0]["score"] >= 70
