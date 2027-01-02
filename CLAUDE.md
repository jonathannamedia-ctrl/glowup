# Wakora Lab app (formerly Glow Up): notes for Claude

- Renamed to Wakora, then Wakora Lab, on 2026-12-21. Repo/URL stay `glowup` so installed Home Screen copies keep working. Alarm Shortcut is now "Wakora Lab Alarm".
- Vision (2026-12-21): accountability app for people locking in together. Circles see each other's progress/journal with per-item privacy toggles. The desktop dashboard (Mac/PC, "dashboard OS" with calendar) is meant to be the main product, the phone app the companion. Brand: wakoralab.com, @wakoralab. Logo locked 2026-12-21: V4 "Lab badge" (sharp double-line W on a Lab Lime tile; member No. on member cards), see brand/README.md. Colors: graphite #121412/#0c0d0c, Lab Lime #c6f432, bone #f1f3ec; water stays blue. No blue/gold in the brand. Invites: unlimited for everyone. Monetization TBD.

- Live at https://jonathannamedia-ctrl.github.io/glowup/ (GitHub Pages from `main`, root).
- v2 = multi-user app: `index.html` (markup + CSS), `app.js` (all logic), `config.js` (Supabase URL + publishable key, safe to be public).
- Backend: Supabase project `zwjfgzvulmthyqhzwsaq` ("glowup", owner jonathanna.media@gmail.com).
  - Tables (RLS, owner-only): profiles, days, weights, products, checkins, chat, ai_usage. Private storage bucket `photos` (folder per user id). Setup SQL: `supabase/schema.sql`.
  - Edge function `ai` (`supabase/functions/ai/index.ts`), JWT verify OFF (function checks the user itself). Deployed by pasting into the dashboard editor. Uses GEMINI_API_KEY (free tier) if set, else ANTHROPIC_API_KEY. Daily limits per user in LIMITS.
  - Auth: email + password, INVITE-ONLY since 2026-12-21 (supabase/invites.sql): triggers on auth.users block signups without a valid code in user metadata `invite`; `members` table gives member_no + personal reusable invite_code + invited_by; RPCs check_invite(c) (anon) and my_membership(). Jonathan = No. 001. Join links: ?join=CODE (stored in localStorage gu_join). Founder codes table = one-time codes. Earlier note follows: email confirmation OFF so it works without custom SMTP. Site URL + redirect = the Pages URL. Invite people from Auth → Users → Invite. Default Supabase email only delivers to the org's own team emails and is rate limited: friends need custom SMTP (e.g. Resend) first.
- Never ask the user for API keys, the sb_secret key or the DB password. He pastes secrets into Supabase himself.
- EVERY push: run `./bump.sh` (sets window.BUILD, the ?v= on config.js/app.js, and version.txt to one new number). The app compares them on open and reloads itself; skip this and phones keep the old copy.
- Demo mode for testing without a backend: open with `?demo` (fake Supabase in localStorage, canned AI replies).
- The user is on iPhone, installed as a Home Screen web app. Test layout at 390x844 and check animations work in Safari (prefer CSS animations over the Web Animations API).
- Pre-app flow (v2.1): welScreen (intro carousel) → authScreen (sign in / create account, floating labels) → obScreen (one question per screen, single-choice steps auto-advance, `sec` = section label) → buildScreen (progress ring + checklist, then "Let's go") → appScreen. `show(id, how)` animates: 1 = push, -1 = back, "up" = rise.
- Haptics: `haptic(kind)` toggles a hidden `<input switch>` (iOS 17.4+ Safari tick) or uses navigator.vibrate on Android. A capture click listener adds a light tick to selection taps.
- Keyframe names must be unique in index.html (an old `pop` clashed once); new ones use popIn/stIn/inR/inL/outL/outR.
- Demo mode starts signed out; any email/password signs in.
- v2.2: animations ignore iOS Reduce Motion on purpose (RM = false; user wants them visible) and run slower. Hustle tab (ventures table, AI action "business" with mode ideas|plan). Alarm card uses an iOS Shortcut named "Glow Up Alarm" (Create Alarm with Shortcut Input) via shortcuts://run-shortcut. AI action "sleep" suggests wake/bed (onboarding "Suggest times for me" + Today "Ask AI"). Meals carry prep_min/how/buy (tap a meal for the recipe sheet). Workouts carry focus + per-exercise "how", from the user's train_style.
- CSS class names must be unique too: `.meter` is the food tracker; the password bar is `.pwm`.
- v2.3: Settings = the avatar button (sheet with profile, checklist editor, wake/bed times, haptics + animations toggles stored in localStorage gu_nohap / gu_calm, change password, erase data). Checklist starts EMPTY (habits() returns [] without a plan); setup/AI fills it, `starterHabits(answers)` builds a personal one if the AI is down. Face scan (`startFaceScan`): getUserMedia front camera, guided front/left/right with countdown ring, review + retake, mesh/laser scan animation, AI action "skin" (3 images) → results; stored in plan.skin_scans (photos in storage photos/<uid>/skin/), "Use this routine" writes plan.skincare + am/pm habits. Food: 6 per meal + 10 snacks, "More ideas" per category = AI action "meals". `keepOnRebuild` keeps skin_scans when the plan is rebuilt.
- v2.4: GRANTS — this Supabase project does NOT auto-grant table privileges; every new table needs explicit grants for authenticated and service_role (see supabase/grants.sql). Missing service_role grants made every AI call fail ("permission denied for table ai_usage"). Tabs: today, plan (segments: Routine / Food / Products), social, coach, hustle, progress. Food log per day in D[k].log (`flog` migrates old `meals` picks); snap a meal = AI action "food" (image → calories/macros); presets have ingredients (ING map + AI). Water tracker on Today (goal from plan.targets.water_cups). Tailored routine: `starterPlan(a)` (Mifflin targets, schedule from wake/bed, skin by type, workouts by style) is the base under the AI plan; minors get no calorie targets and can't post publicly. Social (supabase/social.sql): social_profiles, friendships (pending/accepted), posts (photo/video in private bucket `social`, friends/public), post_likes, post_comments, reports, are_friends(); streak leaderboard from social_profiles.streak (+streak_on). No DMs. AI function: Gemini model fallback list + retry on 429/5xx; `{"action":"diag","ai":true}` (no auth) checks secret/db/Gemini. Tab bar jump fix: #appScreen min-height 100lvh, overscroll none, tabbar translate3d.

