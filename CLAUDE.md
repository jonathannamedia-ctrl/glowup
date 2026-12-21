# Glow Up app: notes for Claude

- Live at https://jonathannamedia-ctrl.github.io/glowup/ (GitHub Pages from `main`, root).
- Single-file app: `index.html`. Products shown in the Products tab come from `products.json` (array of {id, name, brand, category, verdict, score, why, howTo, watch, price, status, added}).
- EVERY push that changes `index.html`: set the same new number (e.g. current unix time) in `version.txt` AND in `const BUILD="..."` near the top of the first script in `index.html`. The app compares them on open and reloads itself; skip this and the phone keeps the old copy.
- Products-only changes: edit `products.json` and still bump `version.txt` + BUILD so the app refreshes.
- User data (checks, meals, weigh-ins, product status overrides) lives in the phone's localStorage. Keep key names: gu_days, gu_meals_<date>, gu_weights, gu_pstatus.
- The user is on iPhone, installed as a Home Screen web app. Test layout at 390x844 and check animations work in Safari (prefer CSS animations over the Web Animations API for anything critical).
