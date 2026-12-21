#!/bin/sh
# Rebuild assets/cv.pdf from cv/cv.html with headless Chrome.
set -e
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$PWD/assets/cv.pdf" "file://$PWD/cv/cv.html" 2>/dev/null
echo "wrote assets/cv.pdf"
