#!/usr/bin/env bash

set -euo pipefail

APP_NAME="engram-platform"
DEFAULT_BRANCH="main"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
CYAN='\033[0;36m'
NC='\033[0m'

ENGRAM_HOME_DEFAULT="${ENGRAM_HOME:-$HOME/.engram-platform}"
INSTALL_ROOT="${ENGRAM_PLATFORM_INSTALL_DIR:-$ENGRAM_HOME_DEFAULT/app}"
CLI_HOME="${ENGRAM_CLI_HOME:-$ENGRAM_HOME_DEFAULT}"
BIN_DIR="${ENGRAM_PLATFORM_BIN_DIR:-$HOME/.local/bin}"
RELEASES_DIR="$INSTALL_ROOT/releases"
CURRENT_LINK="$INSTALL_ROOT/current"
CONFIG_FILE="$CLI_HOME/config.env"
INSTALL_STATE_FILE="$CLI_HOME/install-state.json"
RELEASE_METADATA_FILE="engram-release.json"

SOURCE_PATH=""
ARCHIVE_URL="${ENGRAM_PLATFORM_INSTALL_ARCHIVE_URL:-}"
GIT_URL="${ENGRAM_PLATFORM_GIT_URL:-}"
GIT_BRANCH="${ENGRAM_PLATFORM_GIT_REF:-$DEFAULT_BRANCH}"
PORT=""
MEMORY_GRAPH_URL=""
FORCE=false
START_AFTER_INSTALL=false
INSTALL_HERMES=false
START_HERMES_AFTER_INSTALL=false
RUN_HERMES_SETUP=false
HERMES_API_PORT="8100"
HERMES_PLATFORMS="telegram,discord,slack"
SKIP_INSTALL=false
SKIP_BUILD=false
NON_INTERACTIVE=false

INSTALL_SOURCE_TYPE=""
INSTALL_SOURCE_LOCATION=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCAL_REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

log_info() {
  printf "${CYAN}→${NC} %s\n" "$1" >&2
}

log_success() {
  printf "${GREEN}✓${NC} %s\n" "$1" >&2
}

log_warn() {
  printf "${YELLOW}⚠${NC} %s\n" "$1" >&2
}

log_error() {
  printf "${RED}✗${NC} %s\n" "$1" >&2
}

print_help() {
  cat <<'EOF'
Engram Platform Installer

Usage:
  bash scripts/install.sh [OPTIONS]

Options:
  --source PATH              Install from an existing local repo checkout
  --archive-url URL          Download a source archive (.tar.gz / .tgz) and install from it
  --git-url URL              Clone from a git repository and install from it
  --branch NAME              Git branch/ref to clone (default: main)
  --dir PATH                 Installation app root (default: ~/.engram-platform/app)
  --cli-home PATH            Runtime/config home (default: ~/.engram-platform)
  --bin-dir PATH             Global command directory (default: ~/.local/bin)
  --port PORT                Initialize runtime config with this port
  --memory-graph-url URL     Initialize runtime config to use this external Memory Graph
  --start                    Start the platform after installation
  --with-hermes              Install Hermes runtime sidecar and wrappers
  --start-hermes             Start Hermes API server after installation
  --hermes-api-port PORT     Hermes API server port (default: 8100)
  --non-interactive          Skip the interactive setup wizard and use defaults/flags only
  --skip-install             Skip pnpm install
  --skip-build               Skip pnpm build
  --force                    Allow reinstall into an existing target
  -h, --help                 Show this help

Notes:
  - If run inside a repo checkout, the installer can use that repo directly.
  - If no local source is available, provide --archive-url or --git-url.
  - After publishing this script to a raw URL, you can support:
      curl -fsSL <install-script-url> | bash
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --source)
      SOURCE_PATH="$2"
      shift 2
      ;;
    --archive-url)
      ARCHIVE_URL="$2"
      shift 2
      ;;
    --git-url)
      GIT_URL="$2"
      shift 2
      ;;
    --branch)
      GIT_BRANCH="$2"
      shift 2
      ;;
    --dir)
      INSTALL_ROOT="$2"
      RELEASES_DIR="$INSTALL_ROOT/releases"
      CURRENT_LINK="$INSTALL_ROOT/current"
      shift 2
      ;;
    --cli-home)
      CLI_HOME="$2"
      CONFIG_FILE="$CLI_HOME/config.env"
      shift 2
      ;;
    --bin-dir)
      BIN_DIR="$2"
      shift 2
      ;;
    --port)
      PORT="$2"
      shift 2
      ;;
    --memory-graph-url)
      MEMORY_GRAPH_URL="$2"
      shift 2
      ;;
    --start)
      START_AFTER_INSTALL=true
      shift
      ;;
    --with-hermes)
      INSTALL_HERMES=true
      shift
      ;;
    --start-hermes)
      INSTALL_HERMES=true
      START_HERMES_AFTER_INSTALL=true
      shift
      ;;
    --hermes-api-port)
      HERMES_API_PORT="$2"
      shift 2
      ;;
    --non-interactive)
      NON_INTERACTIVE=true
      shift
      ;;
    --skip-install)
      SKIP_INSTALL=true
      shift
      ;;
    --skip-build)
      SKIP_BUILD=true
      shift
      ;;
    --force)
      FORCE=true
      shift
      ;;
    -h|--help)
      print_help
      exit 0
      ;;
    *)
      log_error "Unknown option: $1"
      print_help
      exit 1
      ;;
  esac
