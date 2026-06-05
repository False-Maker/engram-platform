#!/usr/bin/env bash

set -euo pipefail

ENGRAM_HOME_DEFAULT="${ENGRAM_HOME:-$HOME/.engram-platform}"
CLI_HOME="${ENGRAM_CLI_HOME:-$ENGRAM_HOME_DEFAULT}"
BIN_DIR="${ENGRAM_PLATFORM_BIN_DIR:-$HOME/.local/bin}"
PURGE=false
ASSUME_YES=false

print_help() {
  cat <<'EOF'
Engram Platform Uninstaller

Usage:
  bash scripts/uninstall.sh [OPTIONS]

Options:
  --cli-home PATH   CLI home to clean (default: ~/.engram-platform)
  --bin-dir PATH    Global bin dir to clean (default: ~/.local/bin)
  --purge           Also remove config/state/logs/hooks/skills/opencode
  --yes             Skip confirmation prompt
  -h, --help        Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cli-home)
      CLI_HOME="$2"
      shift 2
      ;;
    --bin-dir)
      BIN_DIR="$2"
      shift 2
      ;;
    --purge)
      PURGE=true
      shift
      ;;
    --yes)
      ASSUME_YES=true
      shift
      ;;
    -h|--help)
      print_help
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      print_help
      exit 1
      ;;
  esac
done

confirm() {
  if [[ "$ASSUME_YES" == "true" ]]; then
    return 0
  fi

  local prompt="$1"
  local response
  read -r -p "$prompt [y/N]: " response
  case "${response,,}" in
    y|yes) return 0 ;;
    *) return 1 ;;
  esac
}

remove_if_exists() {
  local target="$1"
  if [[ -e "$target" || -L "$target" ]]; then
    rm -rf "$target"
  fi
}

if ! confirm "Remove Engram Platform binaries and installed app from $CLI_HOME?"; then
  echo "Aborted."
  exit 1
fi

remove_if_exists "$BIN_DIR/engram-platform"
remove_if_exists "$BIN_DIR/engram"
remove_if_exists "$BIN_DIR/engram-hermes"
remove_if_exists "$BIN_DIR/engram-hermes-gateway"
remove_if_exists "$CLI_HOME/app"
remove_if_exists "$CLI_HOME/hermes"
remove_if_exists "$CLI_HOME/install-state.json"

echo "Removed:"
echo "  $BIN_DIR/engram-platform"
echo "  $BIN_DIR/engram"
echo "  $BIN_DIR/engram-hermes"
echo "  $BIN_DIR/engram-hermes-gateway"
echo "  $CLI_HOME/app"
echo "  $CLI_HOME/hermes"
echo "  $CLI_HOME/install-state.json"

if [[ "$PURGE" == "true" ]]; then
  remove_if_exists "$CLI_HOME/config.env"
  remove_if_exists "$CLI_HOME/state"
  remove_if_exists "$CLI_HOME/logs"
  remove_if_exists "$CLI_HOME/run"
  remove_if_exists "$CLI_HOME/hooks"
  remove_if_exists "$CLI_HOME/skills"
  remove_if_exists "$CLI_HOME/opencode"
  echo ""
  echo "Purged:"
  echo "  $CLI_HOME/config.env"
  echo "  $CLI_HOME/state"
  echo "  $CLI_HOME/logs"
  echo "  $CLI_HOME/run"
  echo "  $CLI_HOME/hooks"
  echo "  $CLI_HOME/skills"
  echo "  $CLI_HOME/opencode"
else
  echo ""
  echo "Kept:"
  echo "  $CLI_HOME/config.env"
  echo "  $CLI_HOME/state"
  echo "  $CLI_HOME/logs"
  echo "  $CLI_HOME/run"
  echo "  $CLI_HOME/hooks"
  echo "  $CLI_HOME/skills"
  echo "  $CLI_HOME/opencode"
  echo ""
  echo "Use --purge to remove retained runtime data."
fi
