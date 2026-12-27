#!/usr/bin/env bash
# Desktop par MyAI shortcut banao — phir bas double-click, sab khud chalega.
set -eu
cd "$(dirname "$0")"
PROJECT="$PWD"
DESKTOP="$HOME/Desktop"
mkdir -p "$DESKTOP"
echo "$PROJECT" > "$HOME/.myai_home"
cp "MyAI.command" "$DESKTOP/MyAI.command"
cp "Stop MyAI.command" "$DESKTOP/Stop MyAI.command"
chmod +x "$DESKTOP/MyAI.command" "$DESKTOP/Stop MyAI.command" "MyAI.command" "Stop MyAI.command"
echo "✅ Desktop par shortcut ban gaya:"
echo "   ▶️  MyAI.command        — double-click = sab start + browser khulega"
echo "   🛑 Stop MyAI.command   — double-click = sab band"
echo "   (myai folder: $PROJECT)"
echo ""
echo "ℹ️  Pehli baar macOS rok sakta hai (Gatekeeper):"
echo "   MyAI.command par right-click (ya Control+click) → Open → Open dabao."
echo "   Ek baar ke baad seedha double-click chalega."
