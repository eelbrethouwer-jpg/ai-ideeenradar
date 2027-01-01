import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from radar import model, pipeline, score  # noqa: E402
from radar.fetch import FetchError, Fetcher  # noqa: E402
from radar.sources import feeds  # noqa: E402

CONFIG = Path(__file__).resolve().parents[1] / "config"
NOW = "2026-12-01T06:30:00Z"


class FakeFetcher:
    """Antwoorden per URL-voorvoegsel; alles wat niet is opgegeven faalt als een netwerkfout."""

    def __init__(self, routes):
        self.routes = routes
        self.requests = 0

    def _find(self, url):
        self.requests += 1
        for prefix, value in self.routes.items():
            if url.startswith(prefix):
                if isinstance(value, Exception):
                    raise value
                return value
        raise FetchError("netwerkfout (test)")

    def json(self, url):
        value = self._find(url)
        return json.loads(value) if isinstance(value, (str, bytes)) else value

    def get(self, url, accept="", timeout=0):
        value = self._find(url)
        return value if isinstance(value, bytes) else json.dumps(value).encode()


def repo(name, stars=50, pushed="2026-11-30T10:00:00Z", **extra):
    return {"full_name": name, "html_url": f"https://github.com/{name}", "description": "Self-hosted energy management for Home Assistant", "stargazers_count": stars,
            "created_at": "2026-05-01T00:00:00Z", "pushed_at": pushed, "license": {"spdx_id": "MIT"}, "topics": ["home-assistant", "energy"], "language": "Python", **extra}


class ModelTests(unittest.TestCase):
    def test_canonical_key_is_case_insensitive_and_strips_git(self):
        self.assertEqual(model.canonical_key("https://github.com/Owner/Repo"), model.canonical_key("https://github.com/owner/repo.git"))
        self.assertEqual(model.canonical_key("https://Example.com/a/?utm_source=1#x"), "url:example.com/a")

    def test_untrusted_text_is_cleaned_and_unsafe_urls_rejected(self):
        self.assertEqual(model.clean_text("<script>x</script>Hallo\x00 wereld", 50), "x Hallo wereld")
        for bad in ("http://insecure.example/x", "javascript:alert(1)", "https://a b.example/", ""):
            self.assertIsNone(model.safe_url(bad))
        self.assertIsNone(model.new_item(url="javascript:alert(1)", title="x", summary="", kind="project", source_id="s", source_label="s", source_url="https://github.com", now=NOW))
        self.assertIsNone(model.new_item(url="https://github.com/a/b", title="x", summary="", kind="project", source_id="s", source_label="s", source_url="", now=NOW), "zonder bron-URL niet herleidbaar")

    def test_dates_are_never_guessed(self):
        self.assertEqual(model.parse_date("2026-11-30T10:00:00+01:00"), "2026-11-30T09:00:00Z")
        self.assertEqual(model.parse_date("Tue, 01 Dec 2026 06:00:00 +0000"), "2026-12-01T06:00:00Z")
        self.assertIsNone(model.parse_date("gisteren"))
        self.assertIsNone(model.parse_date(None))


class FetcherTests(unittest.TestCase):
    def test_hosts_outside_the_allowlist_and_http_are_refused_before_any_request(self):
        fetcher = Fetcher(["api.github.com"], token="geheim")
        for url in ("https://evil.example/x", "http://api.github.com/x", "https://api.github.com.evil.example/x"):
            with self.assertRaises(FetchError):
                fetcher.get(url)
        self.assertEqual(fetcher.requests, 0)


