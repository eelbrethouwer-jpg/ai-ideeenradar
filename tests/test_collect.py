import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collect import clean_item, collect  # noqa: E402


class CleanItemTests(unittest.TestCase):
    def test_only_public_github_repo_links_are_accepted(self):
        base = {
            "full_name": "example/demo",
            "description": "A demo",
            "html_url": "https://github.com/example/demo",
            "stargazers_count": 30,
            "created_at": "2026-01-01T00:00:00Z",
            "pushed_at": "2026-11-30T00:00:00Z",
        }
        self.assertIsNotNone(clean_item(base, "Huis"))
        for change in (
            {"html_url": "https://example.com/demo"},
            {"html_url": "https://github.com/example/demo?token=x"},
            {"private": True},
            {"archived": True},
            {"fork": True},
            {"description": ""},
        ):
            with self.subTest(change=change):
                self.assertIsNone(clean_item({**base, **change}, "Huis"))

    def test_unseen_project_is_shown_before_old_results(self):
        items = [
            {
                "full_name": f"example/project-{i}",
                "description": "A useful AI tool",
                "html_url": f"https://github.com/example/project-{i}",
                "stargazers_count": 100 - i,
                "created_at": "2026-01-01T00:00:00Z",
                "pushed_at": "2026-11-30T00:00:00Z",
            }
            for i in range(5)
        ]
        seen = [item["html_url"] for item in items[:4]]
        with patch("collect.fetch_repositories", return_value=items):
            result = collect(datetime(2026, 12, 1, tzinfo=timezone.utc), None, seen)
        self.assertEqual(result["projects"][0]["url"], items[4]["html_url"])
        self.assertTrue(result["projects"][0]["new"])
        self.assertIn(items[4]["html_url"], result["seen_urls"])


if __name__ == "__main__":
    unittest.main()

