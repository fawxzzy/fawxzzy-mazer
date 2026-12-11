WHAT changed: Added `src/legacy-runtime/legacyFrontDoorStartGate.ts` (pure `isFrontDoorStartBlocked`) and wired it into every front-door start path in `MenuScene.ts`: the TAP TO PLAY / Login pointerdown handler, the tap-anywhere start, and the Enter key. Mail, Help and the rating popup stamp their close time so Start also stays off for 400 ms after one closes. Added a Mail release message (`content/updates/entries/2026-12-11-a.json`).

WHY it changed: Zac 2026-12-11: opening any dropdown row or sub menu and tapping its buttons sometimes triggered TAP TO PLAY. Reproduced with a phone-emulated probe (390x844, touch): a tap on the Start zone 30-80 ms after the dropdown closed opened the mode selector (scrim and rows are interactive only while the panel is open, not while it animates closed); with Mail open, its "Clear all" bar and bottom cards sit over the Start zone and started a run; with Help open, TAP TO PLAY stayed live underneath. DOM sheets close inside the browser event before Phaser handles the same tap, so reading "is it open" alone was too late.

Rule: Any surface drawn over the front door must make Start inert while it is open, while it is closing, and for the one tap that closes it. New start paths call `isFrontDoorStartBlocked` instead of checking one surface.

Evidence: `tests/legacy-runtime/legacy-front-door-start-gate.test.ts` (gate truth table, release window, wiring source pin). Phone-emulated before/after probes under `C:/ATLAS/tmp/menu-tap-probe/{before,after}/`.

Status: source change, local gates pending at time of writing.
