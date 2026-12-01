import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collect import clean_item  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()

