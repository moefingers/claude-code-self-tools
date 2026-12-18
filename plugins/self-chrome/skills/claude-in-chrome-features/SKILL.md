---
name: claude-in-chrome-features
description: Working features of Claude in Chrome, each marked measured or reasoned - exact clicks by coordinates with aim.py, silent debugging, and narrow windows. Use when about to click by coordinates in Claude in Chrome (a canvas, an iframe, a streamed screen, a small target, anything with no ref); when you need a window you can resize on its own, or phone width when a page refuses frames; or when Chrome's "is debugging this browser" banner or the --silent-debugger-extension-api flag comes up.
---

# Claude in Chrome: what works

Three features of Claude in Chrome. Each claim here is marked:

- **Measured**: seen on Claude in Chrome. The four steps of an exact click and the narrow window were measured in November 2026.
- **Reasoned**: it follows from what was measured, or from documentation, and was not seen itself.

The three:

- [Exact clicks](#exact-clicks): click by `ref`; where there is none, aim with `aim.py` and click behind a guard.
- [Silent debugging](#silent-debugging): what `--silent-debugger-extension-api` does, and why it helps clicks.
- [A window you can resize on its own](#a-window-you-can-resize-on-its-own-narrow-windows): phone width when a page refuses frames.

## Exact clicks

### Click by ref where there is one

- Where the element has a `ref` (from `find` or `read_page`), click by `ref`, not by coordinates. Measured: clicks at coordinates read off a screenshot have changed the wrong thing, twice.
- Narrow the page to one match first, so the `ref` names the element you mean.
- Find the `ref` again after any redraw, in the same step as the click, and check its label. A `ref` names an element of the page as it was drawn then. Measured once: after a dialog redrew, a `ref` taken before the redraw pressed another button.

### Where there is no ref

A canvas, an iframe, a streamed screen, or a target too small to hit by eye. Aim with `aim.py`, then click behind the guard.

**The coordinate frame** (measured):

- Click coordinates are in the frame of the last screenshot the tool DELIVERED. Each screenshot or zoom result names it, for example "coordinate frame: 1482x812". They are never a scaled image's own pixels.
- The frame is the page's CSS size shrunk to fit an image budget (1482x812 for a 1794x983 page), or the CSS size itself when that is small enough (1196x655 at 150% zoom).
- A change of zoom level or a window resize after that screenshot makes every later coordinate wrong, until the next screenshot. (The `zoom` capture in step 2 changes neither.)
- Coordinates may be fractional, and the fraction matters.

**The four steps: look, capture, aim, commit.** The capture and the commit each run behind the guard.

1. **Look**, in one batch: a `screenshot`, then `javascript_tool` with
   `[innerWidth, innerHeight, devicePixelRatio, visualViewport.scale].join()`.
   Keep the frame the screenshot names, and that view string. If the batch failed after the screenshot, look again.
2. **Capture**, in one batch: the guard, then a `zoom` on 40 to 300 units around the place, with `save_to_disk: true` and no `scale`. If the pointer's arrow could cover the place, move it away first with `hover`.
3. **Aim**: run `aim.py` on the saved file with the same region, that frame and that view ([below](#running-aimpy)). It prints `SEND`, the coordinates to click, and `GUARD`. It writes a view: one cell per screen pixel, the CSS pixel a click would land on boxed in red, rows and columns numbered as offsets from the mark. Read the view. If the box isn't on the target, read the target's column and row numbers and run it again with `--shift=col,row`.
4. **Commit**, in one batch: the guard, then the click at `SEND`, exactly as printed.

**The guard** is one `javascript_tool` call, which `aim.py` prints as `GUARD`:

```js
if ([innerWidth, innerHeight, devicePixelRatio, visualViewport.scale].join() !== '<view>') throw new Error('aim: the view changed; take a new screenshot and aim again')
```

It throws when the window or the zoom changed since the look, and so stops the batch before the click. When it throws, start again from step 1.

### Running aim.py

```
python -I "${CLAUDE_SKILL_DIR}/aim.py" <capture.png> --region x0,y0,x1,y1 --frame WxH --view W,H,dpr[,scale]
```

- `aim.py` and `range.html` are in this skill's folder, `${CLAUDE_SKILL_DIR}`. Where `python` isn't Python 3, run `python3`.
- **It needs Python 3 with numpy and Pillow, in that Python's own environment or a venv:** `python -m pip install numpy pillow`. Not with `--user`: `-I` skips the user site, so modules installed there stay hidden. Without either, it says which is missing, gives that line, and stops before any other work.
- `--region` is the zoom's region, in the frame's units. `--frame` is the frame the screenshot named, `--view` the view string.
- `--mark x,y` is where you mean to click, in the frame (default: the middle of the capture). `--pick '#rrggbb'`, `dark`, `light` or `odd` lets the pixels choose the mark, within `--near x,y,r`. `--shift=dx,dy` moves the mark by the view's columns and rows. `--out` names the view's file (default: beside the capture).
- **Write `--shift` with `=`.** After a space, a value such as `-4,3` reads as an option, and the run stops with an error (argparse's rules; the review ran both forms). `aim.py`'s header and the footer of its view show a space: use `=` anyway.
- Without `--view` (a page where scripts can't run), start the region at the frame's left and top edge (`x0 = 0`, `y0 = 0`). The capture then calibrates itself, assuming devicePixelRatio 1. It prints no `GUARD` then, so take a new screenshot just before the commit and check that the frame it names is unchanged.
- **A known limit**, shown by its tests (`aim.test.mjs` asserts it) and reasoned from its code: at a fractional devicePixelRatio such as 1.1 (110% zoom), `--mark` alone boxes the CSS pixel before the one it lands on when that CSS pixel starts past a device pixel's middle. The box and `SEND` agree, so the view shows it: `--shift` as in step 3 (one column and one row, for a pixel short on both axes).
- It touches nothing on the page. The top of `aim.py` is its manual.

### The test range

`range.html` is a page to measure clicking on. It sends nothing anywhere. Serve this folder on 127.0.0.1, for example with

```
python -m http.server 8000 --bind 127.0.0.1 --directory "${CLAUDE_SKILL_DIR}"
```

started in the background (in the foreground it holds the shell until its timeout), and open `http://127.0.0.1:8000/range.html?mode=pixel`. Stop the server when you are done.

- `?mode=pixel` (the default): one magenta pixel at a random place each trial, inside a blue ring. A click counts only on that exact pixel. `?n=` sets the trials (10 by default). Pass: every trial hit on its first click.
- `?mode=targets`: twelve numbered 24 px circles, to see how well plain screenshot reading does. `?mode=probe`: coordinates to send, and a fit of where they land.
- `?seed=<text>` repeats a run. Read the outcome from `window.calibration`, from `#result`, or from the title.

### What was measured, and what wasn't

Measured on Claude in Chrome in November 2026, with `range.html`:

- The four steps hit one random pixel on the first click 8 of 8 at 100% zoom, 8 of 8 at 110%, and 3 of 3 at 150%.
- Reading a place off a screenshot by eye was a pixel off.
- The rules `aim.py` rests on (the frame, the scale, how a capture is cut, where a click lands) held from 67% to 175% zoom. `aim.py` checks them on every run against the capture's own size.

Not measured:

- The hit rate below 100% zoom.
- `aim.test.mjs`, beside `aim.py`, checks its arithmetic on captures it makes, with no browser. That shows the arithmetic, not a click.

## Silent debugging

- **What the flag does**, as self-chrome's README says it. Chrome started with `--silent-debugger-extension-api` doesn't show its "is debugging this browser" banner while an extension, such as Claude in Chrome, uses Chrome's debugger. It hides the banner for every extension, for every profile in that Chrome, for as long as that Chrome runs. The banner is how a person sees that an extension is using the debugger, so the flag has a cost: see [the flag's cost](../../README.md#the-flags-cost-first) in self-chrome's README.
- **It is opt-in.** self-chrome's `chrome_ensure` adds the flag only when the person turned it on: the `silentDebugger` setting, whose default `auto` follows the variable `CLAUDE_CHROME_SILENT_DEBUGGER`. See [Turning the flag on](../../README.md#turning-the-flag-on) and [Settings](../../README.md#settings).
- **Only on a Chrome that `chrome_ensure` starts.** Chrome reads flags only when its browser process starts. `chrome_ensure` never restarts a running Chrome: when Chrome runs without the flag the person opted in to, it says so, and how the person fixes it. Never quit or restart Chrome yourself for the flag.
- **Other profiles' windows after a start.** `chrome_ensure` starts Chrome on one profile. Where a restart is allowed (the person's call, or a rule of theirs that allows one), the profiles listed in self-chrome's `alsoOpen` setting get a window each right after the start, on Windows, in the same Chrome, so they share its flag and anything that needs a window of its own profile open comes back with them. It opens them only in the browser process its own start launched, as Windows named it, and none in a Chrome it didn't just start; when it can't tell, it opens none, and its `Also open:` line says why. See [alsoOpen](../../README.md#other-profiles-windows-alsoopen).
- **Why it helps clicks** (reasoned, not measured). The banner takes height from the page while an extension is attached, and gives it back when it detaches, so the view can change between a look and a click. The guard catches that: `innerHeight` changes, and the guard throws. The flag removes that cause.

## A window you can resize on its own (narrow windows)

For phone width when a page refuses frames (`X-Frame-Options: DENY`, or a `frame-ancestors` rule), so a 390 px iframe of it won't load. **Never resize the person's own Chrome window for this.**

Measured in November 2026 in Claude in Chrome, on a pull request preview that refused frames.

### Open it on a real click

- `window.open(…)` run from `javascript_tool` is stopped by the popup blocker, and returns `null`.
- What works: with `javascript_tool`, add a button to the page whose click handler runs

  ```js
  window.__w = window.open(location.origin + '/<path>', 'narrow390', 'width=390,height=844')
  ```

  then find the button's `ref` and click it with `computer` `left_click`. That click is a user gesture, so the popup opens.
- The name, `narrow390`, is how you find the window again ([below](#get-it-back-and-close-it)).

### Its size

- Asked for `width=390,height=844`, it opened with `innerWidth` 390, `outerWidth` 406 and `document.documentElement.clientWidth` 390.
- No resize was needed, and none was tried. `w.resizeTo(…)` from the opener is untested, and so is opening it again at another size.

### Drive and read it through the handle

Claude in Chrome can't see the window: it isn't in the tab group, so the tools can't screenshot it, click in it or read its console. Everything goes through the handle (`const w = window.__w`), from the main tab, and only while both are on the same origin:

- **Navigate:** `w.location.href = '<same-origin URL>'`. The handle survives.
- **Read:** `w.document.querySelector(…)`, `w.location.search`. For overflow, compare `w.document.documentElement.scrollWidth` with its `clientWidth`, and the same for any inner scroller.
- **Type into a React-controlled input:** `Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(input, 'text')`, then `input.dispatchEvent(new w.Event('input', { bubbles: true }))`.
- **Click what ignores `.click()`** (Radix tabs, for one): dispatch `pointerdown`, then `mousedown`.

### Get it back, and close it

- The handle is lost when the main tab navigates: `window.__w` goes with the old page.
- `const w = window.open('', 'narrow390')` gets it back, with no click and no reload of the window.
- Then `w.close()`, and check that `w.closed` is `true`.

### What fails

- The popup blocker stops an open that isn't inside a user gesture.
- After a hop to another origin (a sign-in redirect, another host), the handle can't read or drive the window until it is back on the opener's origin. Keep both on one origin.
- The window's console can't be read. Check console errors in the main tab.
- An iframe instead fails wherever `X-Frame-Options` or `frame-ancestors` refuses framing, which is why this method exists.

### When the page allows framing

An ordinary 390 px same-origin iframe in the tab is simpler: lay it over the page, holding the same URL. It is in the tab, so a screenshot shows it. `find` doesn't reach into it, so click in it by coordinates, as in [Where there is no ref](#where-there-is-no-ref). Measured.

The person's own window stays as it is, either way. Measured once: on a maximized window, `resize_window` said it had resized it, and the width didn't change.
