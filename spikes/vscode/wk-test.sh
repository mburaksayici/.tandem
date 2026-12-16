#!/bin/bash
# Real WKWebView (tauri://localhost origin) -> proxy iframe; agent edit; open diff via bridge; snapshot.
# Needs run.ts running. Usage: bash spikes/vscode/wk-test.sh /tmp/aide-wave1/B-wkwebview.png [seconds]
set -u
DIR=$(dirname "$0")
[ -x /tmp/aide-b-wkhost ] || swiftc -O "$DIR/wkhost.swift" -o /tmp/aide-b-wkhost
S=/tmp/aide-b/state.json
URL=$(jq -r .proxyUrl $S); BR=$(jq -r .bridge.url $S); TK=$(jq -r .bridge.token $S)
API=$(jq -r '.folders[0].path' $S); SHA=$(jq -r '.snaps["spike-api"]' $S)
/tmp/aide-b-wkhost "$URL" "$1" "${2:-20}" &
HOST=$!
start=$(date +%s)
printf '\nexport const version = "2.0.0"; // added by agent\n' >> "$API/src/server.ts"
body=$(jq -nc --arg l "aide-snap:/spike-api/$SHA/src/server.ts" --arg r "file://$API/src/server.ts" '{left:$l,right:$r,title:"server.ts (turn 1)"}')
changes=$(jq -nc --argjson f "$body" '{label:"Turn 1: 1 file",files:[$f]}')
for i in $(seq 1 60); do
  code=$(curl -s --max-time 15 -o /dev/null -w '%{http_code}' -H "authorization: Bearer $TK" -d "$changes" "$BR/changes")
  [ "$code" = 200 ] && break; sleep 0.25
done
echo "bridge answered after ~$(( $(date +%s) - start ))s (changes=$code)"
echo "open-diff: $(curl -s --max-time 15 -H "authorization: Bearer $TK" -d "$body" "$BR/open-diff")"
echo "no token: $(curl -s --max-time 15 -o /dev/null -w '%{http_code}' -d "$body" "$BR/open-diff")"
wait $HOST
