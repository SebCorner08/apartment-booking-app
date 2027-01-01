"""Generate a Render Static Site preview Blueprint or stage its public files (Python 3.11+)."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import tomllib

BRANCH = "testing/render-static-93"
LIVE = "escapelakenorman-api-l2da.onrender.com"
PUBLIC = Path("public")
OUTPUT = Path("render-preview-public")


def blueprint(host):
    if not re.fullmatch(r"eln-sandbox(?:-[a-z0-9]+)?\.onrender\.com", host):
        raise ValueError("Expected the verified eln-sandbox Render hostname without scheme or path")
    config = tomllib.loads(Path("netlify.toml").read_text())
    if config["redirects"] != [{"from": "/api/*", "to": f"https://{LIVE}/api/:splat",
                                "status": 200, "force": True}]:
        raise ValueError("Netlify routes changed. Review parity before building.")
    headers, = config["headers"]
    values = headers["values"]
    if headers["for"] != "/*" or not {"X-Frame-Options", "X-Content-Type-Options",
            "Referrer-Policy", "Permissions-Policy", "Content-Security-Policy"} <= values.keys():
        raise ValueError("Review the Netlify header policy")
    csp = values["Content-Security-Policy"].replace(LIVE, host)
    if f"wss://{host}" not in csp or f"https://{host}" not in csp:
        raise ValueError("Missing preview API or socket in CSP")
    values["Content-Security-Policy"] = csp
    values["X-Robots-Tag"] = "noindex, nofollow"
    values["Cache-Control"] = "no-store"
    return {"services": [{
        "type": "web", "runtime": "static", "name": "eln-preview",
        "repo": "https://github.com/SebCorner08/apartment-booking-app",
        "branch": BRANCH, "autoDeployTrigger": "off",
        "buildCommand": f"python3 scripts/render_static_preview.py {host} --build",
        "staticPublishPath": f"./{OUTPUT}",
        "envVars": [{"key": "SKIP_INSTALL_DEPS", "value": "true"}],
        "routes": [{"type": "rewrite", "source": "/api/*",
                    "destination": f"https://{host}/api/*"}],
        "headers": [{"path": "/*", "name": k, "value": v} for k, v in values.items()]
    }]}


def stage(host, revision=None):
    blueprint(host)
    # Render gives real files precedence over rewrites. Never copy a linked
    # directory, a conflicting API path or a previous build's stale files.
    if PUBLIC.is_symlink() or any(p.is_symlink() for p in PUBLIC.rglob("*")):
        raise ValueError("Symlink in public tree")
    if any((PUBLIC / p).exists() for p in ("api", "api.html", "server", ".env")):
        raise ValueError("Unexpected server files or API route conflict")
    for name in ("index.html", "login.html", "success.html", "cancel.html", "booking.js"):
        if not (PUBLIC / name).is_file():
            raise ValueError(f"Missing {name}")
    admin = (PUBLIC / "admin.html").read_text()
    # Only the staged copy uses a separate socket. Keep source, local dev,
    # Netlify and the standalone Express frontend unchanged.
    old = f'const PROD_WS_URL = "https://{LIVE}";'
    start = "const WS_API_URL = "
    if admin.count(old) != 1 or admin.count(start) != 1:
        raise ValueError("Review admin socket routing")
    admin = admin.replace(old, f'const PROD_WS_URL = "https://{host}";')
    admin = re.sub(r"const WS_API_URL = [^;]+;", "const WS_API_URL = PROD_WS_URL;", admin)
    if "const WS_API_URL = PROD_WS_URL;" not in admin or LIVE in admin:
        raise ValueError("Unexpected preview socket configuration")
    for path in PUBLIC.rglob("*"):
        if path.suffix in {".js", ".html"} and path != PUBLIC / "admin.html":
            if LIVE in path.read_text():
                raise ValueError(f"Production API reference in {path}")
    page = (PUBLIC / "index.html").read_text()
    if revision is not None:
        if not re.fullmatch(r"[0-9a-f]{40}", revision):
            raise ValueError("Expected the full Render Git commit")
        if page.count("</head>") != 1 or "preview-revision" in page:
            raise ValueError("Review preview revision marker")
        page = page.replace("</head>", f'<meta name="preview-revision" content="{revision}" />\n  </head>')
        for asset in ("style.css", "booking.js", "measurement.js"):
            if not (PUBLIC / asset).is_file() or page.count(f'"{asset}"') != 1:
                raise ValueError(f"Review homepage asset reference: {asset}")
            page = page.replace(f'"{asset}"', f'"{asset}?v={revision}"')
    shutil.copytree(PUBLIC, OUTPUT)
    if revision is not None:
        (OUTPUT / "index.html").write_text(page)
    (OUTPUT / "admin.html").write_text(admin)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sandbox_host")
    parser.add_argument("--build", action="store_true")
    args = parser.parse_args()
    if args.build:
        revision = os.environ.get("RENDER_GIT_COMMIT")
        if os.environ.get("RENDER") == "true" and not revision:
            raise ValueError("Missing Render Git commit")
        stage(args.sandbox_host, revision)
    else:
        # JSON is a YAML subset. No external dependencies or credentials.
        print(json.dumps(blueprint(args.sandbox_host), indent=2))
