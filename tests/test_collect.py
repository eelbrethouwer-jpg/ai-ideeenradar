import io
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collect import TOPICS, build_query, clean_item, collect, previous_urls  # noqa: E402

TODAY = datetime(2026, 12, 1, tzinfo=timezone.utc)
HOME = TOPICS[0]


def repo(number=1, **changes):
    base = {
        "full_name": f"example/home-assistant-{number}",
        "description": "Home Assistant AI automation",
        "html_url": f"https://github.com/example/home-assistant-{number}",
        "stargazers_count": 30,
        "created_at": "2025-01-01T00:00:00Z",
        "pushed_at": "2026-11-30T00:00:00Z",
        "license": {"spdx_id": "MIT"},
    }
    return {**base, **changes}


class CollectorTests(unittest.TestCase):
    def test_search_is_bounded_by_last_push(self):
        query = build_query(HOME.query, HOME.min_stars, TODAY)
        self.assertIn("pushed:>=2026-09-02", query)
        self.assertNotIn("created:", query)

    def test_only_recent_relevant_public_repositories_are_accepted(self):
        self.assertEqual(clean_item(repo(), HOME, TODAY)["license"], "MIT")
        for change in (
            {"html_url": "https://example.com/demo"},
            {"html_url": "https://github.com/example/demo?token=x"},
            {"private": True},
            {"archived": True},
            {"fork": True},
            {"description": ""},
            {"description": "Unrelated novel writing tool", "full_name": "example/novel"},
            {"pushed_at": "2026-06-01T00:00:00Z"},
            {"pushed_at": "invalid"},
        ):
            with self.subTest(change=change):
                self.assertIsNone(clean_item(repo(**change), HOME, TODAY))

    def test_missing_license_is_reported_as_unknown(self):
        self.assertIsNone(clean_item(repo(license=None), HOME, TODAY)["license"])

    def test_design_category_does_not_accept_generic_writing_or_process_tools(self):
        design = TOPICS[4]
        self.assertIsNone(clean_item(repo(description="AI Native novel writing tool"), design, TODAY))
        self.assertIsNone(clean_item(repo(description="Product management and Design Sprint skills"), design, TODAY))
        self.assertIsNotNone(clean_item(repo(description="Build design apps with AI"), design, TODAY))

    def test_unavailable_or_broken_history_fails_instead_of_resetting_new_badges(self):
        with patch("collect.urllib.request.urlopen", side_effect=OSError("offline")):
            with self.assertRaises(OSError):
                previous_urls("https://example.com/previous.json", TODAY)
        with patch("collect.urllib.request.urlopen", return_value=io.BytesIO(b'{"projects":[]}')):
            with self.assertRaises(ValueError):
                previous_urls("https://example.com/previous.json", TODAY)

    def test_unseen_project_first_and_category_coverage(self):
        items = [repo(i, stargazers_count=100 - i) for i in range(5)]
        seen = [item["html_url"] for item in items[:4]]
        with patch("collect.fetch_repositories", side_effect=[items] + [[]] * (len(TOPICS) - 1)):
            result = collect(TODAY, None, seen)
        self.assertEqual(result["projects"][0]["url"], items[4]["html_url"])
        self.assertTrue(result["projects"][0]["new"])
        self.assertEqual(result["coverage"]["Huis"], 4)
        self.assertIn(items[4]["html_url"], result["seen_urls"])
        self.assertEqual(len(result["projects"]), 4)


if __name__ == "__main__":
    unittest.main()
