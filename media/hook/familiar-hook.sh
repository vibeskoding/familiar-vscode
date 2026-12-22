#!/bin/sh
# Familiar approval hook, POSIX sh version (the protocol and limits are described in src/core/hook-protocol.js).
# usage: familiar-hook.sh <EventName>        env: FAMILIAR_SPOOL (spool folder)  FAMILIAR_WAIT (seconds to wait, default 45)
#
# FAIL-OPEN: on every error, and whenever there is no fresh lease, this exits 0 with no output, so the CLI shows its own
# dialog in the terminal. Only PermissionRequest ever waits; every other event only appends one metadata line.
# A machine without `date +%N`, or with a `sleep` that takes no fractions, runs the Node version (familiar-hook.js) instead.
kind=$1
sp=$FAMILIAR_SPOOL
w=${FAMILIAR_WAIT:-45}
here=${0%/*}
max_request=67108864
max_decision=65536

drain() { cat > /dev/null; exit 0; }

[ -n "$sp" ] && [ -d "$sp" ] && [ ! -L "$sp" ] && [ -O "$sp" ] || drain
case $w in ''|*[!0-9]*) w=45 ;; esac

t0=$(date +%s%N 2> /dev/null)
case $t0 in
  ''|*[!0-9]*)
    command -v node > /dev/null 2>&1 || drain
    exec node "$here/familiar-hook.js" "$kind"
    ;;
esac

log() { # log <what> [extra json members]
  printf '{"v":1,"t":%s,"id":"%s","pid":%s,"ev":"%s","what":"%s"%s}\n' "$t0" "${id:--}" "$$" "$kind" "$1" "$2" >> "$sp/events.jsonl" 2> /dev/null
}

field() { # field <name> <text>: the first string value of "name" in the text, or nothing
  case $2 in *"\"$1\":\""*) ;; *) return 0 ;; esac
  v=${2#*\"$1\":\"}
  printf '%s' "${v%%\"*}"
}

case $kind in
  PermissionRequest) ;;
  *)
    payload=$(head -c $max_request)
    cat > /dev/null
    log state ",\"session\":\"$(field session_id "$payload")\",\"tool\":\"$(field tool_name "$payload")\",\"mode\":\"$(field permission_mode "$payload")\""
    exit 0
    ;;
esac

# Lease first, shell built-ins only: no fresh lease, no card, no wait.
exp=
[ -f "$sp/lease" ] && read -r exp < "$sp/lease"
case $exp in ''|*[!0-9]*) drain ;; esac
[ "$exp" -gt "$(date +%s)" ] || drain

if ! sleep 0.001 2> /dev/null; then
  command -v node > /dev/null 2>&1 || drain
  exec node "$here/familiar-hook.js" "$kind"
fi

id=$t0-$$
mkdir -p "$sp/req" "$sp/dec" "$sp/cancel" 2> /dev/null || drain
head -c $((max_request + 1)) > "$sp/req/.$id.tmp" 2> /dev/null || { rm -f "$sp/req/.$id.tmp"; drain; }
cat > /dev/null
set -- $(wc -c < "$sp/req/.$id.tmp")
if [ "$1" -gt "$max_request" ]; then # too large to show as a card: the terminal dialog stays
  rm -f "$sp/req/.$id.tmp"
  exit 0
fi
mv "$sp/req/.$id.tmp" "$sp/req/$id.json" 2> /dev/null || { rm -f "$sp/req/.$id.tmp"; exit 0; }
log request ""

end() { # end <reason>
  rm -f "$sp/req/$id.json" "$sp/cancel/$id" 2> /dev/null
  log end ",\"reason\":\"$1\""
}
trap 'end term; exit 143' TERM INT HUP

i=0
max=$((w * 20))
while [ "$i" -lt "$max" ]; do
  if [ -f "$sp/dec/$id" ]; then
    set -- $(wc -c < "$sp/dec/$id")
    d=
    [ "$1" -le "$max_decision" ] && d=$(cat "$sp/dec/$id")
    rm -f "$sp/dec/$id"
    case $d in
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"'*|'{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny"'*)
        printf '%s\n' "$d"
        end decided
        ;;
      *) end cancelled ;;
    esac
    exit 0
  fi
  if [ -f "$sp/cancel/$id" ]; then
    end cancelled
    exit 0
  fi
  sleep 0.05
  i=$((i + 1))
  if [ $((i % 20)) -eq 0 ]; then # about once a second: the extension is gone when its lease ran out
    exp=
    [ -f "$sp/lease" ] && read -r exp < "$sp/lease"
    case $exp in ''|*[!0-9]*) end lease; exit 0 ;; esac
    [ "$exp" -gt "$(date +%s)" ] || { end lease; exit 0; }
  fi
done
end timeout
exit 0