## v2.6: Circles, pacts, journal, frictionless install
- supabase/circles.sql (RAN): tables circles, circle_members (share jsonb: streak, checklist, journal, gym, water, food, week), pacts, pact_signs. RLS via in_circle(). RPCs: create_circle(n) (max 10), join_circle(c) (max 20 members), start_pact(cid,t,r,days) (owner only, auto-signs), circle_board(cid,d), my_circles(d). day_done is internal (execute revoked).
- Social default tab is "circles". Pact create button id is #pactGo (#pGo belongs to the post composer).
- Pact sign = hold #pSign 1.2s -> insert pact_signs. Journal text lives in D[k].note (Today card #jrIn, autosaves).
- Install guide (#instOv): iOS Safari 3 steps; iOS in-app browsers get x-safari- link + copy; Android in-app gets intent:// to Chrome; Android Chrome uses beforeinstallprompt. ?install forces it. manifest has no start_url so ?join=/&circle= carry into the installed app.
- Invite links: joinUrl(code)+"&circle="+circleCode auto-joins the circle after signup (gu_circle).

## v2.7: Founder badge, app icon picker, layout pass
- supabase/founder.sql (RAN): social_profiles.founder set ONLY by trigger sp_founder (true when members.member_no = 1). FB(u) renders the badge; isFounder checks u.founder or u.no === 1. Founder member card = .mcard.fnd (graphite + lime, shine).
- App icon: icons/{lime,dark,light,mono}-{180,192,512}.png, manifest-{dark,light,mono}.json (manifest.json = lime). localStorage gu_icon (lime|dark|light|mono|auto); inline head script swaps #lnkTouch/#lnkFav/#lnkMan. iOS locks the icon at Add to Home Screen, so switching = re-add. Picker: Settings > App icon (#stIcon, APPICONS).
- Layout: html/body overflow-x clip (aura was making the page 20px too wide), Today chips are a 3-col grid (.chips.tchips), navy leftovers recolored graphite, water + button lime. Demo: ?demo&founder makes you member No. 1.

## v2.8: Push notifications
- supabase/push.sql (RAN): push_config (server VAPID keys, made by the function on first use; service only), push_subs (endpoint per device, tz), push_prefs (circle/posts/social/friends/nudge), push_log (dedupe keys). pg_cron job `wl-nudge` calls the function every 30 min.
- Edge function `push` (supabase/functions/push/index.ts, JWT verify OFF, deployed via dashboard editor as esbuild-minified code). Hand-written RFC 8291 aes128gcm + VAPID ES256 (verified against http_ece). Actions: vapid, test, notify {type: post|like|comment|friend_req|friend_ok|circle_join|pact_start|pact_sign|locked|joined}, cron. Every notify is verified in the DB before sending and sent once (push_log).
- App: sw.js (push + notificationclick only, no caching). pushNote() fires after each event; pushBoot() on enter refreshes the subscription. Settings > Notifications (#ntBox, toggles nt_*), Today card #pushCard (hidden in demo / iOS Safari not installed). iOS needs Home Screen install + iOS 16.4+. Tapping a notification opens #circle=ID or #social.
- v2.8.1: sheets close by swiping down (handle anywhere, or content when scrolled to top; .sheet.drag). Scrollbars hidden globally.
- v2.9: new splash (Lab boot): grid + scan line, lime tile springs in, W draws itself, ticks fill, WAKORA LAB decodes, glow ring, member No. from localStorage gu_mno (set in loadMembership). Once per session (gu_spl).
- v2.9.1: icon choice travels as ?icon=NAME (head script stores it), because the installed app and Safari have separate storage. Picker shows Open in Safari (x-safari-) + Copy link + re-add steps.
- v2.9.2: invite gate. Create account shows only the invite code ("Got an invite?") until check_invite passes (GATEOK), then email/password slide in. gate() sets title/button. DB trigger still enforces the code.

## v3.0: water amounts, friends strip, pact editor + signatures, places + map
- supabase/places.sql (RAN): pact_signs.sig (SVG path in a 300x110 box, only `[ML0-9 ]`), RPCs edit_pact (clears signatures), sign_pact (the only way to sign; direct insert revoked), circle_extra(cid) = signatures + place status. start_pact no longer auto-signs the owner. Tables places (own rows only; token = secret for the ping link), place_events (kept 7 days), loc_prefs.paused. is_minor() blocks places under 18. place_ping is service-role only.
- Location: web apps get NO background location on iPhone. In-app = watchPosition while open (geoWatch/geoCheck). App closed = iPhone Shortcuts automation (Arrive/Leave, Run Immediately, Get Contents of URL) that GETs functions/v1/push?place=TOKEN&e=arrive|leave. Live coordinates are never sent to our server. Others see the place NAME only, unless show_pin.
- Map: Leaflet in vendor/ (loaded on demand), OpenStreetMap tiles darkened with a CSS filter (keep the attribution), search = Nominatim on Enter only (their policy: no autocomplete, max 1/sec). Move to a paid tile host if usage grows. In app.js `L` may be shadowed: use window.L.
- Water: day.water_oz is the truth, day.water = rounded glasses (circle_board casts it to int, keep it an integer), day.water_log for undo. gu_wu (oz|ml), gu_wq (quick buttons). plan.targets.water_oz = custom goal.
- openProfile(id) = anyone's profile sheet ([data-prof]). Friends strip = #fStrip.
- v3.1: one-tap check in (#ckCard on Today, chips in the circle Places card; checkIn/ping) is the main way; Shortcuts is optional ("Make it automatic"). supabase/places_teens.sql (RAN): Places open to 16+ (is_under13() keeps its old name but checks under 16). Under 18, enforced by the server: pin never shown, only accepted friends in the circle see or get pinged. gu_geo=1 means location was allowed before, so the app checks on open.
- Minimum age is 16 for the whole app: the onboarding age step blocks under 16 (client side), Places is also blocked on the server.

## v3.2 (Dec 21 2026): personal food, food editor, journal tab, voice, coach history, moderation
- Tabs: today, plan, journal, social, coach, progress. Hustle is now the 4th segment inside Plan (#hustle still works).
- Food: `foodMath(a)` (BMR + daily life + lifting + cardio, then goal) feeds `tailorTargets`; `tailorMeals` picks and scales meals from BANK + FALLBACK, `avoidRe` filters allergies (also applied to AI meals via `safeMeals`). Under 18: no calorie numbers. BMI under 20: never a deficit.
- Food editor: `foodResult` edits items {name, amount, cal, protein, carbs, fat, k (0-2), on}. Saved in the log entry as `items`; tap a log row to reopen.
- Voice: `listen()` records the mic to 16 kHz WAV, `ai("voice")` types it, `typeInto(el, text)` animates it. Any button with `data-mic="<textarea id>"` gets it. Call it straight from a tap (iPhone rule).
- Journal: table journal_entries, private unless `shared`. AI on journal text asks for consent once (`jConsent`).
- Coach: chat_threads + chat.thread_id. The AI function returns {reply, thread}.
- Moderation: supabase/journal_mod.sql. A blocked insert is silently dropped, so inserts must use `.select().single()` and call `modErr(error)`. Word list lives ONLY in the database table mod_terms (private copy outside this repo). Never commit it. Founder panel: Settings > Moderation (member No. 1).
- Deploying the AI function: the dashboard copy is one line that imports supabase/functions/ai/index.ts from this repo at a fixed commit. To update it: push, then change the commit hash in the dashboard and deploy.

## v3.3 (Dec 21 2026): own routine, food estimates, sliding tabs
- New users answer only name + age. `P.plan = BLANK()` (plan.blank) and the setup hub (`hubHtml`, SECS) shows on Today and Plan until they build. STEPS carry `g` (section); `startSec(k)` runs one section, `finishSec` saves to `answers.done`. `mergeSec` updates an existing routine without touching edits. `limitPlan` drops areas they didn't set up.
- Routine items: {id, group, text, note}. Edited on Plan > Routine (`openHabit`), other plan parts via `openEd(kind)`. AI action `routine` (mode tip | ideas).
- Food: typed items go through `foodfix` with an empty list; each item in the editor has editable numbers (`openItem`).
- Tabs: `goTab(v)` slides, finger swipe uses the same `swPrep/swMove/swEnd`. The URL hash is replaced, never pushed. #appScreen must be position:relative while swiping or the page widens.

- v3.4: AI runs on Claude Haiku 5.5 (secret ANTHROPIC_API_KEY). Every call is logged with its cost in ai_costs (supabase/ai_costs.sql); Founder panel > AI cost reads ai_spend(). Whole-app cap of $1 a day (secret AI_DAY_CAP). App is 18+. Voice typing is hidden until Google is set up with billing: set secret USE_GOOGLE=yes and VOICE_ON=true in app.js; food photos then go to Google too.
- v3.5: onboarding is 2 screens (name+age, body). Everyone starts with an EMPTY routine; never show defaults (use knows("food") etc.). Each section adds its own items when answered; the coach can build it by asking questions: its reply ends with ROUTINE: [...] (Add buttons, kept in the saved message) and FACTS: {...} (saved to answers by learnFacts).
- v3.6: missed alert. push cron at 9 AM local tells circle mates "X missed a day" (yesterday under 80%, joined before yesterday, silent after 3 days of nothing). Off per circle for the sender: circle_members.share.missed (absent = on, "What I share"); off for the receiver: push_prefs.missed. The push function is now deployed as a one-line import of supabase/functions/push/index.ts at a fixed commit, like ai.

## v4.0 (Dec 23 2026): themes, plan hub, workouts, challenges, packs, stories, ranks, tour
- Themes: colors live only in CSS variables (`--acc --acc2 --g1 --g2 --ar --gr --tint --tl --line2`...). `html[data-skin]` picks one (gu_theme). Never hard-code lime or a dark hex again, and don't use `data-th` for anything new (chat threads own it). Paper is the light theme: text on `--ink` uses `--bg`.
- Streak: a day counts at 80%. Each day stores `_n` (items that day) and `_d` (done), so editing a routine never rewrites past days. Use `lockedOn(k)` / `pctOn(k)` / `streak()`, call `freezeDays()` before changing habits.
- Plan: `drawHub()` is the front page, `planSeg(name)` opens a tile (SUBS), `planSeg(null)` goes back. `plan.week` = {0..6: workout name}, `plan.chal` = challenges, packs are PACKS. Workout player = `startWo`, results in `day.wo`.
- Stories (supabase/stories.sql, RAN): 24 hours, 20 a day, `stories` + `story_views`. Overlay text goes in `body` so moderation sees it. Video stories = file + transparent PNG overlay. Music = original loops in /music (we made them, no licenses needed), stored as an id.
- Privacy is enforced in SQL: `people(ids)`, `find_people(q)`, `global_board(d)`. Private people come back with `locked: true`. Never read social_profiles directly for other people. The `social` bucket only opens files whose post or story you can see.
- Coach: CHAT = no hidden thinking, last 8 messages, short brief instead of the whole profile. `plain()` strips markdown on the server, `plainTxt()` in the app.
- Tour: TOUR array, offered once after signup, Settings > Take the tour.

## v5.0 (Dec 23 2026)
- Home = 4 segments (My day, Feed, Circles, Ranks). There is no Social tab anymore: `go("social")` opens Home on the right segment. Checklist shows one part of the day at a time plus Quests. Food, water and sleep cards live in `#vault` and move into a sheet when their tile is tapped (`vaultSheet`), `openSheet` moves them back.
- XP is always recounted from real days (`xpDay`, `xpAll`), never stored as truth. `social_profiles.xp` is only a copy for other people. Quests done are in the day's data as `q`, today's three as `qs`; `hy` likes/comments, `sh` posted, `hz` hustle move, `sp` spot.
- Top right avatar = the one profile (banner, bio, gender, goals, badges). Settings is the gear inside it.
- `supabase/v5.sql`: profile columns, stickers, messages, spots, att_guard, wider mod_text. Test: PGlite script pattern in earlier notes.
- `att` on comments and messages: `wk:name` built in, `gif:url` KLIPY only, `st:id` checked sticker. The database refuses anything else.
- Stickers: the `ai` function checks the picture (`pics.ts` makes a grid of the most different GIF frames), then the SERVER saves it to `stickers/` where members can't write. Unsure = refused.
- GIF search needs the `KLIPY_KEY` secret in Supabase. Without it the tabs say so.
- Messages: friends only, both 18+, enforced by `can_dm`. Polled every 4s in a thread, 45s otherwise. The founder only sees a message if the person who got it reports it.
- Face ID lock = a passkey on the device (`gu_lock`). It is a screen lock, not a second password.
- Journal check-ins are normal entries with kind `checkin` and lines "Best part:", "Got in the way:", "For tomorrow:".
- Hustle money log, outreach counts and price calculator live inside `ventures.data` (`log`, `out`, `calc`).
- iOS always writes "from Wakora Lab" under web notifications, so never title one "Wakora Lab".
- Videos over 48 MB are re-recorded smaller on the phone (`shrinkVideo`), because Supabase free stops at 50 MB a file.

## v5.1 (Dec 24 2026)
- Alerts: the push function writes a row in `notes` per person, then pushes. If `push_subs.open_until` says the app is open on that phone, it waits 6 seconds for `got_at` and only pushes if the app didn't show the banner. App side: `nbBoot` (realtime + 15s poll), `nbShow` banner, `openNotes` list. Never put anything in `notes` from the client.
- Mute one person: `push_prefs.prefs.mute = {uid: ["all"] | kinds}`, checked in `isOff` on the server. Every `sendTo` passes who it is from.
- Settings: `openSet(page)`, pages in SETPG. A sheet opened from settings gets a "‹ Settings" bar and `closeSheet()` returns there. Use `shut()` when leaving for good (tab change, overlay, saving a profile).
- Times per weekday: `answers.wakes` / `answers.beds` = {0..6, Sunday first}. Read with `wakeT(day)` / `bedT(day)`, never `answers.alarm` directly. `habT` shows the right time in the wake and bed habits.
- Scroll: use `topNow()` instead of window.scrollTo when a page opens. iPhone ignores scrollTo while it's still gliding.
- Hustle is called Projects now. Ids stay `hz*`, `sub === "hustle"`, table `ventures`. `data.kind` money|build|school, `data.st` on|pause|done, `tasks`, `leads`, `links`, `brief`, `by`, `learn`.
- Money: `money_tx` (amt negative = spent, cat "Transfer" never counts), `money_set` (budgets, bills, goals). Project sales show up by themselves from `ventures.data.log`, don't copy them. Bank CSV is read on the phone, `ext` stops doubles, long digit runs are stripped from names. No Plaid.
- Progress photos: `body_shots` + photos bucket `<uid>/body/`. Only the owner can read them. Never add AI scoring of bodies.
- Practice friend: fixed account b07b07b0-..., no password, banned from sign in, founder only, action `bot` in the push function.

## v5.2 (Dec 24 2026): short setup, 2-3 sets
- New users answer name + age, one main goal (`answers.main`) and wake time. Bed = wake minus 8 hours. That fills only the sleep habits. Everything else is one tap on Home (`ONE`, `data-one`, `applySec`) or 1 to 2 screens.
- STEPS flags: `x: 1` = extra question, only shown when editing a part that's already set up (`ob.full`). `need: 1` = only when we don't have it (height and weight, for calories). Keep the first pass to one screen per part.
- `answers.skin_flags` (allergy, prescription, pregnancy) is asked whenever they pick acne, marks or texture. With a flag, `tailorSkin` and the AI leave out acids, retinoids and benzoyl peroxide. Never remove this check.
- Sets: 2 to 3 per exercise by default. `cap3` runs once per old plan (`plan.s3`) and on AI plans. People change sets with the stepper on Plan > Training, never cap those.

## v5.3 (Dec 25 2026): linked accounts, money coach, four stops, lock-in timer
- Money = Month, Accounts, Coach, Plan. `BK` holds linked accounts (Plaid, read-only, `bank` edge function), typed ones live in `money_set.data.acc`. Login tokens are sealed in `bank_items`, which only the server can read. Needs PLAID_CLIENT_ID and PLAID_SECRET in Supabase secrets (he pastes them). BANK_CAP = 10 logins total.
- Coach = AI action `money`, gets `mcNums()` only. Never stock picks.
- Home "four stops" card (`drawStops`): day.one, day.mid, day.lk or gym, day.od. Use real hours (`dsNow`), not `nowDay()`, which is shifted 4 hours.
- Lock-in timer: table `locks`, `locks_now()` shows friends. Runs on the clock.
- Website source is `site/`, uploaded by hand to the Cloudflare Worker "wakora".

## v5.4 (room to breathe)
Spacing lives in one override block at the very end of the styles in index.html ("v5.4: room to breathe"). Keep it last. Side padding is 20px on `.screen` and `.view`; full-width rows use -20px margins. Home hero is unboxed with a centered ring. New screens: no borders on cards, 24px card padding, 44px between sections, 14px between tiles.

## v5.5
- Habits can carry `days` (0 = Sunday). Always count with `habitsOn(k)`, `N(k)`, `LOCK(k)`, never `habits().length`, unless you mean the whole routine. A weekday with nothing planned is a rest day and the streak skips it. Server side: `hab_on`, `day_total`, `day_done`, `day_ok` in `supabase/v55.sql`.
- Reset: `openReset()` asks 9 questions, `rzBuild()` calls ai `routine` mode `build` (falls back to `rzLocal`), `rzPatch()`/`rzApply()` save it. `plan.next` starts it tomorrow, `plan.prev` is the undo.
- Ranks: streak, then best streak. Same order in `global_board`. View choice in localStorage `gu_lbv`.
- Pull to refresh: `ptrOn(host, scrollTop, movingEl)` and `refreshAll()`. It also picks up a new app version.
- Videos: never add `muted` to a post video. Shrinking must be started with `primeVideo()` inside the tap, or iPhone drops the sound.
- New SQL functions need their grant checked on the live database. The v5 DM grants never applied and messages were dead until v5.5.

## v5.6 messages
- Chat and inbox rows are drawn with `keyed(host, [[key, html]], animate)`. Never set `innerHTML` on `#dmL` or `#dmBox` after they open: that replays animations and jumps the scroll. `dmPin` pins the page behind so the iPhone keyboard can't move it.

## v5.7 (Dec 27 2026)
- Hashtags: `tags text[]` on posts and stories, filled by trigger `set_tags` (from caption / story body, so the slur filter covers them). `tag_find(q, n)` counts with the caller's own access. Story hashtag = sticker `h:tag`, joined into `body` on share.
- Posting: `SHLOCK` keeps the sheet open, `pjLock` freezes `#pForm`, `PJ` is the running job, Cancel sets `PJ.dead`. Stories use `seLock`.
- Edit post: `openPostEdit`, column grants only allow `caption, visibility`. `edited_at` is set by the trigger.
- Food: `#fcOv` camera (`FC`, modes food/code/label/saved). Barcodes: BarcodeDetector or `vendor/zxing.min.js`, check digit verified, numbers from Open Food Facts. `ai food` takes mode + who and returns `ask` (tap answers that add an item) and `score`. Recipes table `recipes` (`RCP`, `openRecipe`), items are for the whole pot, `rcPer` divides by servings. Food photo thumbnails stay on the phone (`gu_fth_`).
- Calendar: `cal_events` (own), `cal_ext` (brought in from links), `cal_feeds` (link never sent back to the phone), `cal_share` (token for the .ics link). `calOn` in app.js and `occurs` in functions/push/cal.ts must stay the same. Cron `wl-cal` every 5 min sends reminders. No Google sign-in: that needs his own Google Cloud project and Google's review.
- New profiles: trigger `founder_friend_t` makes them friends with member No. 1. Under 18 it is a pending request. Removing him sticks.
- Food's add-an-item is `frAddItem`; `addItem` belongs to the story editor. Calendar month arrows use `data-calm` (`data-cm` is comments).

## v5.8 (Dec 28 2026)
- Food units: AI items carry `grams, liquid, unit, units [[name, grams each]]` (prompt `UNITS`). In the app `mkUnits` turns that (or a plain "2 slices") into `w, us, u, liq`; `x.k` stays the source of truth and quantity = w * k / grams per unit. g/oz/lb or cup/fl oz/ml are added by the app. Use `uKeep` whenever items are copied.
- Food numbers from the AI go through `foodJSON` / `saneItem` in functions/ai: calories must match protein x4 + carbs x4 + fat x9, weight must be possible, a solid food can't be 0. Fixable = fixed, not fixable = one retry, then an error that refunds the try. Labels skip it (copied as printed).

## v5.9 (Dec 28 2026)
- Routine order is the order of `plan.habits`, grouped Morning, Day, Night. `rtRows()` draws rows, the `[data-grip]` handle drags (pointer events, `RD`), `rtKeep()` saves what's on screen. Don't put touch listeners on the handle, a window capture listener blocks them on purpose.
- Routine item time: `h.at` = minutes after midnight, `h.rem` = minutes before to remind (missing = no reminder). Before 4 AM counts as the night before (`dayMin`, `habDue`). Sent by `routineDue` in functions/push/cal.ts, called by the same 5 minute `cal_due` job. Pref kind `routine`. Keep `at` and `rem` when copying a habit.
- Sleep: `D[wake date].sl = {b,w,bt,wt,q}`, `D[day].sb` = went down and not up yet. Home card `drawSl`, sheet `openSleep`, editor `openSl`, `slPut` is the only writer. `answers.sleep_ask` false = no Home card. The guess uses set times plus when the app was open (`gu_act_`). No Apple Health: web apps can't read it.

## v6.0 (Dec 29 2026, App Store must-haves)
- Blocks: table `blocks`, `blk(a, b)` is true either way. Restrictive `*_blk` policies plus the same check inside every security definer function that shows people (`people`, `global_board`, `dm_*`, `circle_board`, `circle_extra`, `locks_now`, `spot_to`, `are_friends`). Any NEW function or table that shows one person to another needs `not blk(auth.uid(), other)`. `sendTo(..., from)` in push skips blocked pairs. Blocking also files a report for the founder.
- Delete account: Settings > Account, push action `close_account` (`sure: "DELETE"`). Order: bank unlink, files, `leave_all` (circles go to the longest member), `auth.admin.deleteUser`. New storage buckets must be added to `closeAccount`. New tables need `on delete cascade` to auth.users. Member No. 1 can't be deleted.
- AI: every call goes through `ai()`, which asks once with `aiAsk()` and saves `answers.ai_ok`. Never call an AI function around it. `ask({t, b, y, n, bad})` is the small yes/no box over everything.
- Bank linking is hidden by `BANKLINK`/`linkOn()` for version 1. People who already linked keep it.
- Invites: `invite_preview(code, circle)` works signed out. `members.invite_circle` = the circle new people land in, picked in the invite sheet. The circle code rides along in the signup metadata, `pendingCircle` lands them there after setup, even with no profile yet.
- Steps: `step(name)` adds one to a daily count (table `steps`), no names. Founder panel > New reads `step_list`.
- `/tmp`-style top-level name clashes: two `function` lines with the same name do NOT fail `node --check`. Look for duplicates before pushing.

- Website motion (Dec 29 2026): full animations for everybody, even when the computer asks for reduced motion. His call. Windows PCs with "Animation effects" off were getting a dead page.

## v6.1 (Dec 29 2026)
- A day counts at 60% of the list (was 80%). The number lives in 3 places that must match: `PASS` in app.js, `day_ok` (supabase/v61.sql), `pass()` in functions/push. The website says 60% too.
- Days changed offline: `gu_dq_<user>` lists days the server doesn't have. `loadAll` keeps the phone's copy of those and `flushDays` sends them. Never overwrite `D` without that merge.
- Connection bar: `netCheck` pings version.txt before saying anything, `netDown/netTry/netUp`. All fetches go through the wrapper above `const sb`.
- `sw.js` now keeps a copy of the app shell, network first, used only when the network fails. `version.txt` and data are never cached.
- `openPost(id)` = one post from a profile with likes and comments. Use `postOf(id)` to find a post, not `FEED.find`.
- Class names that already mean something: `.sr` (screen reader only, hides things), `.one`, `.new`. The story ring was `.sr` and hid people's pictures; it's `.ringd` now.

## v6.2 (Dec 30 2026)
- Checks itself off: `guessAuto(name)` turns a habit or to-do name into rules `{k, n}` (water, protein, cal, meals, gym, lock, sleep, bed, up, journal, weigh, photo, money, project). `h.auto` = picked by hand, `{k:"off"}` = turned off, missing = from the name. Keep `auto` when copying a habit. `autoRun(k)` runs inside `saveDay`, `autoDay()` covers things that don't live in the day (journal, weight, photos) through `xpTick`. Only after `loadAll` (`autoOn`), or an old phone copy could overwrite newer days. `_a` = the app ticked it, `_x` = the person unticked it, leave it alone. New kinds of logging need a case in `autoVal`, `AUTO` and `autoSay`.
- Lock-ins: finished ones are in `D[day].lkl = [{w, m}]`, matched to items by name (`sameLk`). The timer counts by itself when it runs out (`lkAsked`), "I didn't really do it" takes it back (`lkUncredit`). "I already did it" = `lkDid`, saved as a quiet, finished lock.
- To-dos: table `todos` (supabase/v62.sql), `TD`, `tdPut` works offline (`_q` = not sent yet). They never count for the streak. `base` = a day the app doesn't touch it.
- Food score 0 to 100 is worked out in the app (`fPts`, `fScore`), not by the AI. Each item carries `fiber, sugar (added), sat, sodium, plants, level`. `uKeep`/`nKeep` carry them along, always copy items with those. Older food gets them from ai `foodfix` mode `score`. Hidden for under 18.
- Product score: ai `scan` takes a photo, a typed `name`, or an `id` to score again. `overall` = most people, `you` = null without a skin type or concern (hair type for hair). The server decides that, not the model. `stop` (allergy, prescription, pregnancy) caps it at 15 and says Skip.
- Words for scores: `SCW` (75 Great, 55 Good, 35 Okay, under that Bad). Same bands in the scan prompt.

## v6.3 (Dec 30 2026): the look
- All of it is the `/* v6.3` block at the end of the main styles in index.html. Keep it last. The accent means "the day counts" plus the one main button on a screen. Work in progress is `--ink`. No gradients, no glow, no moving background: `--g1` and `--g2` are the same color in every theme on purpose.
- Fonts are ours, in /fonts (Space Grotesk as `Grot`, Inter). No Google Fonts. sw.js saves them for offline.
- Ring: `drawSegs`, one piece per habit in routine order (`segHabits`), class `dcnt` on #ringwrap once the day counts, `won` plays the moment once. `miniRing()` is the copy inside the XP popup. Use `dayCt(k)` for "done of total" of any day, a past day keeps its own numbers after the routine changes.
- Tiles: `drawTiles` keeps each square in the page (`data-tk`) and only changes what's new, so water and the food ring can move. Don't go back to one innerHTML.
- `AV()` gives everyone their own color from their username, yours is the accent.
- `xpTick` redraws the ring and tiles, so anything logged in the background shows right away.
- `.cnt` is the red count badge. Don't reuse it.

## v7.0 (Dec 30 2026): new layout
- Bar: Today, People, the big button, Track, You. `VIEWS` = today, people, plan, progress, then journal and coach, which are pages: not in the bar, opened from Track, the big button or the header, back with `[data-navb]` (`BACKV`, `tabOf`). Ids stay `plan` and `progress`.
- There is no "My day" tab anymore. `hmTab` = circles | feed | board, lives on People. `hmTab("day")` just goes to Today. `go("social")` opens People.
- `planSeg(x); goTab("plan")` is used all over, so goTab must never reset the open Track page. Only a tap on the bar does.
- Today order: week (`drawWeek`), day card (turns the accent when the day counts, class `hc`), four that fill (`drawTiles`, water food gym sleep), list, prompts, to-dos, calendar. `#dsCard` hides itself when there's nothing to answer.
- Big button = `openQA()`. While a lock-in runs it shows the time (body class `lk-live`).
- Track rows are `hubTiles()`: tap = open, round button = do it (`data-qa`, `data-stepr`, `data-sec`).
- Styles: the `/* v7` block, last. The look before this is git tag `look-v63`.

## v7.1 Eating out
- `eat` action in `supabase/functions/ai`: finds a restaurant's menu with web search, saved in table `eats` for 45 days for everyone (service_role only). Modes: place (default), `menu` (photo, not saved), `ask`. About $0.02 and 15 s for a new place, free after that. Self-check: diag with `"eat": true` or `"eat": "local"`.
- App: `drawEat` (card on the Food page), `eatGo`, `eatPhoto`, `eatNear` (OpenStreetMap, location rounded to 3 decimals), `eatShow`, `eatDraw`. Ranking is math in the app: `eatBudget` (what's left today) and `eatFit` (protein, calories, food score, minus heavy salt and saturated fat). Never let the AI rank. The AI answers in one `DISH|…` line per dish (`eatLines`), with thinking off, or it runs out of room.
- Dish `src` is "pub" (published by the restaurant) or "est". Always show which. Logged meals have `src: "out"`.

## v7.2 (Dec 30 2026)
- `flm(n)` = the streak fire plus the number, use it everywhere a streak shows. No red dots. On a profile the fire sits right of the name, hidden at 0 or when locked.
- Tour: `tourFirst()` starts it by itself after the first setup questions (waits for any open sheet). Settings > Help still has it.
- Messages: `#dmBtn` pill in People, `[data-dms]` in the Today header, badges are `[data-dmn]`. Inbox has search (`#dmQ`) and `dmNew()`.
- Shopping: `shpSet` marks the list as theirs (`shopOwn`), deletes go in `shopGone`, `keepOnRebuild` and `shopAdd` respect both. Never put a deleted item back.
- Acne: retinoid (`RET`) and acne washes only when `retOk(a)`: safety question answered with None. Never auto-change an existing routine, `skOffer()` asks.
- Banners: jpg, gif, or a muted clip up to `BMAX` seconds (`bnTrim`, `bnCut`). `bnVid(path)` decides by file ending.
- Post sound: `posts.music` (our track) or `posts.sound_path` (own file) plays over the post through `AUD`. `posts.song` is an Apple Music card, tap to preview through `SNG`. Apple and Spotify don't allow their songs over videos or synced to them: keep `SNG` separate, keep the badge and "courtesy of iTunes", stream only, never save previews.
- Profile `invited` comes from the `people` function: members they invited who finished signing up and have a profile row.
- Post songs (v7.2.1): `songs` with an empty q returns the US most played chart, `ex` marks explicit, clean only for under 18 or no age. Our 8 tracks are no longer offered on posts (he finds them goofy), old posts with `music` still play.

## v7.3 group chats
- Tables `chat_groups`, `chat_members`, `chat_msgs` (v73.sql). People only reach the first two through the `gc_*` functions. Up to 20, you add your own friends, 18 and up, you see messages from when you joined, blocked people don't see each other's.
- In the app a group's id is `"g:" + uuid` and goes through the same screens as a person (`openDm`, `dmLoad`, `sendDm`). `isG(id)` tells them apart, `GCI` holds name, ids, boss, muted.
- Notifications: `gc` (message) and `gc_add` in the push function, opened by `#gc=<id>`. A report copies the message into the reason, because the founder can't open the chat.

## v7.4 live map, SOS, updates, pinned badges
- Live location (v74.sql, `live_*` functions, app code from "live location: a map of your people"): one row per person in `live_loc`, no history. `live_sees(viewer, person)` is the only rule for who sees whom and runs on every read. 18 and up both ways. The older line "live coordinates are never sent to our server" is only true while sharing is off.
- `lvPut` sends from `geoWatch` while sharing or an SOS is on and the app is open. No background location in a web app: needs the App Store version. A saved place's Shortcuts automation moves the live spot too (trigger `live_place`).
- SOS: friends picked ahead (`live_loc.sos`), 5 second cancel, alert goes out BEFORE waiting for GPS, 2 hours at most, ignores mutes. Never claim it calls 911.
- `[data-lvpill]` is the Map bar in People. `#map=<user id>` opens someone, `#map=me` opens the share sheet.
- Update screen: `updLook` checks every 20 s, `updBusy` waits until nobody's typing, in a sheet, a story, a workout or a lock-in, `updShow` covers the screen and only reloads once the new files answer.
- `social_profiles.pins`: up to 3 badge names. Others only see names that match a real badge.
- Music plays by itself when a post or story is opened (`setMute`, `gu_mute` is remembered). Real songs stay tap to play (his pick, licensing).
- Stickers: only the maker can pick or send theirs. Whoever got one can still see it (policy `stk_read`).

## v7.5 (Dec 31 2026) restaurants that were missing
- Eating out has a City field (`eatCity`, remembered on the phone; fills itself only when location is already allowed). The lookup sends it, can open pages it finds (`web_fetch`), and accepts short or misspelled names.
- `eatNew`: add a place by menu photos (up to 3) or a link. Saved in `eats` for everybody by `eatSave`, under the real name and the typed name, as `name|city`. Never replaces a chain. `mode: "near"` lists places already saved in a city.
- Self-check: diag with `"eat": "cafe"` (needs the publishable key in both apikey and Authorization headers).

## v7.6 (Jan 1 2027) journal pages, real to-dos, check-ins, pacts that track themselves
- SQL is `supabase/v76.sql` (RAN). Anything private goes through its functions: `todo_sends`, `pact_days` and `circle_checks` have no direct access.
- Day percent: each finished to-do adds 2% (`TDB`), 5 a day at most (`TDMAX`), and 5 XP. Ids live in `D[day].td` (`tdCredit`). It counts toward the 60%. The rule is in `passOf(n, tdN(k))` and `pctW` in the app and `day_need` in the database. The push function asks `day_need`, never do the math there. 100% still needs the whole list. This replaces the old "to-dos never count" notes.
- To-dos: `day` is when it's planned, `first` is the day it was first meant for ("Day 4"), past days show on today until done, `tdStale` asks after 5. `tdFinish`/`tdUndo` are the only ways to check off: they handle credit, the next round of a repeating one (`nx`) and telling the friend who sent it. Order is `pos`, null = not moved by hand. The `[data-grip]` drag works for `.tdr` rows too. Due times are sent by `todoDue` in push/cal.ts.
- Pact rules are `{id, t, k, n, w}`, `k` from `PKD`. Ids are the place in the list. Old pacts are plain text, `pRules` matches them with `pGuess`. `pMet` decides done on the person's own phone, `pactRun` sends done or not done only. `pStat` works out weeks (from the pact's first day), misses and breaks, `pStreak` the group streak. `misses`: -1 just track, 0 none, 1 to 3 a week. Signing calls `pJoin`, habits tied to a rule carry `pr`: keep it when copying a habit.
- Check-ins: `check_why` in the database decides (behind, not asleep, 3 in 16 hours, 4 hours between the same two people, 90 minutes between any). Never move those limits to the app.
- Circle names only change through `rename_circle` (owner, every 14 days). Nobody has update on `circles`.
- Journal: `jSel` = the day being looked at, new entries and check-ins go there. Paper pages: `openPg`, ai `journal` mode `page` (`readPage`), always shown for checking before saving, fills empty check-in lines and never replaces. Extra photos are in `journal_entries.photos`. Self-check: diag with `"page": true`.
- `drawCircle` loads for a while: check `here()` before touching the page.
- Double tap zoom is off through `*{touch-action:manipulation}` near the end of the styles. Anything that handles its own drag needs its own rule.

## v7.7 (Jan 1 2027) who sticks around, ambassadors
- SQL is `supabase/v77.sql`. `member_days`: one row per person per day, `did` = logged something, stamped by the server through the trigger `days_did` (only the current day counts, so old dates can't be faked). `seen()` is called once a day by `seenDay`. The trigger must never stop a day from saving.
- `stuck(u)`: logged on 3 different days and one was 7+ days after joining. 5 of those invited by one person = `ambassadors` row, badge (`social_profiles.amb`, set only by trigger `sp_amb`) and a note. Kept for good. The founder can't earn it.
- No premium or money is promised anywhere in the app. Don't add that without Jonathan's yes.
- Founder panel > Stay reads `stay_list`. Day 7 = opened it on day 6, 7 or 8, only people whose day 8 is over, without him and the practice friend.

## Founder only (v7.8)
- Anything for running the app (Founder tools, moderation, costs, funnel, Stay, practice friend) is only for member No. 1. Every database function for it starts with `is_founder(auth.uid())` and raises, its tables have no grants, and the app only draws it when `MEM.no === 1`. Any new admin thing needs all three.
- The AI self-check (`diag`) needs `"k"`: `select k from diag_key` in the SQL editor. Never print it or put it in the app or repo.

## "Contract", not "pact" (v7.9, Jan 1 2027)
- People see the word "contract" everywhere (app, alerts, website). Code, tables, functions and CSS keep `pact`. Never show "pact" to anyone. First mention on a screen for new people: "a contract with your friends". Don't use the word near money or signup.
- His one line for the app: "Wakora is where you and your friends lock in together."

## Recap (v8.0, Jan 1 2027)
- Monthly and yearly recap, code under "v8.0 recap" in app.js, all names start with `wr`. People see the word "recap", never "Wrapped" (that's Spotify's name). All worked out on the phone, nothing sent anywhere.
- `wrDue()` decides when it's open: month = its last day through the 7th, year = Dec 31 through Jan 14. Needs 3 days with something logged, the year needs 2 different months. Outside that there's no trace of it in the app, on purpose.
- One tile per day. `wrStats` counts, `wrSlides` picks screens (a screen without enough data is left out), each screen's `art` gives tile spots, `wrTick` moves them. New screen = one `add(...)`. Don't praise a low number and don't show mood, money or weight here. The picture people share (`wrCard`) only has days, streak, workouts, timer, XP.
- Founder tools > Recap preview plays any of them on any day, also with made up numbers (`wrSample`, marked "Sample").
- No alert goes out when it opens. Ask Jonathan first.
- Recap sharing: first button opens the phone's share menu with the picture (`navigator.share`). A web app can't open Instagram or TikTok's story screen directly. The App Store version can: Instagram needs a Facebook App ID, TikTok needs Share Kit and a client key.

## Waitlist (v8.2, Jan 2 2027)
- Lives in Jonathan's Google Sheet, NOT in the app (his call). `supabase/sheet.gs` is the script inside the sheet (the SETUP code is left out here on purpose, never commit it). It pulls every 5 minutes, and ticking "Let in" sends the invite.
- Server: push function, action `sheet` in `supabase/functions/push/mail.ts` (pair, list, invite, remove). The sheet makes its own key at setup, the database keeps only a hash (`sheet_keys`). A new setup code: insert its sha256 with kind 'setup' and an `until`. SQL is `supabase/v81.sql`.
- Signups give name, email, phone and a separate yes to texts (`sms_ok_at`). Never text anyone without it, and never outside +1. Sends are marked before they go out so nothing goes twice.
- Secrets he adds himself in Supabase: RESEND_API_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM. Until then the sheet gives him links to send by hand.

## Signup, ages, members list, security (v8.3, Jan 2 2027)
- 13 and up. Name and age are on the signup form and travel in the signup metadata. `require_invite` refuses under 13, `on_member_join` stores `members.adult_on` (the day they count as 18) and calls `make_profile`, so everybody has a `social_profiles` row from the first second. Old app copies get it through the trigger `profile_first`.
- `is_minor(u)` is the one rule for under 18 and uses `adult_on`, so changing the age in the app unlocks nothing. Under 18: private profile, no DMs, live location, SOS, public posts, progress photos, face scan, photo check-in or calorie numbers, and only an exact username finds them. Places stay 16+ (`is_under13` checks under 16). Any NEW feature with strangers, location, bodies, money or messages needs this check on the server. In the app use `isMinor` / `adultOnly`.
- The AI gets a line "THIS PERSON IS UNDER 18" from the server. Anthropic asks apps with minors for age checks, moderation, telling people it's AI and following COPPA: don't remove those.
- App Store version in California: has to ask iOS for the age range (Digital Age Assurance Act) and trust it over what the person typed.
- AI limits: `ai_take` hands out a ticket per call under one lock, `ai_holds` counts as spent until the real cost is in, `ai_back` refunds. Never go back to read-then-write.
- `sp_honest` caps streak and XP by days the server really saw. `photos` bucket: pictures only, 10 MB.
- Everybody who signed up: the Members tab in the Google Sheet (`mb_rows`, sheet action `members`, `members_` in sheet.gs). Never add age, journal, weight, food or money there. New account = alert to the founder (`newmem` in push, called by the database).

## Admin powers from the sheet (v8.4, Jan 2 2027)
- Members tab, Action column: suspend (preset or typed time), lift, delete. Delete needs "delete @name" typed. `acted_` in sheet.gs > push sheet action `act` > `admin_act` (service role only, number and email must match, not Member 1, 20 deletes a day, logged in `admin_log` without names) > `closeAccount`.
- Suspended = `mod_status` 'banned' with an optional `until`. `api_gate` is the PostgREST pre-request check (`pgrst.db_pre_request` on role authenticator): it runs before EVERY table and function call, so keep it tiny and never let it error for normal people. To switch it off in an emergency: `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`
- `mod_me` stays open for the lock screen. Files: policy `files_out`. ai and push functions check `mod_out` themselves, any NEW function has to do it too. Suspended people get no alerts.
- Reason column = what they see. Suspended: `mod_status.reason`, editing the cell updates it (`rewhy_`, act `why`). Deleted: `gone` keeps id, a one-way code and the reason for 90 days; the phone knows the code (`gu_me`, `goneKey`) and asks `why_gone`. `api_gate` answers MOD:banned or MOD:gone, the fetch hook in app.js turns that into `lockScreen` or `goneScreen`.

## Usernames (v8.5)
- Picked at signup (`liUser`, metadata `username`), filled in from the first name. Live check `userWatch` > `user_free`. Rules live in `name_state` (free, taken, bad, kept). `require_invite` refuses a taken one, `name_guard` blocks company names and slurs, the table's unique rule is the last word.

## Founder tools live in the sheet, never in the app (v8.5, Jan 2 2027)
- Jonathan's rule: no admin or founder tool in the app, not even hidden behind his login. Don't add one back. Every old 'Founder only' function is revoked from app logins. The sheet calls `adm_list`, `adm_do`, `adm_nums` and `admin_act` (service role only).
- Sheet tabs: Waitlist, Members (Tags, Action, Reason, Notes), Reports (`reports_`, `handled_`), Numbers (`nums_`). `sync` only rewrites a tab when its data changed or the hour did (`fresh_`), Google gives triggers 90 minutes a day.
- Tags: `member_tags` is the truth, trigger `sp_tags` copies it onto `social_profiles.tags`, `FB(u)` shows the first badge, `FB(u, 1)` all of them.
- A new report alerts the founder's phone (`newrep`). Blocks file a quiet one.
- Practice friend (Lab Bot) and the recap preview were removed with the panel.