done

ensure_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    log_error "Missing required command: $1"
    exit 1
  fi
}

resolve_pnpm_cmd() {
  if command -v pnpm >/dev/null 2>&1; then
    echo "pnpm"
    return 0
  fi

  if command -v corepack >/dev/null 2>&1; then
    echo "corepack pnpm"
    return 0
  fi

  log_error "pnpm not found, and corepack is unavailable"
  exit 1
}

detect_local_repo_source() {
  if [[ -n "$SOURCE_PATH" ]]; then
    return 0
  fi

  if [[ -f "$LOCAL_REPO_ROOT/package.json" ]] && grep -q '"name": "engram-platform"' "$LOCAL_REPO_ROOT/package.json"; then
    SOURCE_PATH="$LOCAL_REPO_ROOT"
  fi
}

prepare_source_snapshot() {
  local temp_dir="$1"
  local source_dir="$temp_dir/source"
  mkdir -p "$source_dir"

  detect_local_repo_source

  if [[ -n "$SOURCE_PATH" ]]; then
    local resolved_source
    resolved_source="$(cd "$SOURCE_PATH" && pwd)"
    INSTALL_SOURCE_TYPE="source"
    INSTALL_SOURCE_LOCATION="$resolved_source"
    log_info "Using local source: $resolved_source"
    rsync -a \
      --delete \
      --exclude '.git/' \
      --exclude 'node_modules/' \
      --exclude 'coverage/' \
      --exclude '.playwright-browsers/' \
      --exclude '.opencode/' \
      --exclude '.engram-platform-state/' \
      --exclude 'dist/' \
      --exclude '*.tsbuildinfo' \
      "$resolved_source"/ "$source_dir"/
    echo "$source_dir"
    return 0
  fi

  if [[ -n "$ARCHIVE_URL" ]]; then
    ensure_command curl
    ensure_command tar
    INSTALL_SOURCE_TYPE="archive"
    INSTALL_SOURCE_LOCATION="$ARCHIVE_URL"
    log_info "Downloading source archive: $ARCHIVE_URL"
    curl -fsSL "$ARCHIVE_URL" | tar -xzf - -C "$source_dir" --strip-components=1
    echo "$source_dir"
    return 0
  fi

  if [[ -n "$GIT_URL" ]]; then
    ensure_command git
    rm -rf "$source_dir"
    INSTALL_SOURCE_TYPE="git"
    INSTALL_SOURCE_LOCATION="$GIT_URL"
    log_info "Cloning source repository: $GIT_URL ($GIT_BRANCH)"
    git clone --depth 1 --branch "$GIT_BRANCH" "$GIT_URL" "$source_dir" >/dev/null 2>&1
    echo "$source_dir"
    return 0
  fi

  log_error "No install source available. Provide --source, --archive-url, or --git-url."
  exit 1
}

