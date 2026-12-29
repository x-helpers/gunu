#!/usr/bin/env bash
# Writes a version into Cargo.toml and Cargo.lock before a build, so that the program knows its own.
#
# Usage: packaging/set_version.sh VERSION

set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
version="$(bash packaging/release_version.sh "${1:?a version}")"
version="${version#version=}"
sed -i.old -E "/^name = \"gunu\"/,/^version = /s/^version = \"[^\"]+\"/version = \"${version}\"/" Cargo.toml Cargo.lock
rm -f Cargo.toml.old Cargo.lock.old
[[ "$(bash packaging/release_version.sh)" == "version=${version}" ]]
