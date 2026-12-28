from agents.stage04_video_gen import run_stage_04
from agents.stage05_video_edit import run_stage_05


def test_stage04_falls_back_when_image_gen_fails(tmp_path):
    def fail_img(prompt, out_path):
        raise TimeoutError("pollinations timeout")

    pkg = run_stage_04(
        {
            "slug": "test-story",
            "hook": "H",
            "scenes": [
                {"narration": "S1", "visual_prompt": "desk", "highlight_word": "S1"},
                {"narration": "S2", "visual_prompt": "bank", "highlight_word": "S2"},
                {"narration": "S3", "visual_prompt": "smile", "highlight_word": "S3"},
            ],
        },
        tmp_path,
        image_fn=fail_img,
    )
    assert len(pkg["scenes"]) == 3
    assert all(s["fallback"] is True for s in pkg["scenes"])


def test_stage05_produces_mp4_and_thumbnail_paths(tmp_path):
    q = tmp_path / "topics.json"
    q.write_text('{"items": []}')
    out = run_stage_05(
        {"slug": "test-story", "hook": "H", "scenes": []},
        q,
        render_fn=lambda slug: (str(tmp_path / f"{slug}.mp4"), str(tmp_path / f"{slug}.png")),
    )
    assert out["mp4_path"].endswith(".mp4")
    assert out["thumbnail_path"].endswith(".png")