write_launcher() {
  local command_name="$1"
  local target_script="$2"
  local target_file="$BIN_DIR/$command_name"

  cat >"$target_file" <<EOF
#!/usr/bin/env bash
exec node "$target_script" "\$@"
EOF
  chmod +x "$target_file"
}

write_shell_wrapper() {
  local target_file="$1"
  local body="$2"
  cat >"$target_file" <<EOF
#!/usr/bin/env bash
set -e
$body
EOF
  chmod +x "$target_file"
}

is_interactive_setup() {
  [[ -t 0 && -t 1 && "$NON_INTERACTIVE" != "true" ]]
}

generate_api_key() {
  node -e 'console.log(`engram_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`)'
}

resolve_default_workspace_directory() {
  if [[ -d "$HOME/projects" ]]; then
    echo "$HOME/projects"
    return 0
  fi

  echo "$HOME"
}

prompt_text() {
  local __var_name="$1"
  local prompt="$2"
  local default_value="${3:-}"
  local response
  if [[ -n "$default_value" ]]; then
    read -r -p "$prompt [$default_value]: " response
    printf -v "$__var_name" '%s' "${response:-$default_value}"
  else
    read -r -p "$prompt: " response
    printf -v "$__var_name" '%s' "$response"
  fi
}

prompt_secret() {
  local __var_name="$1"
  local prompt="$2"
  local response
  read -r -s -p "$prompt: " response
  echo >&2
  printf -v "$__var_name" '%s' "$response"
}

prompt_yes_no() {
  local __var_name="$1"
  local prompt="$2"
  local default_value="$3"
  local suffix="y/N"
  if [[ "$default_value" == "true" ]]; then
    suffix="Y/n"
  fi

  local response
  read -r -p "$prompt [$suffix]: " response
  response="${response:-}"
  if [[ -z "$response" ]]; then
    printf -v "$__var_name" '%s' "$default_value"
    return 0
  fi

  case "${response,,}" in
    y|yes|true|1|on)
      printf -v "$__var_name" '%s' "true"
      ;;
    n|no|false|0|off)
      printf -v "$__var_name" '%s' "false"
      ;;
    *)
      printf -v "$__var_name" '%s' "$default_value"
      ;;
  esac
}

resolve_provider_env_name() {
  case "$1" in
    anthropic) echo "ANTHROPIC_API_KEY" ;;
    openai) echo "OPENAI_API_KEY" ;;
    openrouter) echo "OPENROUTER_API_KEY" ;;
    *) echo "OPENCODE_API_KEY" ;;
  esac
}

json_escape() {
  local value="${1:-}"
  python3 - <<'PY' "$value"
import json, sys
print(json.dumps(sys.argv[1]))
PY
}

