#!/bin/sh
# Familiar approval hook, POSIX sh version, for the events that only log (the protocol is described in src/core/hook-protocol.js).
# usage: familiar-hook.sh <EventName> <spool folder>
#
# This program never waits and never prints a decision: the blocking PermissionRequest runs the Node version (familiar-hook.js), which
# checks the signature of a decision. The spool folder comes as an argument, never from the environment.
# FAIL-OPEN: on every error this exits 0 with no output. It logs only while a window listens, and only values of the exact shape the
# extension accepts: a value of any other shape is left out of the line, never copied.
kind=$1
sp=$2
max_head=65536 # the fields read below come first in the payload; the rest (a tool result can be large) is drained

drain() { cat > /dev/null; exit 0; }

case $kind in PostToolUse|PostToolUseFailure|SessionStart|Stop|Interrupt|PermissionDenied) ;; *) drain ;; esac
[ -n "$sp" ] && [ -d "$sp" ] && [ ! -L "$sp" ] && [ -O "$sp" ] || drain

now=$(date +%s 2> /dev/null)
case $now in ''|*[!0-9]*) drain ;; esac
# Nanoseconds, or whole seconds where date has no %N (some macOS versions print the letter).
t0=$(date +%s%N 2> /dev/null)
case $t0 in *[!0-9]*) t0= ;; esac
[ "${#t0}" -ge 19 ] || t0=${now}000000000

# Log only while a window listens (a lease that ran out less than two minutes ago counts): with no window the log would only grow.
listening=
for lease in "$sp"/lease/*; do
  [ -f "$lease" ] && [ ! -L "$lease" ] || continue
  exp=
  read -r exp < "$lease" 2> /dev/null
  case $exp in ''|*[!0-9]*) continue ;; esac
  if [ "$exp" -gt $((now - 120)) ]; then listening=1; break; fi
done
[ -n "$listening" ] || drain

head=$(head -c $max_head)
cat > /dev/null

field() { # field <name>: the first string value of "name" in the head of the payload, or nothing
  case $head in *"\"$1\":\""*) ;; *) return 0 ;; esac
  v=${head#*\"$1\":\"}
  printf '%s' "${v%%\"*}"
}

session=$(field session_id)
case $session in ????????-????-????-????-????????????) ;; *) session= ;; esac
case $session in *[!0-9a-fA-F-]*) session= ;; esac
tool=$(field tool_name)
case $tool in ''|*[!A-Za-z0-9_.:-]*) tool= ;; esac
[ "${#tool}" -le 200 ] || tool=
mode=$(field permission_mode)
case $mode in ''|*[!A-Za-z]*) mode= ;; esac
[ "${#mode}" -le 40 ] || mode=

# A sub-agent's event names it, before the tool input: a key of the same name inside the input is not the agent.
head=${head%%'"tool_input"'*}
agent=$(field agent_id)
case $agent in *[!A-Za-z0-9_-]*) agent= ;; esac
[ "${#agent}" -le 128 ] || agent=

printf '{"v":1,"t":%s,"id":"-","pid":%s,"ev":"%s","what":"state","session":"%s","tool":"%s","mode":"%s","agent":"%s"}\n' \
  "$t0" "$$" "$kind" "$session" "$tool" "$mode" "$agent" >> "$sp/events.jsonl" 2> /dev/null
exit 0
