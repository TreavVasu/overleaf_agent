#!/usr/bin/env bash
set -euo pipefail

# The checked-in WASM is ready to use. Only rebuild to update Hunspell.
source_dir="$(cd "$(dirname "$0")" && pwd)"
work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
cd "$work_dir"
bash "$source_dir/compile.sh" "$source_dir/wasm"