write_install_state() {
  local release_dir="$1"
  local previous_release_id="$2"
  local release_id
  release_id="$(basename "$release_dir")"
  local source_type_json="null"
  local source_location_json="null"
  local source_ref_json="null"
  local hermes_gateway_url="http://127.0.0.1:$HERMES_API_PORT"

  if [[ -n "$INSTALL_SOURCE_TYPE" ]]; then
    source_type_json="$(json_escape "$INSTALL_SOURCE_TYPE")"
  fi
  if [[ -n "$INSTALL_SOURCE_LOCATION" ]]; then
    source_location_json="$(json_escape "$INSTALL_SOURCE_LOCATION")"
  fi
  if [[ "$INSTALL_SOURCE_TYPE" == "git" ]]; then
    source_ref_json="$(json_escape "$GIT_BRANCH")"
  fi

  mkdir -p "$CLI_HOME"

  cat >"$release_dir/$RELEASE_METADATA_FILE" <<EOF
{
  "version": 1,
  "releaseId": $(json_escape "$release_id"),
  "installedAt": $(json_escape "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"),
  "releaseRoot": $(json_escape "$release_dir"),
  "source": {
    "type": $source_type_json,
    "location": $source_location_json,
    "ref": $source_ref_json
  },
  "hermes": {
    "enabled": $([[ "$INSTALL_HERMES" == "true" ]] && echo "true" || echo "false"),
    "gatewayUrl": $(json_escape "$hermes_gateway_url"),
    "platforms": $(json_escape "$HERMES_PLATFORMS")
  }
}
EOF

  cat >"$INSTALL_STATE_FILE" <<EOF
{
  "version": 1,
  "installMode": "standalone",
  "cliHome": $(json_escape "$CLI_HOME"),
  "binDir": $(json_escape "$BIN_DIR"),
  "installRoot": $(json_escape "$INSTALL_ROOT"),
  "releasesDir": $(json_escape "$RELEASES_DIR"),
  "currentLink": $(json_escape "$CURRENT_LINK"),
  "currentReleaseId": $(json_escape "$release_id"),
  "previousReleaseId": $([[ -n "$previous_release_id" ]] && json_escape "$previous_release_id" || echo "null"),
  "source": {
    "type": $source_type_json,
    "location": $source_location_json,
    "ref": $source_ref_json
  },
  "hermes": {
    "enabled": $([[ "$INSTALL_HERMES" == "true" ]] && echo "true" || echo "false"),
    "gatewayUrl": $(json_escape "$hermes_gateway_url"),
    "platforms": $(json_escape "$HERMES_PLATFORMS"),
    "home": $(json_escape "$CLI_HOME/hermes")
  },
  "updatedAt": $(json_escape "$(date -u +"%Y-%m-%dT%H:%M:%SZ")")
}
EOF
}

