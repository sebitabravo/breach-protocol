# Review

Beat sheet was specified. No alternate storyline was built.

## Calls

- Hard cuts on the locked grid, including the proof sub-cut at 9.10. The "at most a third hard cuts" default does not apply; the brief required hard cuts.
- Combat is a left-biased cover crop (`object-position: 38%`) so the rifle is fully outside the frame. It plays at 0.85 from 1.15 s so frame 0 is the enemy, without running past the 3.40 s source.
- The hook title sits in a full-bleed vertical scrim (`#080f14` at 0.9 at the bottom, transparent at the top). No hard plate.
- `BREACH PROTOCOL` is two display lines. One line at 96 px is 905 px wide and leaves the safe zone.
- End-card URL sits above y 840. Below that, TikTok's right edge is x 780 and the URL does not fit.
- Flat `#080f14` scrims only, no grades, no CSS filters on footage.

## Measured

- `npx hyperframes check --json` after the safe-zone fix: 0 errors. One warning kept: `timeline_track_too_dense` on the end card (four timed elements that are one card).
- Bed `assets/bed.wav`: 15.0 s, peak −12.2 dB, max sample 8026/32768, DC offset 0.0004. Not clipped. Playback `data-volume` 0.6. Measured, not heard.
- Plan usage: unknown (`unsupported_harness`).

## Looked at

Frame 0 is the enemy in the corridor with `LA RED CAYÓ.` already up. Stakes hold `3 TERMINALES.` above the fight. System opens on the console that reads CARRIER OFFLINE. Proof claims are bare. The phone sits in a 1 px frame. The last frame is the end card, still.

## Weakest shot

The hook crop still cuts most of the rifle. A 16:9 cover into 9:16 cannot keep the gun and the enemy. I would not re-record; a later pass could bias `object-position` a few percent right if the enemy stays in frame.

## Kept

`timeline_track_too_dense` on `compositions/endcard.html`. Splitting a 2.6 s card would not make it easier to read.
