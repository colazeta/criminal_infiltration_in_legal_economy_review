from __future__ import annotations

from pathlib import Path
import unittest
from html.parser import HTMLParser
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"


class Styles(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.names = []
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'link' and attrs.get('rel') == 'stylesheet':
            self.names.append(urlsplit(attrs['href']).path.rsplit('/', 1)[-1])


def page_styles(source):
    return Styles(source).names


class ClassicSiteUiTests(unittest.TestCase):
    def test_public_pages_load_classic_styles_after_base_styles(self) -> None:
        self.assertEqual(page_styles((SITE / "index.html").read_text()), ["reading.css", "application.css"])
        for filename in ("database.html", "aml.html", "stats.html", "method.html", "404.html"):
            source = (SITE / filename).read_text(encoding="utf-8")
            with self.subTest(filename=filename):
                self.assertIn('class="classic-site', source)
                styles = page_styles(source)
                self.assertLess(styles.index("styles.css"), styles.index("classic-site.css"))

    def test_classic_design_system_is_flat_and_full_width(self) -> None:
        source = (SITE / "classic-site.css").read_text(encoding="utf-8")
        self.assertIn("CLASSIC_SITE_V1", source)
        self.assertIn("body.classic-site main", source)
        self.assertIn("width: 100%;", source)
        self.assertIn("max-width: none;", source)
        self.assertIn("--classic-blue: #000080", (SITE / "application.css").read_text())
        self.assertNotIn("linear-gradient", source)
        self.assertNotIn("radial-gradient", source)
        self.assertNotIn("translateY", source)
        self.assertNotIn("border-radius: 999", source)
        self.assertNotIn("box-shadow: var(", source)

    def test_public_archive_records_are_rendered_as_database_rows(self) -> None:
        source = (SITE / "classic-site.css").read_text(encoding="utf-8")
        self.assertIn("Publication records become database rows", source)
        self.assertIn("body.classic-site .paper-list", source)
        self.assertIn("body.classic-site .paper-card", source)
        self.assertIn("border-radius: 0", source)
        self.assertIn("body.classic-site .record-details summary", source)

    def test_method_page_is_plain_linear_1990s_document(self) -> None:
        source = (SITE / "method.html").read_text(encoding="utf-8")
        for forbidden in (
            'class="method-grid"',
            'class="intro"',
            'class="scope-note"',
            'class="section-heading"',
            'class="pipeline-panel"',
        ):
            with self.subTest(forbidden=forbidden):
                self.assertNotIn(forbidden, source)
        self.assertGreaterEqual(source.count("<hr"), 7)
        self.assertIn("<ol>", source)
        self.assertIn("<ul>", source)
        self.assertIn("method.css", page_styles(source))
        for section_id in (
            "method-overview",
            "method-scope",
            "method-search",
            "method-identity",
            "method-screening",
            "method-access",
            "method-quality",
            "method-limits",
        ):
            self.assertIn(f'id="{section_id}"', source)

    def test_method_page_has_specific_plain_document_styles(self) -> None:
        source = (SITE / "method.css").read_text(encoding="utf-8")
        self.assertIn("PLAIN_90S_METHOD_V1", source)
        self.assertIn("body.classic-method main > section", source)
        self.assertIn("body.classic-method main > hr", source)
        self.assertIn("body.classic-method main h2", source)
        self.assertNotIn("display: grid", source)
        self.assertNotIn("box-shadow", source)
        self.assertNotIn("border-radius", source.replace("border-radius: 0", ""))

    def test_statistics_surfaces_are_flat_tables_and_panels(self) -> None:
        source = (SITE / "classic-site.css").read_text(encoding="utf-8")
        self.assertIn("body.classic-site .chart-card", source)
        self.assertIn("body.classic-site .table-scroll", source)
        self.assertIn("border-collapse: collapse", source)

    def test_curator_uses_same_classic_navigation_language_without_global_skin(self) -> None:
        source = (SITE / "curate.html").read_text(encoding="utf-8") + (SITE / "curator-shell.css").read_text()
        self.assertIn('class="curator-menubar"', source)
        self.assertIn('aria-current="page">Curatore</a>', source)
        self.assertIn("background: #000080", source)
        self.assertNotIn('href="./classic-site.css"', source)
        self.assertIn("CURATOR_FULLSCREEN_SHELL_V1", source)

    def test_database_browser_is_public_read_only_and_classic(self) -> None:
        html = (SITE / "database.html").read_text(encoding="utf-8")
        javascript = (SITE / "database.js").read_text(encoding="utf-8")
        css = (SITE / "database.css").read_text(encoding="utf-8")
        self.assertIn("DATABASE_BROWSER_V1", html)
        self.assertIn('id="database-workspace"', html)
        self.assertIn("database.css", page_styles(html))
        self.assertIn('src="./database.js', html)
        self.assertIn("DATABASE_BROWSER_V1", javascript)
        self.assertIn("CILE-PUBLIC-INDEX-1", javascript)
        self.assertIn('credentials: "omit"', javascript)
        self.assertIn("replaceChildren", javascript)
        self.assertIn("textContent", javascript)
        for required in (
            "./data/paper-register.json",
            "./paper-support.json",
            "./data/archive.json",
            "./data/secondary-collections.json",
            "./data/research-stats.json",
            "./data/curator-stats.json",
            "./data/curator-options.json",
        ):
            self.assertIn(required, javascript)
        for forbidden in (
            "data/curation",
            "/api/paper-enrichment",
            "/machine",
            "localStorage",
            "document.cookie",
            "innerHTML",
            "insertAdjacentHTML",
        ):
            self.assertNotIn(forbidden, javascript)
        self.assertIn("DATABASE_BROWSER_90S_V1", css)
        self.assertNotIn("linear-gradient", css)
        self.assertNotIn("radial-gradient", css)
        self.assertNotIn("box-shadow", css)

    def test_404_is_classic_error_window(self) -> None:
        source = (SITE / "404.html").read_text(encoding="utf-8")
        self.assertIn('class="classic-site classic-404"', source)
        self.assertIn('class="error-window"', source)
        self.assertIn('class="error-titlebar"', source)


if __name__ == "__main__":
    unittest.main()
