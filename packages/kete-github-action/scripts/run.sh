#!/usr/bin/env bash
# Kete-owned. The action's one step (../README.md): checks the job, runs the step image with the inputs as its
# PLUGIN_* settings, then does what only GitHub needs: outputs, job summary, pull request and comment.
# Every value arrives in the environment and is passed on by name, so none is in a command line.
set -euo pipefail
shopt -s nocasematch # true/True/TRUE alike

refuse() {
  echo "::error title=Kete Code::$*"
  echo "outcome=refused" >> "$GITHUB_OUTPUT"
  exit 2
}
is_true() { [[ "$1" =~ ^(true|1|yes)$ ]]; }
wants_push() { [[ -n "$PLUGIN_PUSH_BRANCH" && "$PLUGIN_PUSH_BRANCH" != false ]]; }

# pull_request_target runs with the base repository's secrets on a change anyone can send.
[ "$GITHUB_EVENT_NAME" != pull_request_target ] || refuse "pull_request_target isn't supported: it would give a stranger's change your secrets. Use pull_request."
command -v docker >/dev/null || refuse "this action needs a Linux runner with Docker."

image="$KETE_IMAGE"
if [ -z "$image" ]; then
  [[ "$KETE_ACTION_REF" =~ ^kete-v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] ||
    refuse "pin the action to a release tag such as @kete-v0.3.1, or set the image input."
  image="ghcr.io/kete-org/kete-harness-plugin:$KETE_ACTION_REF"
fi

workspace="$GITHUB_WORKSPACE"
# The agent can read the workspace, so the job's token must not be in it.
if git -c safe.directory='*' -C "$workspace" config --local --name-only --get-regexp '^http\..*\.extraheader$' >/dev/null 2>&1; then
  refuse "the checkout left its token in .git/config, where the agent could read it. Set persist-credentials: false on actions/checkout."
fi
if is_true "$KETE_OPEN_PR" && ! wants_push; then refuse "open_pr needs push_branch."; fi

tmp="$(mktemp -d "${RUNNER_TEMP:-/tmp}/kete-action.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/home"

settings=()
while IFS= read -r name; do settings+=(-e "$name"); done < <(compgen -e PLUGIN_)
# The step image's names for the pull request's target and for the credentials it pushes with (and hides from
# the agent).
export DRONE_TARGET_BRANCH="${GITHUB_BASE_REF:-}"
if wants_push; then
  export DRONE_NETRC_MACHINE="${GITHUB_SERVER_URL#https://}" DRONE_NETRC_USERNAME=x-access-token DRONE_NETRC_PASSWORD="$GH_TOKEN"
  settings+=(-e DRONE_NETRC_MACHINE -e DRONE_NETRC_USERNAME -e DRONE_NETRC_PASSWORD)
fi

# Nothing the run prints may act as a workflow command.
stop="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
echo "::stop-commands::$stop"
code=0
docker run --rm --init --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
  -v "$workspace:$workspace" -v "$tmp:$tmp" -e HOME="$tmp/home" \
  -e DRONE_WORKSPACE="$workspace" -e DRONE_OUTPUT="$tmp/out.env" -e DRONE_TARGET_BRANCH \
  "${settings[@]}" "$image" 2>&1 || code=$?
echo "::$stop::"
# The run's worktree lived in $tmp.
git -c safe.directory='*' -C "$workspace" worktree prune 2>/dev/null || true

touch "$tmp/out.env"
output() { sed -n "s/^$1=//p" "$tmp/out.env" | tail -n1; }
outcome="$(output KETE_OUTCOME)"
branch="$(output KETE_BRANCH)"
{
  echo "outcome=${outcome:-error}"
  echo "summary=$(output KETE_SUMMARY)"
  echo "branch=$branch"
} >> "$GITHUB_OUTPUT"

summary="$workspace/$PLUGIN_OUTPUT_DIR/summary.md"
# A run that never started writes no summary.md; an older one must not be shown for it.
if [[ -z "$outcome" || "$outcome" = refused || ! -f "$summary" ]]; then
  summary="$tmp/summary.md"
  printf '## Kete Code: %s\n\n%s\n' "${outcome:-error}" "$(output KETE_SUMMARY)" > "$summary"
fi
head -c 60000 "$summary" > "$tmp/body.md"
cat "$tmp/body.md" >> "$GITHUB_STEP_SUMMARY"

if is_true "$KETE_OPEN_PR" && [ -n "$branch" ]; then
  url="$(gh pr create --repo "$GITHUB_REPOSITORY" --head "$branch" --base "${GITHUB_HEAD_REF:-$GITHUB_REF_NAME}" \
    --title "Kete Code: ${PLUGIN_PRESET:-changes}" --body-file "$tmp/body.md")"
  echo "pr_url=$url" >> "$GITHUB_OUTPUT"
  echo "Opened $url"
fi

if is_true "$KETE_COMMENT"; then
  if [ -z "$KETE_PR_NUMBER" ]; then
    echo "::warning title=Kete Code::comment only works on pull_request events; nothing was posted."
  else
    marker="<!-- kete-code -->"
    { echo "$marker"; cat "$tmp/body.md"; } > "$tmp/comment.md"
    comments="repos/$GITHUB_REPOSITORY/issues"
    previous="$(gh api --paginate "$comments/$KETE_PR_NUMBER/comments" \
      --jq ".[] | select(.user.type == \"Bot\" and (.body | startswith(\"$marker\"))) | .id" | tail -n1)"
    if [ -n "$previous" ]; then
      gh api --method PATCH "$comments/comments/$previous" -F "body=@$tmp/comment.md" --silent
    else
      gh api --method POST "$comments/$KETE_PR_NUMBER/comments" -F "body=@$tmp/comment.md" --silent
    fi
  fi
fi

exit "$code"
