#!/bin/zsh -l
cd "$(dirname "$0")"
if [ -f data/server.pid ] && kill "$(cat data/server.pid)" 2>/dev/null; then
  echo "Booth Dashboard stopped."
else
  pkill -f "node .*Booth Dashboard/server.js" && echo "Booth Dashboard stopped." || echo "Booth Dashboard was not running."
fi
rm -f data/server.pid
sleep 1