class FeedTests(unittest.TestCase):
    ATOM = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Nieuw in HA</title><link href="https://www.home-assistant.io/blog/x"/><summary>Tekst</summary><published>2026-11-30T10:00:00Z</published><updated>2026-11-30T11:00:00Z</updated></entry></feed>"""

    def test_atom_and_rss_are_parsed(self):
        e = feeds.parse_feed(self.ATOM)
        self.assertEqual(e[0]["title"], "Nieuw in HA")
        rss = b"<rss><channel><item><title>T</title><link>https://example.com/a</link><pubDate>Tue, 01 Dec 2026 06:00:00 +0000</pubDate></item></channel></rss>"
        self.assertEqual(feeds.parse_feed(rss)[0]["link"], "https://example.com/a")

    def test_cdata_and_comments_may_mention_doctype_text_but_real_dtds_are_still_refused(self):
        body = b'<rss><channel><item><title>T</title><link>https://example.com/a</link><description><![CDATA[Uitleg over <!DOCTYPE en <!ENTITY in XML]]></description></item></channel></rss>'
        self.assertEqual(feeds.parse_feed(body)[0]["link"], "https://example.com/a")
        self.assertEqual(len(feeds.parse_feed(b"<rss><!-- <!ENTITY x> --><channel><item><title>T</title><link>https://example.com/b</link></item></channel></rss>")), 1)
        for evil in (b'<!DOCTYPE rss [<!ENTITY a "x">]><rss><channel/></rss>', b'<?xml version="1.0"?><!DOCTYPE rss SYSTEM "x.dtd"><rss/>',
                     b'<rss><![CDATA[x]]><!DOCTYPE y [<!ENTITY a "b">]></rss>',
                     # omzeiling uit de review: "<!--" binnen een processing instruction mag een echte DTD niet verbergen
                     b'<?demo <!-- ?><!DOCTYPE rss [<!ENTITY a "expanded">]><!-- --><rss><channel><item><title>&a;</title></item></channel></rss>',
                     b'<?demo <![CDATA[ ?><!DOCTYPE rss [<!ENTITY a "x">]><rss/>'):
            with self.assertRaises(FetchError):
                feeds.parse_feed(evil)

    def test_doctype_and_entities_are_refused(self):
        with self.assertRaises(FetchError):
            feeds.parse_feed(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><feed xmlns="http://www.w3.org/2005/Atom"/>')
        with self.assertRaises(FetchError):
            feeds.parse_feed(b"<feed><")


class ScoreTests(unittest.TestCase):
    def item(self, **over):
        base = model.new_item(url="https://github.com/a/b", title="a/b", summary="home assistant energy dashboard self-hosted", kind="project", source_id="s", source_label="s",
                              source_url="https://github.com/search", now=NOW, published_at="2026-01-01T00:00:00Z", updated_at="2026-11-30T00:00:00Z",
                              facts={"stars": 400, "license": "MIT", "pushed_at": "2026-11-30T00:00:00Z", "topics": []})
        base.update(over)
        return base

    def test_score_parts_are_explained_and_bounded(self):
        item = self.item()
        cats = score.tag_categories(item, json.loads((CONFIG / "interests.json").read_text())["categories"])
        result = score.score(item, cats, NOW)
        self.assertTrue(result["parts"] and all(p["why"] for p in result["parts"]))
        self.assertEqual(result["total"], round(sum(p["points"] for p in result["parts"]), 1))
        self.assertTrue(0 <= result["total"] <= 100)

    def test_abandoned_project_is_penalised_and_flagged_with_evidence(self):
        item = self.item(updated_at="2025-01-01T00:00:00Z")
        item["facts"]["pushed_at"] = "2025-01-01T00:00:00Z"
        item["estimates"] = score.estimates(item, NOW)
        self.assertEqual(item["estimates"]["maintenance"]["value"], "verlaten")
        self.assertIn("dagen geleden", item["estimates"]["maintenance"]["basis"])
        self.assertTrue(any(p["key"] == "verlaten" and p["points"] < 0 for p in score.score(item, [], NOW)["parts"]))

    def test_estimates_name_their_basis_and_unknown_license_is_not_invented(self):
        item = self.item()
        item["facts"].pop("license")
        est = score.estimates(item, NOW)
        self.assertEqual(est["license_class"]["value"], "onbekend")
        self.assertEqual(est["local_hosting"]["value"], "waarschijnlijk")
        self.assertIn("self-hosted", est["local_hosting"]["basis"])

    def test_project_relevance_cites_keywords(self):
        projects = json.loads((CONFIG / "projects.json").read_text())["projects"]
        hits = score.relevant_projects(self.item(), projects)
        ids = {h["id"] for h in hits}
        self.assertIn("homehub", ids)
        self.assertTrue(all(h["basis"] == "schatting" and "trefwoorden" in h["evidence"] for h in hits))


SEARCH = {"items": [repo("Owner/Energy-Tool"), repo("x/fork", fork=True), repo("x/archived", archived=True), {**repo("x/leeg"), "description": ""}]}


class PipelineTests(unittest.TestCase):
    def routes(self, **over):
        r = {
            "https://api.github.com/search/repositories": SEARCH,
            "https://api.github.com/repos/home-assistant/core/releases/latest": {"tag_name": "2026.12.0", "html_url": "https://github.com/home-assistant/core/releases/tag/2026.12.0", "published_at": "2026-11-29T10:00:00Z", "name": "2026.12.0", "body": "Nieuw"},
            "https://hn.algolia.com/api/v1/search_by_date": {"hits": [{"objectID": "123", "title": "Energy-Tool is great", "url": "https://github.com/owner/energy-tool", "points": 120, "num_comments": 9, "created_at": "2026-11-30T20:00:00Z"}]},
            "https://huggingface.co/api/models": [{"id": "org/model", "likes": 10, "downloads": 100, "pipeline_tag": "text-generation", "tags": ["license:apache-2.0", "llm"]}, {"id": "org/gated", "gated": "manual"}],
            "https://raw.githubusercontent.com/hacs/default/master/integration": ["a/one", "b/two"],
            "https://www.home-assistant.io/atom.xml": FeedTests.ATOM,
        }
        r.update(over)
        return r

    def run_it(self, routes, state=None):
        return pipeline.run_pipeline(CONFIG, state if state is not None else {}, FakeFetcher(routes), NOW)

    def test_end_to_end_traceable_deduplicated_multisource(self):
        out, state = self.run_it(self.routes())
        self.assertEqual(out["schema"], 2)
        by_id = {i["id"]: i for i in out["items"]}
        self.assertNotIn("github:x/fork", by_id); self.assertNotIn("github:x/archived", by_id); self.assertNotIn("github:x/leeg", by_id)
        both = by_id["github:owner/energy-tool"]
        self.assertEqual({s["id"] for s in both["sources"]}, {"github-search", "hackernews"}, "dezelfde repo uit twee bronnen wordt één item")
        for item in out["items"]:
            self.assertTrue(item["sources"] and all(s["url"].startswith("https://") for s in item["sources"]), "elke ontdekking is herleidbaar")
            self.assertTrue(item["url"].startswith("https://"))
            self.assertIn("discovered_at", item); self.assertTrue(item["score"]["parts"] or item["score"]["total"] == 0)
        self.assertIn("github:owner/energy-tool", state["items"])
        self.assertTrue(any(i["kind"] == "release" and "2026.12.0" in i["title"] for i in out["items"]))
        self.assertNotIn("org/gated", " ".join(by_id))
        self.assertEqual(both["published_at"], "2026-05-01T00:00:00Z")
        self.assertEqual(both["updated_at"], "2026-11-30T10:00:00Z")
        self.assertEqual(both["discovered_at"], NOW)

    def test_one_failing_source_does_not_break_the_run_and_is_reported(self):
        out, _ = self.run_it(self.routes(**{"https://huggingface.co/api/models": FetchError("HTTP 503 voor huggingface.co")}))
        status = {s["id"]: s for s in out["sources"]}
        self.assertFalse(status["huggingface"]["ok"]); self.assertIn("503", status["huggingface"]["error"])
        self.assertTrue(status["github-search"]["ok"])
        self.assertIsNone(status["reddit"]["ok"], "uitgeschakelde bron staat als zodanig in de status")

    def test_everything_failing_raises_so_the_previous_publication_stays_online(self):
        with self.assertRaises(RuntimeError):
            self.run_it({})

    def test_release_is_reported_once_and_old_first_sighting_is_not(self):
        _, state = self.run_it(self.routes())
        later = "2026-12-02T06:30:00Z"
        out2, _ = pipeline.run_pipeline(CONFIG, state, FakeFetcher(self.routes()), later)
        self.assertEqual(sum(1 for i in out2["items"] if i["kind"] == "release" and i["discovered_at"] == later), 0, "dezelfde versie wordt niet opnieuw als nieuw ontdekt")
        self.assertEqual(sum(1 for i in out2["items"] if i["kind"] == "release"), 1, "maar blijft zichtbaar")
        old = self.routes(**{"https://api.github.com/repos/home-assistant/core/releases/latest": {"tag_name": "1.0", "published_at": "2025-01-01T00:00:00Z", "html_url": "https://github.com/home-assistant/core/releases/tag/1.0"}})
        out3, _ = self.run_it(old)
        self.assertFalse(any(i["kind"] == "release" for i in out3["items"]))

    def test_hacs_first_run_records_without_flooding_then_reports_new_entries(self):
        out1, state = self.run_it(self.routes())
        self.assertFalse(any(i["facts"].get("hacs") for i in out1["items"]))
        routes = self.routes(**{"https://raw.githubusercontent.com/hacs/default/master/integration": ["a/one", "b/two", "c/three"], "https://api.github.com/repos/c/three": repo("c/three")})
        out2, _ = self.run_it(routes, state)
        self.assertTrue(any(i["id"] == "github:c/three" and i["facts"].get("hacs") for i in out2["items"]))

    def test_discovered_at_is_kept_and_old_items_expire(self):
        _, state = self.run_it(self.routes())
        state["items"]["github:owner/energy-tool"]["discovered_at"] = "2026-11-01T00:00:00Z"
        out, state2 = pipeline.run_pipeline(CONFIG, state, FakeFetcher(self.routes()), NOW)
        item = next(i for i in out["items"] if i["id"] == "github:owner/energy-tool")
        self.assertEqual(item["discovered_at"], "2026-11-01T00:00:00Z")
        self.assertNotIn("nieuw", item["flags"])
        state2["items"]["github:owner/energy-tool"]["last_seen_at"] = "2026-09-01T00:00:00Z"
        out3, state3 = pipeline.run_pipeline(CONFIG, state2, FakeFetcher({"https://raw.githubusercontent.com/hacs/default/master/integration": []}), NOW)
        self.assertNotIn("github:owner/energy-tool", state3["items"], "na 60 dagen zonder terugzien wordt een item vergeten")


if __name__ == "__main__":
    unittest.main()


class ExistingFeatureTests(unittest.TestCase):
    """"Heeft mijn app dit al?": met de echte projecten- en functielijst uit config/; de vondsten zelf zijn testtekst."""

    projects = json.loads((CONFIG / "projects.json").read_text(encoding="utf-8"))["projects"]
    features = json.loads((CONFIG / "features.json").read_text(encoding="utf-8"))["features"]
    KNOWN = [
        ("energiehuis", "TEST home battery simulator", "Virtuele thuisbatterij doorrekenen"),
        ("energiehuis", "TEST smart-charging for your solar roof", "Slim laden van de auto (direct, goedkoop of op zon)"),
        ("energiehuis", "TEST dynamic electricity prices for energy nerds", "Dynamische stroomprijzen per kwartier tonen"),
        ("energiehuis", "TEST energy price forecast", "Stroomprijs vooruit schatten"),
        ("bbq", "TEST BBQ planner", "BBQ-planning terugrekenen vanaf de serveertijd"),
        ("bbq", "TEST MEATER for Home Assistant", "Live MEATER-metingen in Home Assistant"),
        ("bbq", "TEST recipe app with shopping list", "Boodschappenlijst uit recepten"),
        ("bbq", "TEST recipe library", "Eigen receptenbibliotheek met import"),
        ("douglas", "TEST cut list optimizer", "Zaaglijst en zaagplan voor balkhout"),
        ("douglas", "TEST outdoor kitchen designer in 3D", "Buitenkeuken ontwerpen in 2D en 3D"),
        ("radar", "TEST RSS reader", "RSS-feeds en bronnen dagelijks verzamelen"),
    ]

    def suggest(self, title):
        item = {"title": title, "summary": "", "facts": {}}
        return {r["id"]: r for r in score.relevant_projects(item, self.projects, self.features)}

    def test_known_features_are_recognised_with_a_reference(self):
        self.assertGreaterEqual(len({label for _, _, label in self.KNOWN}), 10)
        for project, title, label in self.KNOWN:
            with self.subTest(title=title):
                found = self.suggest(title)[project]["exists"]
                self.assertEqual(found["label"], label)
                self.assertTrue(found["url"].startswith("https://github.com/eelbrethouwer-jpg/"))

    def test_in_doubt_the_suggestion_stays_without_a_label(self):
        for project, title in [("energiehuis", "TEST battery monitor"), ("bbq", "TEST recipe blog"), ("douglas", "TEST parametric CAD"), ("radar", "TEST trend feed")]:
            with self.subTest(title=title):
                self.assertNotIn("exists", self.suggest(title)[project])

    def test_feature_list_is_well_formed(self):
        ids = {p["id"] for p in self.projects}
        for feature in self.features:
            with self.subTest(feature=feature["label"]):
                self.assertIn(feature["project"], ids)
                self.assertIsNotNone(model.safe_url(feature["url"]))
                self.assertTrue(all(len(" ".join(group).split()) >= 2 for group in feature["match"]), "één los woord is te weinig bewijs")


class CategoryTests(unittest.TestCase):
    def test_categories_follow_keyword_evidence_not_every_search_that_found_the_item(self):
        item = model.new_item(url="https://github.com/a/b", title="a/b", summary="kamado bbq temperature prediction", kind="project", source_id="github-search", source_label="s",
                              source_url="https://github.com/search", now=NOW, category="ai", facts={"topics": []})
        item["categories"] = ["ai", "energie", "homelab"]  # gevonden door drie zoekopdrachten
        out, _ = pipeline.run_pipeline(CONFIG, {"items": {item["id"]: item}}, FakeFetcher({"https://www.home-assistant.io/atom.xml": FeedTests.ATOM}), NOW)
        got = next(i for i in out["items"] if i["id"] == item["id"])
        self.assertEqual(got["categories"], ["bbq"])
        self.assertEqual(got["category_hints"], ["ai", "energie", "homelab"])


class CodexRound1Tests(unittest.TestCase):
    def test_identity_parameters_survive_in_the_canonical_key_but_tracking_does_not(self):
        a = model.canonical_key("https://news.ycombinator.com/item?id=1")
        b = model.canonical_key("https://news.ycombinator.com/item?id=2")
        self.assertNotEqual(a, b)
        self.assertEqual(model.canonical_key("https://Example.com/a?utm_source=x&id=7&fbclid=z#frag"), model.canonical_key("https://example.com/a/?id=7"))
        self.assertEqual(model.canonical_key("https://example.com/p?b=2&a=1"), model.canonical_key("https://example.com/p?a=1&b=2"))

    def test_hacs_failed_and_deferred_entries_are_retried_next_run(self):
        base = {"https://raw.githubusercontent.com/hacs/default/master/integration": ["a/one"], "https://www.home-assistant.io/atom.xml": FeedTests.ATOM}
        _, state = pipeline.run_pipeline(CONFIG, {}, FakeFetcher(base), NOW)
        names = ["a/one", "c/two", "d/three"]
        routes = {**base, "https://raw.githubusercontent.com/hacs/default/master/integration": names, "https://api.github.com/repos/d/three": repo("d/three")}  # c/two: opvragen mislukt
        out1, state1 = pipeline.run_pipeline(CONFIG, state, FakeFetcher(routes), "2026-12-02T06:30:00Z")
        self.assertTrue(any(i["id"] == "github:d/three" for i in out1["items"]))
        self.assertNotIn("c/two", state1["hacs_known"], "mislukte opvraging blijft in de wachtrij")
        routes["https://api.github.com/repos/c/two"] = repo("c/two")
        out2, state2 = pipeline.run_pipeline(CONFIG, state1, FakeFetcher(routes), "2026-12-03T06:30:00Z")
        self.assertTrue(any(i["id"] == "github:c/two" and i["facts"].get("hacs") for i in out2["items"]))
        self.assertIn("c/two", state2["hacs_known"])

    def test_hacs_additions_beyond_the_limit_are_deferred_not_lost(self):
        cfg = json.loads((CONFIG / "sources.json").read_text())
        many = [f"o/r{i}" for i in range(30)]
        state = {"hacs_known": ["o/old"]}
        routes = {"https://raw.githubusercontent.com/hacs/default/master/integration": ["o/old", *many], "https://www.home-assistant.io/atom.xml": FeedTests.ATOM, **{f"https://api.github.com/repos/{n}": repo(n) for n in many}}
        _, s1 = pipeline.run_pipeline(CONFIG, state, FakeFetcher(routes), NOW)
        self.assertEqual(len([n for n in many if n in s1["hacs_known"]]), 20)
        _, s2 = pipeline.run_pipeline(CONFIG, s1, FakeFetcher(routes), "2026-12-02T06:30:00Z")
        self.assertEqual(len([n for n in many if n in s2["hacs_known"]]), 30)


class CodexRound2Tests(unittest.TestCase):
    def test_paths_keep_their_case_but_host_does_not(self):
        self.assertNotEqual(model.canonical_key("https://github.com/o/r/releases/tag/v1-RC"), model.canonical_key("https://github.com/o/r/releases/tag/v1-rc"))
        self.assertEqual(model.canonical_key("https://EXAMPLE.com/Path/"), "url:example.com/Path")
        self.assertEqual(model.canonical_key("https://www.Example.com/Path?utm_source=x"), "url:example.com/Path")
        self.assertEqual(model.canonical_key("https://GitHub.com/Owner/Repo"), "github:owner/repo")

    def test_redirects_to_another_host_are_refused_so_the_token_cannot_follow(self):
        import urllib.request
        from radar.fetch import _SameHostRedirect
        handler = _SameHostRedirect(frozenset({"api.github.com", "github.blog"}))
        request = urllib.request.Request("https://api.github.com/x", headers={"Authorization": "Bearer geheim"})
        with self.assertRaises(FetchError):
            handler.redirect_request(request, None, 302, "Found", {}, "https://github.blog/target")
        with self.assertRaises(FetchError):
            handler.redirect_request(request, None, 302, "Found", {}, "http://api.github.com/x")
        ok = handler.redirect_request(request, None, 302, "Found", {}, "https://api.github.com/y")
        self.assertIsNotNone(ok)


class CodexRound3Tests(unittest.TestCase):
    def test_github_repo_with_fragment_or_tracking_gets_the_same_key_as_the_plain_url(self):
        plain = model.canonical_key("https://github.com/Owner/Repo")
        self.assertEqual(plain, "github:owner/repo")
        for variant in ("https://github.com/Owner/Repo#readme", "https://github.com/Owner/Repo?utm_source=hn", "https://github.com/owner/repo/?ref=x&utm_medium=y#top", "https://github.com/owner/repo.git"):
            self.assertEqual(model.canonical_key(variant), plain, variant)
        self.assertNotEqual(model.canonical_key("https://github.com/owner/repo?tab=readme"), plain, "identiteitsparameters blijven een andere pagina")


import tempfile  # noqa: E402

from radar import state as st  # noqa: E402


class StateIntegrityTests(unittest.TestCase):
    def dir(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        return Path(d.name)

    def test_first_install_must_be_announced_an_empty_existing_branch_is_never_new(self):
        d = self.dir()
        self.assertEqual(st.load_state(d, first_install=True)[2], "new")
        (d / ".git").mkdir()
        self.assertEqual(st.load_state(d, first_install=True)[2], "new")
        self.assertEqual(st.load_state(d / "bestaat-niet", first_install=True)[2], "new")
        for path in (d, d / "bestaat-niet"):
            with self.assertRaises(st.StateError) as c:
                st.load_state(path)  # branch bestaat maar is leeg (of map ontbreekt): geen eerste installatie
            self.assertEqual(c.exception.kind, "missing")
        self.assertEqual(st.load_state(d, allow_reset=True)[2], "reset")

    def test_missing_corrupt_and_newer_state_are_never_silently_replaced(self):
        d = self.dir()
        (d / "meta.json").write_text("{}")
        with self.assertRaises(st.StateError) as c:
            st.load_state(d)
        self.assertEqual(c.exception.kind, "missing", "meta zonder state = data kwijt, geen eerste installatie")
        (d / "state.json").write_text("{kapot")
        with self.assertRaises(st.StateError) as c:
            st.load_state(d)
        self.assertEqual(c.exception.kind, "corrupt")
        for body, kind in (("[]", "corrupt"), ('{"release_tags": {"a/b": "v1"}}', "corrupt"), ('{"items": null}', "corrupt"), ('{"items": []}', "corrupt"), ('{"items": {"a": {"id": "b"}}}', "corrupt"), ('{"state_schema": 99, "items": {}}', "schema_newer"), ('{"state_schema": "x", "items": {}}', "corrupt")):
            (d / "state.json").write_text(body)
            with self.assertRaises(st.StateError) as c:
                st.load_state(d)
            self.assertEqual(c.exception.kind, kind, body)

    def test_old_state_without_schema_field_still_loads_and_reset_needs_explicit_permission(self):
        d = self.dir()
        (d / "state.json").write_text('{"items": {}, "release_tags": {"a/b": "v1"}}')
        state, _, kind = st.load_state(d)
        self.assertEqual(kind, "ok"); self.assertEqual(state["release_tags"], {"a/b": "v1"})
        (d / "state.json").write_text("{kapot")
        self.assertEqual(st.load_state(d, allow_reset=True)[2], "reset")
        (d / "state.json").write_text('{"state_schema": 99, "items": {}}')
        with self.assertRaises(st.StateError):
            st.load_state(d, allow_reset=True)  # een nieuwere staat wordt nooit overschreven, ook niet met toestemming

    def test_save_roundtrip_is_atomic_and_marks_success_separately(self):
        d = self.dir()
        item = model.new_item(url="https://github.com/a/b", title="a/b", summary="x", kind="project", source_id="s", source_label="s", source_url="https://github.com/s", now=NOW)
        st.save_state(d, {"items": {item["id"]: item}}, {}, NOW)
        self.assertFalse(list(d.glob("*.tmp")))
        state, meta, kind = st.load_state(d)
        self.assertEqual(kind, "ok"); self.assertEqual(meta["runs"], 1); self.assertNotIn("last_success_day", meta, "pas na een geslaagde publicatie")
        self.assertEqual(meta["last_collected_day"], "2026-12-01")
        st.mark_success(d, "2026-12-01T06:40:00Z")
        self.assertEqual(st.load_state(d)[1]["last_success_day"], "2026-12-01")
        self.assertEqual(st.load_state(d)[0]["items"][item["id"]]["id"], item["id"], "state.json blijft onaangeroerd")

    def test_amsterdam_day_follows_local_midnight_and_summer_time(self):
        self.assertEqual(st.amsterdam_day("2026-12-01T22:30:00Z"), "2026-12-01")
        self.assertEqual(st.amsterdam_day("2026-12-01T23:30:00Z"), "2026-12-02")
        self.assertEqual(st.amsterdam_day("2026-07-01T21:30:00Z"), "2026-07-01")
        self.assertEqual(st.amsterdam_day("2026-07-01T22:30:00Z"), "2026-07-02")

    def test_catch_up_schedule_runs_until_today_is_done_and_never_twice(self):
        meta = {"last_success_day": "2026-11-30"}
        self.assertTrue(st.should_run(meta, "2026-12-01T03:40:00Z", "schedule")[0])
        self.assertTrue(st.should_run(meta, "2026-12-01T08:10:00Z", "schedule")[0], "een vertraagde run buiten het bedoelde uur wordt NIET overgeslagen")
        self.assertFalse(st.should_run({"last_success_day": "2026-12-01"}, "2026-12-01T05:40:00Z", "schedule")[0], "al geslaagd vandaag: geen dubbele run")
        self.assertTrue(st.should_run({}, "2026-12-01T05:40:00Z", "schedule")[0])
        for event in ("workflow_dispatch", "push"):
            self.assertTrue(st.should_run({"last_success_day": "2026-12-01"}, "2026-12-01T05:40:00Z", event)[0])


class PartialSourceTests(unittest.TestCase):
    def run_status(self, routes):
        out, _ = pipeline.run_pipeline(CONFIG, {}, FakeFetcher(routes), NOW)
        return {s["id"]: s for s in out["sources"]}

    def test_failed_search_queries_are_reported_as_partial_not_ok(self):
        class Flaky(FakeFetcher):
            def __init__(self, routes):
                super().__init__(routes)
                self.n = 0

            def json(self, url):
                if url.startswith("https://api.github.com/search/repositories"):
                    self.n += 1
                    if self.n % 2 == 0:
                        raise FetchError("HTTP 403 voor api.github.com")
                return super().json(url)
        base = PipelineTests().routes()
        fetcher = Flaky(base)
        out, _ = pipeline.run_pipeline(CONFIG, {}, fetcher, NOW)
        s = {x["id"]: x for x in out["sources"]}["github-search"]
        self.assertEqual(s["state"], "partial"); self.assertFalse(s["ok"])
        self.assertGreater(s["failed_calls"], 0); self.assertGreater(s["calls"], s["failed_calls"])
        self.assertTrue(s["errors"] and "zoekopdracht" in s["errors"][0])

    def test_all_queries_failing_is_failed_and_a_clean_run_is_ok(self):
        routes = PipelineTests().routes()
        routes["https://api.github.com/search/repositories"] = FetchError("HTTP 503 voor api.github.com")
        status = self.run_status(routes)
        self.assertEqual(status["github-search"]["state"], "failed")
        self.assertEqual(status["hackernews"]["state"], "ok"); self.assertTrue(status["hackernews"]["ok"])
        self.assertEqual(status["reddit"]["state"], "disabled")

    def test_release_without_release_is_not_an_outage(self):
        routes = PipelineTests().routes()
        routes["https://api.github.com/repos/"] = FetchError("HTTP 404 voor api.github.com")  # alle andere volg-repo's: geen release
        routes = {"https://api.github.com/repos/home-assistant/core/releases/latest": routes["https://api.github.com/repos/home-assistant/core/releases/latest"], **routes}
        self.assertEqual(self.run_status(routes)["github-releases"]["state"], "ok")


class CodexRound4Tests(unittest.TestCase):
    def test_success_is_marked_for_the_collection_day_not_the_deploy_day(self):
        d = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(d, ignore_errors=True))
        collected = "2026-12-01T22:55:00Z"  # 23:55 in Amsterdam
        st.save_state(d, {"items": {}}, {}, collected)
        deployed = "2026-12-01T23:05:00Z"  # 00:05 de volgende dag in Amsterdam
        self.assertEqual(st.mark_success(d, deployed), "2026-12-01")
        meta = st.load_state(d)[1]
        self.assertEqual(meta["last_success_day"], "2026-12-01")
        self.assertTrue(st.should_run(meta, "2026-12-01T23:30:00Z", "schedule")[0], "de nieuwe dag (2 dec) is nog niet gepubliceerd: geplande run draait")
        with self.assertRaises(st.StateError):
            st.mark_success(d / "leeg", deployed)
        (d / "meta.json").write_text("{}")
        with self.assertRaises(st.StateError):
            st.mark_success(d, deployed)