configure_runtime() {
  local current_link="$1"

  if [[ -f "$CONFIG_FILE" && "$FORCE" != "true" ]]; then
    log_info "Keeping existing runtime config: $CONFIG_FILE"
    return 0
  fi

  local enable_memory_graph="false"
  local enable_auth="false"
  local gateway_api_key=""
  local gateway_auth_header_name="x-api-key"
  local anthropic_api_key=""
  local model_primary="claude-sonnet-4-6"
  local model_cheap=""
  local opencode_model_provider="anthropic"
  local opencode_model_id="claude-sonnet-4-6"
  local opencode_healthcheck_directory=""
  local provider_env_name=""
  local provider_env_value=""
  local enable_custom_skills="true"
  local extra_skills_paths=""
  local plugin_specs=""
  local file_edited_hook=""
  local session_completed_hook=""
  local enable_hermes="$INSTALL_HERMES"
  local run_hermes_setup="$RUN_HERMES_SETUP"

  if [[ -n "$PORT" ]]; then
    :
  else
    PORT="3030"
  fi

  if [[ -n "$MEMORY_GRAPH_URL" ]]; then
    enable_memory_graph="true"
  fi

  local default_workspace_directory
  default_workspace_directory="$(resolve_default_workspace_directory)"
  opencode_healthcheck_directory="$default_workspace_directory"

  if is_interactive_setup; then
    echo ""
    echo "Engram Platform setup wizard"
    echo "This step configures gateway, models, skills, hooks, and plugins."
    echo ""

    prompt_text PORT "Gateway port" "$PORT"

    prompt_yes_no enable_memory_graph "Use external Memory Graph" "$enable_memory_graph"
    if [[ "$enable_memory_graph" == "true" ]]; then
      prompt_text MEMORY_GRAPH_URL "Memory Graph base URL" "${MEMORY_GRAPH_URL:-http://127.0.0.1:8000}"
    else
      MEMORY_GRAPH_URL=""
    fi

    prompt_yes_no enable_auth "Enable gateway API-key auth" "false"
    if [[ "$enable_auth" == "true" ]]; then
      local generated_key
      generated_key="$(generate_api_key)"
      prompt_text gateway_auth_header_name "Gateway auth header" "$gateway_auth_header_name"
      prompt_text gateway_api_key "Gateway API key" "$generated_key"
    fi

    local enable_planner="false"
    prompt_yes_no enable_planner "Enable Anthropic planner" "false"
    if [[ "$enable_planner" == "true" ]]; then
      prompt_secret anthropic_api_key "Anthropic API key"
      prompt_text model_primary "Primary planner model" "$model_primary"
      local enable_cheap_model="false"
      prompt_yes_no enable_cheap_model "Enable cheap routing model" "false"
      if [[ "$enable_cheap_model" == "true" ]]; then
        prompt_text model_cheap "Cheap model id" "claude-3-5-haiku-latest"
      fi
    fi

    echo "OpenCode execution is local-only."
    prompt_text opencode_model_provider "OpenCode local model provider" "$opencode_model_provider"
    prompt_text opencode_model_id "OpenCode local model id" "$opencode_model_id"
    prompt_text opencode_healthcheck_directory "Default coding workspace directory" "$opencode_healthcheck_directory"

    local provider_api_key=""
    if [[ "$opencode_model_provider" == "anthropic" && -n "$anthropic_api_key" ]]; then
      provider_env_name="ANTHROPIC_API_KEY"
      provider_env_value="$anthropic_api_key"
    else
      prompt_secret provider_api_key "API key for provider ${opencode_model_provider} (leave empty to skip)"
      if [[ -n "$provider_api_key" ]]; then
        provider_env_name="$(resolve_provider_env_name "$opencode_model_provider")"
        provider_env_value="$provider_api_key"
      fi
    fi

    prompt_yes_no enable_custom_skills "Enable user custom skills directory" "true"
    prompt_text extra_skills_paths "Additional skill directories (comma-separated, blank to skip)" ""
    prompt_text plugin_specs "OpenCode plugins (comma-separated specs, blank to skip)" ""

    local enable_hooks="false"
    prompt_yes_no enable_hooks "Configure OpenCode hooks" "false"
    if [[ "$enable_hooks" == "true" ]]; then
      echo "Hook commands run through: bash -lc '<your command>'"
      prompt_text file_edited_hook "file_edited hook command (blank to skip)" ""
      prompt_text session_completed_hook "session_completed hook command (blank to skip)" ""
    fi

    if [[ "$START_AFTER_INSTALL" != "true" ]]; then
      prompt_yes_no START_AFTER_INSTALL "Start platform after install" "true"
    fi

    prompt_yes_no enable_hermes "Install Hermes runtime sidecar" "$enable_hermes"
    if [[ "$enable_hermes" == "true" ]]; then
      INSTALL_HERMES=true
      prompt_text HERMES_API_PORT "Hermes API server port" "$HERMES_API_PORT"
      prompt_text HERMES_PLATFORMS "Hermes platform allowlist (comma-separated)" "$HERMES_PLATFORMS"
      prompt_yes_no run_hermes_setup "Run Hermes setup wizard after install" "true"
      RUN_HERMES_SETUP="$run_hermes_setup"
      prompt_yes_no START_HERMES_AFTER_INSTALL "Start Hermes API server after install" "false"
    fi
  else
    if [[ -n "$MEMORY_GRAPH_URL" ]]; then
      enable_memory_graph="true"
    fi
    enable_custom_skills="true"
  fi

  ENGRAM_SETUP_CLI_HOME="$CLI_HOME" \
  ENGRAM_SETUP_CURRENT_LINK="$current_link" \
  ENGRAM_SETUP_CONFIG_FILE="$CONFIG_FILE" \
  ENGRAM_SETUP_FORCE="$FORCE" \
  ENGRAM_SETUP_PORT="$PORT" \
  ENGRAM_SETUP_ENABLE_MEMORY_GRAPH="$enable_memory_graph" \
  ENGRAM_SETUP_MEMORY_GRAPH_URL="$MEMORY_GRAPH_URL" \
  ENGRAM_SETUP_ENABLE_AUTH="$enable_auth" \
  ENGRAM_SETUP_API_KEY="$gateway_api_key" \
  ENGRAM_SETUP_AUTH_HEADER_NAME="$gateway_auth_header_name" \
  ENGRAM_SETUP_ANTHROPIC_API_KEY="$anthropic_api_key" \
  ENGRAM_SETUP_MODEL_PRIMARY="$model_primary" \
  ENGRAM_SETUP_MODEL_CHEAP="$model_cheap" \
  ENGRAM_SETUP_OPENCODE_MODEL_PROVIDER="$opencode_model_provider" \
  ENGRAM_SETUP_OPENCODE_MODEL_ID="$opencode_model_id" \
  ENGRAM_SETUP_OPENCODE_HEALTHCHECK_DIRECTORY="$opencode_healthcheck_directory" \
  ENGRAM_SETUP_PROVIDER_ENV_NAME="$provider_env_name" \
  ENGRAM_SETUP_PROVIDER_ENV_VALUE="$provider_env_value" \
  ENGRAM_SETUP_ENABLE_CUSTOM_SKILLS="$enable_custom_skills" \
  ENGRAM_SETUP_EXTRA_SKILLS_PATHS="$extra_skills_paths" \
  ENGRAM_SETUP_PLUGIN_SPECS="$plugin_specs" \
  ENGRAM_SETUP_FILE_EDITED_HOOK="$file_edited_hook" \
  ENGRAM_SETUP_SESSION_COMPLETED_HOOK="$session_completed_hook" \
  ENGRAM_SETUP_ENABLE_HERMES="$INSTALL_HERMES" \
  ENGRAM_SETUP_HERMES_GATEWAY_URL="http://127.0.0.1:$HERMES_API_PORT" \
  ENGRAM_SETUP_HERMES_VALIDATE_ON_BOOT="$START_HERMES_AFTER_INSTALL" \
  ENGRAM_SETUP_HERMES_PLATFORMS="$HERMES_PLATFORMS" \
    node "$current_link/scripts/install-configure.js" >/dev/null

  log_success "Runtime configuration written"
}

