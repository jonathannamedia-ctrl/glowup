#!/bin/sh
# Run before every push: stamps a new build number so installed apps update themselves.
V=$(date +%s)
sed -i "s/window.BUILD=\"[0-9]*\"/window.BUILD=\"$V\"/; s/config.js?v=[0-9]*/config.js?v=$V/; s/app.js?v=[0-9]*/app.js?v=$V/" index.html
echo "$V" > version.txt
echo "build $V"
