# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Tetris in vanilla JavaScript with HTML5 Canvas and CSS. There are no dependencies, `package.json`, build step, linter or tests, and the README states this as a feature of the project.

## Commands

```bash
open index.html              # run directly
python3 -m http.server 8000  # or serve at http://localhost:8000
node --check game.js         # syntax check (if Node is installed)
```

Verify behavior changes by playing the game in a browser.

## Architecture

All logic lives in `game.js`, a classic script (not a module) loaded at the end of `body`. It looks up DOM elements by id from `index.html` and calls `init()` on load.

- **State** is a set of module-level `let` variables, all reset by `init()`, which is also the restart button's handler. New state must be reset there.
- **One value encodes piece type and color.** The indices of `PIECES` and `COLORS` line up (index 0 is `null`), the non-zero cells of a shape hold that index, and `merge()` copies them into `board`. `0` means empty. `randomPiece()` hardcodes the count of 7.
- **Movement** is always validated with `collide()` before mutating `current`. It allows cells above the board (`ny < 0`).
- **Locking** goes through `lockPiece()`: `merge` → `clearLines` → `spawn`. `spawn()` calls `endGame()` when the new piece collides.
- **Two paths advance the game:** the `requestAnimationFrame` `loop()` (gravity and drawing) and the `keydown` handler (input). Either can reach `lockPiece()`, and so `endGame()`. `cancelAnimationFrame(animId)` does not stop a `loop()` call that is already running, which still schedules the next frame unless it checks `gameOver` or `paused`.
- **One overlay** (`#overlay`) serves both pause and game over. It is shown and hidden by toggling the `hidden` class.

## Conventions

- User-facing text and the README are in Spanish. The panel labels (`SCORE`, `LINES`, `LEVEL`, `NEXT`) are in English.
- Canvas sizes in `index.html` are hardcoded. `#board` must equal `COLS × BLOCK` by `ROWS × BLOCK`, and `#next-canvas` assumes a 4×4 grid of 30px cells (`NB` in `drawNext()`).
- The README documents controls, scoring, speed formula and tunable constants. Update it when any of these change, along with the controls list in `index.html`.