install_hermes_runtime() {
  local current_link="$1"
  local release_id="$2"
  if [[ "$INSTALL_HERMES" != "true" ]]; then
    return 0
  fi

  ensure_command python3

  local hermes_home="$CLI_HOME/hermes"
  local hermes_runtime_dir="$current_link/services/gateway-hermes/runtime"
  local hermes_venv="$hermes_home/venv"
  local hermes_python="$hermes_venv/bin/python"
  local hermes_pip="$hermes_venv/bin/pip"
  local hermes_env="$hermes_home/.env"
  local hermes_config="$hermes_home/config.yaml"
  local hermes_release_marker="$hermes_home/runtime-release.txt"

  mkdir -p "$hermes_home"

  if [[ ! -x "$hermes_python" || "$FORCE" == "true" ]]; then
    log_info "Installing Hermes runtime virtualenv"
    rm -rf "$hermes_venv"
    python3 -m venv "$hermes_venv"
    "$hermes_python" -m pip install --upgrade pip setuptools wheel >/dev/null
    "$hermes_pip" install -e "${hermes_runtime_dir}[messaging]" >/dev/null
    log_success "Hermes runtime installed"
  else
    log_info "Refreshing Hermes runtime package"
    "$hermes_pip" install --upgrade --force-reinstall "${hermes_runtime_dir}[messaging]" >/dev/null
    log_success "Hermes runtime refreshed"
  fi

  local anthropic_key=""
  local openai_key=""
  local openrouter_key=""
  if [[ -f "$CONFIG_FILE" ]]; then
    anthropic_key="$(grep -E "^ANTHROPIC_API_KEY=" "$CONFIG_FILE" 2>/dev/null | tail -n1 | sed "s/^[^=]*=//" | sed "s/^'//; s/'$//" || true)"
    openai_key="$(grep -E "^OPENAI_API_KEY=" "$CONFIG_FILE" 2>/dev/null | tail -n1 | sed "s/^[^=]*=//" | sed "s/^'//; s/'$//" || true)"
    openrouter_key="$(grep -E "^OPENROUTER_API_KEY=" "$CONFIG_FILE" 2>/dev/null | tail -n1 | sed "s/^[^=]*=//" | sed "s/^'//; s/'$//" || true)"
  fi

  cat >"$hermes_env" <<EOF
API_SERVER_ENABLED=true
API_SERVER_HOST=127.0.0.1
API_SERVER_PORT=$HERMES_API_PORT
HERMES_QUIET=1
ENGRAM_PLATFORM_GATEWAY_URL=http://127.0.0.1:${PORT}
${anthropic_key:+ANTHROPIC_API_KEY=$anthropic_key}
${openai_key:+OPENAI_API_KEY=$openai_key}
${openrouter_key:+OPENROUTER_API_KEY=$openrouter_key}
EOF

  if [[ ! -f "$hermes_config" ]]; then
    cat >"$hermes_config" <<EOF
model:
  default: "anthropic/claude-sonnet-4-6"
platforms:
  api_server:
    enabled: true
    extra:
      host: "127.0.0.1"
      port: $HERMES_API_PORT
EOF
  fi

  write_shell_wrapper "$BIN_DIR/engram-hermes" "export HERMES_HOME=$(printf '%q' "$hermes_home")
export HERMES_OPTIONAL_SKILLS=$(printf '%q' "$current_link/services/gateway-hermes/runtime/optional-skills")
exec $(printf '%q' "$hermes_python") -m hermes_cli.main \"\$@\""

  write_shell_wrapper "$BIN_DIR/engram-hermes-gateway" "export HERMES_HOME=$(printf '%q' "$hermes_home")
export HERMES_OPTIONAL_SKILLS=$(printf '%q' "$current_link/services/gateway-hermes/runtime/optional-skills")
exec $(printf '%q' "$hermes_python") -m hermes_cli.main gateway \"\$@\""

  printf '%s\n' "$release_id" >"$hermes_release_marker"

  log_success "Hermes wrappers installed in $BIN_DIR"
}

