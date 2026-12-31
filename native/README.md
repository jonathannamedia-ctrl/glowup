# Wakora Lab for iPhone

The web app inside a real iPhone app, plus what a web page can't do. `app.js` checks `NAT` (`window.WK`, made by `native.js`); on the web it's null and nothing changes.

- `native.js` bridge, `build-www.mjs` copies the web app into `www/`, `ios/App/App/Wakora.swift` is the phone side (background location, place circles, Face ID, icon switching).
- Server: `supabase/v80.sql` (phone keys, `live_ping`, `phone_push`) and the Apple part of `functions/push`. **Not applied or deployed yet.**
- `.github/workflows/ios-check.yml` builds on a cloud Mac on every push to the `ios` branch and saves simulator pictures to the `ios-shots` branch.

## When Apple approves the account
1. Apply `v80.sql`, deploy `push`, merge `ios` into `main`.
2. Jonathan makes two keys and pastes them himself: a notifications key into Supabase function secrets (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`), an App Store Connect key into GitHub secrets. Never in chat or in this public repo.
3. Add the TestFlight upload to the workflow, then test on real phones.
4. Ask Apple for Family Controls (app blocking). Then widgets and Apple Health.

Not tested yet, needs a real iPhone: notifications, tracking with the app closed, battery use, Face ID, camera.
