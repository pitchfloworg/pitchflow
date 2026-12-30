#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p resources/bin
SDK_PATH="$(xcrun --show-sdk-path)"

if [[ $# -gt 0 ]]; then
  TARGETS=("$@")
else
  TARGETS=(pitchflow-key-hook pitchflow-paste)
fi

for name in "${TARGETS[@]}"; do
  src="native/macos/$name.swift"
  if [[ ! -f "$src" ]]; then
    echo "Error: missing Swift source file: $src" >&2
    exit 1
  fi
  swiftc -O \
    -target arm64-apple-macos13.0 \
    -sdk "$SDK_PATH" \
    -framework Cocoa \
    -framework CoreGraphics \
    -framework ApplicationServices \
    -framework Carbon \
    -o "resources/bin/$name" \
    "$src"
  chmod +x "resources/bin/$name"
done