run_hermes_setup_if_requested() {
  if [[ "$INSTALL_HERMES" != "true" || "$RUN_HERMES_SETUP" != "true" ]]; then
    return 0
  fi

  log_info "Running Hermes setup wizard"
  "$BIN_DIR/engram-hermes" setup
}

wait_for_http_ok() {
  local url="$1"
  local attempts="${2:-50}"
  local sleep_seconds="${3:-0.2}"

  for ((i=0; i<attempts; i+=1)); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep "$sleep_seconds"
  done
  return 1
}

start_hermes_if_requested() {
  if [[ "$INSTALL_HERMES" != "true" || "$START_HERMES_AFTER_INSTALL" != "true" ]]; then
    return 0
  fi

  local hermes_home="$CLI_HOME/hermes"
  local hermes_log="$hermes_home/gateway.log"
  mkdir -p "$hermes_home"

  log_info "Starting Hermes API server"
  HERMES_HOME="$hermes_home" "$BIN_DIR/engram-hermes-gateway" stop >/dev/null 2>&1 || true
  if command -v setsid >/dev/null 2>&1; then
    setsid -f env HERMES_HOME="$hermes_home" "$BIN_DIR/engram-hermes-gateway" run --replace >"$hermes_log" 2>&1 </dev/null
  else
    nohup env HERMES_HOME="$hermes_home" "$BIN_DIR/engram-hermes-gateway" run --replace >"$hermes_log" 2>&1 </dev/null &
  fi

  if wait_for_http_ok "http://127.0.0.1:$HERMES_API_PORT/health" 60 0.5; then
    log_success "Hermes API server is healthy on $HERMES_API_PORT"
  else
    log_warn "Hermes API server did not become healthy in time; check $hermes_log"
  fi
}

