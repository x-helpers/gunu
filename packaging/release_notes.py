#!/usr/bin/env python3
"""The text of a release, from the commits since the one before it.

The first line of a commit says what changed for the person who uses the browser ("feat: ...",
"fix: ..."), and the list in its text has the details. The update card of the browser reads the first
paragraph and the first item of each group (src/release_notes.rs).

Usage: packaging/release_notes.py VERSION [PREVIOUS_TAG] > notes.md
"""

import re
import subprocess
import sys

# The last commit of Gunwale, which gunu is based on: the first release tells what came after it.
BASE = "e25ee31e71c52272b4258ef56094dad0b4795fa1"
REPOSITORY = "https://github.com/x-helpers/gunu"
GROUPS = [("New", ("feat",)), ("Fixed", ("fix",)), ("Faster and lighter", ("perf",)), ("Other changes", ())]


def short(version):
    """1.0.0-beta.9 is shown as 1.0-b9, as in src/branding.rs."""
    core, _, pre = version.partition("-")
    if re.fullmatch(r"\d+\.\d+\.0", core):
        core = core[:-2]
    for word, letter in (("beta.", "b"), ("alpha.", "a"), ("rc.", "rc")):
        pre = pre.replace(word, letter)
    return f"{core}-{pre}" if pre else core


def details(body):
    """The items of the list in the text of a commit, each on one line."""
    items, open_item = [], False
    for line in body.splitlines():
        if re.match(r"[-*] ", line):
            items.append(line[2:].strip())
            open_item = True
        elif open_item and line.startswith("  ") and line.strip():
            items[-1] += " " + line.strip()
        else:
            open_item = False
    return items


def changes(log):
    """The commits as {group: [(title, details)]}. `log` has a hash, a title and a text for each one."""
    groups = {name: [] for name, _ in GROUPS}
    for entry in filter(str.strip, log.split("\x1e")):
        commit, title, body = entry.strip("\n").split("\x1f")
        if title.startswith("Merge "):
            continue
        kind, title = re.fullmatch(r"(?:([a-z]+)(?:\([^)]*\))?!?: +)?(.+)", title).groups()
        name = next((name for name, kinds in GROUPS if kind in kinds), GROUPS[-1][0])
        title = (title[:1].upper() + title[1:]).rstrip(".")
        groups[name].append((f"{title}. ({commit[:7]})", details(body)))
    return groups


def text(version, previous, log):
    lines = [f"**gunu {short(version)}** is a new version of the browser. This is what changed in it.", ""]
    for name, entries in changes(log).items():
        if entries:
            lines += [f"### {name}", ""]
            for title, items in entries:
                lines += [f"- {title}", *(f"  - {item}" for item in items)]
            lines.append("")
    lines += [
        "### Download", "",
        "| System | File |", "| --- | --- |",
        f"| Windows, installer | `gunu-v{version}-windows-x64-setup.exe` |",
        f"| Windows, portable | `gunu-v{version}-windows-x64-portable.zip` |",
        f"| Linux, portable | `gunu-v{version}-linux-x86_64.AppImage` |",
        f"| Linux, unpacked | `gunu-v{version}-linux-x86_64.tar.gz` |",
        f"| Add-ons, to install from the puzzle button | `gunu-v{version}-addons.zip` |", "",
        "The other files are for copies of gunu that update themselves. `SHA256SUMS.txt` has the checksum of each file.",
    ]
    if previous:
        lines += ["", f"Every commit: {REPOSITORY}/compare/{previous}...v{version}"]
    return "\n".join(lines) + "\n"


def main():
    version, previous = sys.argv[1], (sys.argv[2:] or [""])[0]
    span = f"{previous or BASE}..HEAD"
    log = subprocess.run(
        ["git", "log", "--reverse", "--format=%H%x1f%s%x1f%b%x1e", span], check=True, capture_output=True, encoding="utf-8"
    ).stdout
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdout.write(text(version, previous, log))


if __name__ == "__main__":
    main()
