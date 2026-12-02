#!/bin/zsh -l
# Runs Booth Dashboard in this Terminal window so you can see its log. Close the window (or Ctrl+C) to stop it.
cd "$(dirname "$0")"
node server.js --open
