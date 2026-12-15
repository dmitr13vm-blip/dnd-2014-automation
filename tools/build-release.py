import argparse
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
SEMVER = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)")
REPOSITORY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+")


def update_urls(repository_url, tag, archive_name, update_base_url):
    if not update_base_url:
        return (
            f"{repository_url}/releases/latest/download/module.json",
            f"{repository_url}/releases/download/{tag}/{archive_name}",
        )

    endpoint = urlsplit(update_base_url)
    if (
        endpoint.scheme != "https"
        or not endpoint.hostname
        or endpoint.username is not None
        or endpoint.query
        or endpoint.fragment
    ):
        raise ValueError("update base URL must be HTTPS without credentials, query, or fragment")

    base = update_base_url.rstrip("/")
    return f"{base}/module.json", f"{base}/releases/{tag}/{archive_name}"


def build_release(repository, tag, output, update_base_url=None):
    if not REPOSITORY.fullmatch(repository):
        raise ValueError("repository must be in OWNER/REPO format")

    manifest = json.loads((ROOT / "module.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not SEMVER.fullmatch(version) or tag != f"v{version}":
        raise ValueError(f"release tag must match the stable module version v{version}")

    base = f"https://github.com/{repository}"
    archive_name = f"{manifest['id']}.zip"
    manifest_url, download_url = update_urls(base, tag, archive_name, update_base_url)
    manifest.update(url=base, manifest=manifest_url, download=download_url)
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"

    paths = {
        *manifest.get("esmodules", []),
        *manifest.get("styles", []),
        *(lang["path"] for lang in manifest.get("languages", [])),
        "README.md",
        "README.en.md",
        "CHANGELOG.md",
        "docs/ABILITY-STUDIO.md",
        "docs/AUDIT.md",
        "docs/DESIGN.md",
        "docs/UPDATES.md",
        "docs/CLASSES-2014.md",
        "docs/ATTRIBUTION.md",
    }

    # Include the imported ES modules and other runtime files next to each entry point.
    paths.update(str(file.relative_to(ROOT)) for file in (ROOT / "scripts").rglob("*.mjs"))
    paths.update(str(file.relative_to(ROOT)) for file in (ROOT / "templates").rglob("*.hbs"))
    paths.update(str(file.relative_to(ROOT)) for file in (ROOT / "assets").rglob("*") if file.is_file())
    for pack in manifest.get("packs", []):
        directory = ROOT / pack["path"]
        if not (directory / "CURRENT").is_file():
            raise ValueError(f"build the {pack['name']} compendium first")
        paths.update(
            str(file.relative_to(ROOT))
            for file in directory.iterdir()
            if file.is_file() and file.name not in {"LOCK", "LOG", "LOG.old"}
        )

    for path in paths:
        if not (ROOT / path).is_file():
            raise ValueError(f"missing release file: {path}")

    output.mkdir(parents=True, exist_ok=True)
    (output / "module.json").write_text(manifest_text, encoding="utf-8")
    with ZipFile(output / archive_name, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("module.json", manifest_text)
        for path in sorted(paths):
            archive.write(ROOT / path, path)


def main():
    parser = argparse.ArgumentParser(description="Build Foundry VTT release assets for GitHub.")
    parser.add_argument("--repository", required=True, help="GitHub repository in OWNER/REPO format")
    parser.add_argument("--tag", required=True, help="Git tag vX.Y.Z matching module.json")
    parser.add_argument(
        "--update-base-url",
        default=os.getenv("FOUNDRY_UPDATE_BASE_URL"),
        help="HTTPS update directory outside GitHub, also set by FOUNDRY_UPDATE_BASE_URL",
    )
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    try:
        build_release(args.repository, args.tag, args.output, args.update_base_url)
    except ValueError as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
