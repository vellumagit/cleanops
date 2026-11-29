#!/usr/bin/env bash
# Frames + soundtrack -> MP4 (H.264 high, yuv420p, faststart; AAC 192k), plus a poster JPG.
#   mux.sh <name> <music> <out-dir> <poster-frame>
set -euo pipefail
cd "$(dirname "$0")"
name=$1; music=$2; out=$3; poster=$4
for suf in "" "-v"; do
  frames="frames-${name}${suf}"
  file="bench-${name}$([ "$suf" = "-v" ] && echo "-vertical" || true)"
  ffmpeg -v error -y -framerate 30 -i "$frames/f-%05d.png" -i "$music" \
    -c:v libx264 -profile:v high -preset slow -crf 18 -pix_fmt yuv420p -movflags +faststart \
    -c:a aac -b:a 192k -ar 48000 -shortest "$out/$file.mp4"
  ffmpeg -v error -y -i "$frames/f-$(printf %05d "$poster").png" -q:v 3 "$out/$file.jpg"
  echo "$out/$file.mp4"
done
