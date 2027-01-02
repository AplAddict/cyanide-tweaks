# Home Bar Status (0.5.0)

Colors the iPhone Home Bar (the pill at the bottom of the screen) with a SpringBoard overlay. Setup guide: https://isaaczipperstein.com/jinsb/home-bar-status.html

## Sources (`Source` setting)

- **Manual**: a solid color, or a moving Gradient flow, Rainbow flow, Color cycle or Pulse, from the color presets or a custom `#RRGGBB`. Speed and Opacity apply to every source.
- **State (live feed)**: the bar shows `idle`, `working`, `waiting` or `error` from a JSON feed you host.
- **Value (live feed)**: a 20-segment bar filled to a 0-100 value from the same feed. One feed can carry several values; **Value id** picks one, blank picks the lowest.

The feed can describe anything that maps to one of those four states or one 0-100 number: a job, a download, a battery. It is not tied to any AI provider, and there is no built-in account linking. You supply the HTTPS URL; a small stdlib-only Python bridge that turns a command or a file into the feed is on the setup guide page.

**Colors.** Eight text settings take a color name (Teal, Blue, Indigo, Purple, Pink, Red, Orange, Yellow, Green, Mint, Cyan, White, Black, case-insensitive) or `#RRGGBB`: State idle, working, working second color (the moving gradient runs between the two), waiting (pulse) and error (fast pulse), and Value high (50 and up), middle (20-49) and low (below 20). Blank means the default. A half-typed or unknown entry keeps the last valid color for that setting, or the default if there was none. Thresholds are fixed.

## Unknown data is never invented

An unset or unreachable Feed URL, stale data, invalid JSON, an unknown state, or a missing Value id shows a dim-white bar (State) or a striped bar (Value), never a made-up state or a zero. An unknown Source setting draws nothing.

## Live feed details

- Feed URL must be `https://`. Every refresh interval (30-600 s, default 60) the tweak sends one GET through the system URL cache and reads the cached response back on its own 2-second tick. It never blocks SpringBoard, and there is no synchronous load anywhere in the source.
- The response is limited to 4096 bytes and must be valid, fresh JSON with `v: 1`, integer Unix-second `observed_at` and `expires_at`, and optional top-level `state` and `values`. Format and examples are on the setup guide page.
- The feed host sees your phone's IP address when polled.
- The log (jinsb's Log tab) records only lines starting with `HBS`: a start line with the version, hook lines, one `walk ... result ...` line, and bounded `feed host=... via=cache valid ...` lines (host only, never the path). Repeated lines are not logged twice in a row.

## Safety

- The tweak reads no files, defaults, keychain or credentials, and sends nothing but that one GET to the URL you typed.
- It finds the Home Bar by class name (`Pill`, `Grabber`, `HomeAffordance`, `HomeBar`) and only draws over a pill-sized, visible view. If nothing matches, it draws nothing and logs why.
- It is off until you switch it on. Switching off removes the overlay.
- Three link switches open the setup guide, isaaczipperstein.com and @AplAddict on X, then switch themselves back off.

## Verification

- 84 tests run against a strict fake SpringBoard: any selector or argument the tweak should not use makes the fake throw. This proves the script's logic, not real iOS behavior.
- The author has used it on one phone (iPhone18,2, iOS 27.0.1) with a live feed. It has not been tested on other devices or versions, and the strict-fake tests are not device verification.
