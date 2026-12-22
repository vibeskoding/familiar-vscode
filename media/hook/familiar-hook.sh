#!/bin/sh
# Familiar approval hook, POSIX sh version, for the events that only log (the protocol is described in src/core/hook-protocol.js).
# usage: familiar-hook.sh <EventName> <spool folder>
#
# This program never waits and never prints a decision: the blocking PermissionRequest runs the Node version (familiar-hook.js), which
# checks the signature of a decision. The spool folder comes as an argument, never from the environment.
# FAIL-OPEN: on every error this exits 0 with no output.
kind=$1
sp=$2
max_request=65536 # the fields read below come first in the payload; the rest (a tool result can be large) is drained

drain() { cat > /dev/null; exit 0; }

[ "$kind" != PermissionRequest ] || drain
[ -n "$sp" ] && [ -d "$sp" ] && [ ! -L "$sp" ] && [ -O "$sp" ] || drain

t0=$(date +%s%N 2> /dev/null)
case $t0 in ''|*[!0-9]*) drain ;; esac

field() { # field <name> <text>: the first string value of "name" in the text, or nothing
  case $2 in *"\"$1\":\""*) ;; *) return 0 ;; esac
  v=${2#*\"$1\":\"}
  printf '%s' "${v%%\"*}"
}

payload=$(head -c $max_request)
cat > /dev/null
printf '{"v":1,"t":%s,"id":"-","pid":%s,"ev":"%s","what":"state","session":"%s","tool":"%s","mode":"%s"}\n' \
  "$t0" "$$" "$kind" "$(field session_id "$payload")" "$(field tool_name "$payload")" "$(field permission_mode "$payload")" >> "$sp/events.jsonl" 2> /dev/null
exit 0