start_after_install() {
  local installed_bin="$1"
  if [[ "$START_AFTER_INSTALL" == "true" ]]; then
    ENGRAM_CLI_HOME="$CLI_HOME" "$installed_bin" start
  fi
}

cleanup_temp_dir() {
  if [[ -n "${ENGRAM_INSTALL_TEMP_DIR:-}" ]] && [[ -d "${ENGRAM_INSTALL_TEMP_DIR:-}" ]]; then
    rm -rf "${ENGRAM_INSTALL_TEMP_DIR:?}"
  fi
}

main() {
  ensure_command node
  ensure_command rsync

  local pnpm_cmd
  pnpm_cmd="$(resolve_pnpm_cmd)"
  local previous_release_id=""

  if [[ -L "$CURRENT_LINK" || -d "$CURRENT_LINK" ]]; then
    previous_release_id="$(basename "$(readlink -f "$CURRENT_LINK" 2>/dev/null || true)")"
  fi

  mkdir -p "$RELEASES_DIR" "$BIN_DIR" "$CLI_HOME"

  local temp_dir
  temp_dir="$(mktemp -d)"
  ENGRAM_INSTALL_TEMP_DIR="$temp_dir"
  trap cleanup_temp_dir EXIT

  local source_dir
  source_dir="$(prepare_source_snapshot "$temp_dir")"

  local stamp
  stamp="$(date +%Y%m%d%H%M%S)"
  local release_dir="$RELEASES_DIR/$stamp"
  local release_id="$stamp"

  if [[ -e "$release_dir" ]]; then
    if [[ "$FORCE" != "true" ]]; then
      log_error "Target release already exists: $release_dir"
      exit 1
    fi
    rm -rf "$release_dir"
  fi

  mkdir -p "$release_dir"
  rsync -a --delete "$source_dir"/ "$release_dir"/
  log_success "Copied application to $release_dir"

  if [[ "$SKIP_INSTALL" != "true" ]]; then
    log_info "Installing Node dependencies"
    bash -lc "cd \"$release_dir\" && $pnpm_cmd install --frozen-lockfile" >/dev/null
    log_success "Dependencies installed"
  fi

  if [[ "$SKIP_BUILD" != "true" ]]; then
    log_info "Building platform"
    bash -lc "cd \"$release_dir\" && $pnpm_cmd build" >/dev/null
    log_success "Platform build completed"
  fi

  write_install_state "$release_dir" "$previous_release_id"
  ln -sfn "$release_dir" "$CURRENT_LINK"
  log_success "Updated current install -> $CURRENT_LINK"

  local main_bin="$CURRENT_LINK/bin/engram-platform.js"
  write_launcher "engram-platform" "$main_bin"
  write_launcher "engram" "$main_bin"
  log_success "Installed global commands in $BIN_DIR"

  configure_runtime "$CURRENT_LINK"
  install_hermes_runtime "$CURRENT_LINK" "$release_id"
  run_hermes_setup_if_requested
  start_hermes_if_requested
  start_after_install "$BIN_DIR/engram-platform"

  echo ""
  echo "Installed:"
  echo "  App:  $CURRENT_LINK"
  echo "  Release: $release_id"
  echo "  Home: $CLI_HOME"
  echo "  Bin:  $BIN_DIR/engram-platform"
  echo ""
  echo "Next:"
  echo "  engram-platform start"
  echo "  engram-platform status"
  echo "  engram-platform doctor"
  echo "  engram-platform stop"
  if [[ "$INSTALL_HERMES" == "true" ]]; then
    echo "  engram-hermes setup"
    echo "  engram-hermes-gateway run"
    echo "  engram-hermes-gateway stop"
  fi

  if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
    echo ""
    echo "PATH note:"
    echo "  $BIN_DIR is not currently in PATH for this shell."
    echo "  Reload your shell or run: source ~/.profile"
  fi
}

main
