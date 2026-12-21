# Glow Up app: notes for Claude

- Live at https://jonathannamedia-ctrl.github.io/glowup/ (GitHub Pages from `main`, root).
- v2 = multi-user app: `index.html` (markup + CSS), `app.js` (all logic), `config.js` (Supabase URL + publishable key, safe to be public).
- Backend: Supabase project `zwjfgzvulmthyqhzwsaq` ("glowup", owner jonathanna.media@gmail.com).
  - Tables (RLS, owner-only): profiles, days, weights, products, checkins, chat, ai_usage. Private storage bucket `photos` (folder per user id). Setup SQL: `supabase/schema.sql`.
  - Edge function `ai` (`supabase/functions/ai/index.ts`), JWT verify OFF (function checks the user itself). Deployed by pasting into the dashboard editor. Uses GEMINI_API_KEY (free tier) if set, else ANTHROPIC_API_KEY. Daily limits per user in LIMITS.
  - Auth: email + password, OPEN signups (anyone can create an account), email confirmation OFF so it works without custom SMTP. Site URL + redirect = the Pages URL. Invite people from Auth → Users → Invite. Default Supabase email only delivers to the org's own team emails and is rate limited: friends need custom SMTP (e.g. Resend) first.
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
