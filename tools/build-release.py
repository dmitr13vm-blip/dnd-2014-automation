import argparse
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
SEMVER = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)")
REPOSITORY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+")


def build_release(repository, tag, output):
    if not REPOSITORY.fullmatch(repository):
        raise ValueError("repository must be in OWNER/REPO format")

    manifest = json.loads((ROOT / "module.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not SEMVER.fullmatch(version) or tag != f"v{version}":
        raise ValueError(f"release tag must match the stable module version v{version}")

    base = f"https://github.com/{repository}"
    archive_name = f"{manifest['id']}.zip"
    manifest.update(
        url=base,
        manifest=f"{base}/releases/latest/download/module.json",
        download=f"{base}/releases/download/{tag}/{archive_name}",
    )
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"

    paths = {
        *manifest.get("esmodules", []),
        *manifest.get("styles", []),
        *(lang["path"] for lang in manifest.get("languages", [])),
        "README.md",
        "README.en.md",
        "docs/AUDIT.md",
        "docs/UPDATES.md",
    }

    # Include the imported ES modules and other runtime files next to each entry point.
    paths.update(str(file.relative_to(ROOT)) for file in (ROOT / "scripts").glob("*.mjs"))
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
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    try:
        build_release(args.repository, args.tag, args.output)
    except ValueError as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
