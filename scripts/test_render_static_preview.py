"""Run from the repository root with Python 3.11+ and Node, without a network."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from contextlib import chdir

from render_static_preview import LIVE, OUTPUT, PUBLIC, blueprint, stage

HOST = "eln-sandbox-fixture.onrender.com"


class Preview(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        shutil.copytree(PUBLIC, root / PUBLIC)
        shutil.copy("netlify.toml", root)
        self.enterContext(chdir(root))

    def test_preview(self):
        service, = blueprint(HOST)["services"]
        self.assertEqual(service["runtime"], "static")
        self.assertEqual(service["autoDeployTrigger"], "off")
        self.assertEqual(service["staticPublishPath"], f"./{OUTPUT}")
        self.assertNotIn(LIVE, json.dumps(service))
        self.assertEqual(service["routes"], [{"type": "rewrite", "source": "/api/*",
                                              "destination": f"https://{HOST}/api/*"}])
        headers = {h["name"]: h["value"] for h in service["headers"]}
        self.assertIn(f"wss://{HOST}", headers["Content-Security-Policy"])
        self.assertEqual(headers["X-Robots-Tag"], "noindex, nofollow")
        self.assertEqual(headers["Cache-Control"], "no-store")
        original = (PUBLIC / "admin.html").read_bytes()
        stage(HOST)
        self.assertEqual(original, (PUBLIC / "admin.html").read_bytes())
        self.assertFalse((OUTPUT / "server").exists())
        self.assertEqual((OUTPUT / "booking.js").read_bytes(), (PUBLIC / "booking.js").read_bytes())
        # Execute the shipped routing block, including its socket path.
        source = (OUTPUT / "admin.html").read_text()
        self.assertNotIn(LIVE, source)
        script = source.split("const PROD_WS_URL = ", 1)[1].split("let socket", 1)[0]
        subprocess.run(["node", "-e", """
const window = {location:{hostname:"eln-preview.onrender.com", protocol:"https:"}};
const document = {getElementById: () => ({}), addEventListener: (_, run) => run()};
const PROD_WS_URL = """ + script + """
require("node:assert/strict").equal(API_URL, "");
require("node:assert/strict").equal(wsUrl, "wss://" + process.argv[1] + "/admin-updates");
});""", HOST], check=True)

    def test_revision_and_assets(self):
        original = (PUBLIC / "index.html").read_bytes()
        revision = "ab" * 20
        with self.assertRaises(ValueError):
            stage(HOST, "bad-revision")
        stage(HOST, revision)
        self.assertEqual(original, (PUBLIC / "index.html").read_bytes())
        page = (OUTPUT / "index.html").read_text()
        self.assertIn(f'<meta name="preview-revision" content="{revision}"', page)
        for name in ("booking.js", "style.css", "measurement.js"):
            self.assertIn(f'"{name}?v={revision}"', page)

    def test_invalid_targets(self):
        for host in (LIVE, "", "eln-sandbox.onrender.com.evil", HOST + "/api", "user@" + HOST):
            with self.assertRaises(ValueError):
                stage(host)
        self.assertFalse(OUTPUT.exists())

    def test_shadow_and_link(self):
        (PUBLIC / "api").mkdir()
        with self.assertRaises(ValueError):
            stage(HOST)
        (PUBLIC / "api").rmdir()
        (PUBLIC / "leak").symlink_to("../netlify.toml")
        with self.assertRaises(ValueError):
            stage(HOST)


if __name__ == "__main__":
    unittest.main()
