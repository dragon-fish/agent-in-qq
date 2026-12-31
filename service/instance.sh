# Runs before either macOS entry point touches the supervisor or state.
#
# An instance is one bot. Its name keys the launchd label and tells its process
# from the others'; unset, it is the backend's name.
BACKEND=${QQ_AGENT_BACKEND:-claude}
case "$BACKEND" in
  claude|codex) ;;
  *)
    echo 'QQ_AGENT_BACKEND must be claude or codex' >&2
    exit 1
    ;;
esac

INSTANCE=${QQ_INSTANCE:-$BACKEND}
case "$INSTANCE" in
  "$BACKEND") ;;
  claude|codex)
    echo "QQ_INSTANCE=$INSTANCE is the default $INSTANCE bot's name; this one runs $BACKEND" >&2
    exit 1
    ;;
  *[!a-z0-9-]*)
    echo 'QQ_INSTANCE may only hold a-z, 0-9 and -' >&2
    exit 1
    ;;
esac

# Only the default Claude bot has a default state directory. A session a bridge
# opened inherits that bridge's QQ_STATE_DIR, so the comparison matters even
# when one was given: two bridges on one directory are two gateways of one bot.
if [ "$INSTANCE" = claude ]; then
  STATE_DIR=${QQ_STATE_DIR:-$HOME/.claude/channels/qq}
else
  STATE_DIR=${QQ_STATE_DIR:?$INSTANCE requires a separate QQ_STATE_DIR}
  if [ -d "$STATE_DIR" ] && [ -d "$HOME/.claude/channels/qq" ] &&
     [ "$(cd "$STATE_DIR" && pwd -P)" = "$(cd "$HOME/.claude/channels/qq" && pwd -P)" ]; then
    echo "$INSTANCE requires a separate QQ_STATE_DIR" >&2
    exit 1
  fi
fi

# This instance's bridges. One started by hand names neither instance nor
# backend, and counts as the default Claude bot.
bridge_processes() {
  ps -axo pid=,args= | awk -v instance="$INSTANCE" '
    $2 ~ /(^|\/)bun$/ && $0 ~ /src\/index\.ts([[:space:]]|$)/ {
      name = ""; backend = "claude"
      for (i = 3; i <= NF; i++) {
        if (index($i, "--qq-instance=") == 1) name = substr($i, 15)
        if (index($i, "--qq-agent-backend=") == 1) backend = substr($i, 20)
      }
      if ((name == "" ? backend : name) == instance) print
    }
  '
}
