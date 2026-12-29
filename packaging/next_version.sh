#!/usr/bin/env bash
# The version of the next release, as `version=1.2.3-beta.4` and `previous=v1.2.3-beta.3` (empty for the
# first one). It is the version of Cargo.toml, or the next number after its newest tag: so every change
# gets a version of its own, and a new line of versions starts by writing it in Cargo.toml.
#
# Usage: packaging/next_version.sh     (needs the tags: actions/checkout with fetch-depth: 0)

set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
version="$(bash packaging/release_version.sh)"
version="${version#version=}"
# "1.0.0-beta.9" counts on as "1.0.0-beta.10", "1.0.0" as "1.0.1".
line="${version%.*}."
number="${version##*.}"
if [[ ! "${number}" =~ ^[0-9]+$ ]]; then
  echo "::error::The version of Cargo.toml has to end with a number: ${version@Q}" >&2
  exit 1
fi
newest=-1
while read -r tag; do
  end="${tag#"v${line}"}"
  if [[ "${end}" =~ ^[0-9]{1,6}$ ]] && ((10#${end} > newest)); then
    newest=$((10#${end}))
  fi
done < <(git tag --list "v${line}*")
if ((newest >= number)); then
  number=$((newest + 1))
fi
echo "version=${line}${number}"
echo "previous=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)"
