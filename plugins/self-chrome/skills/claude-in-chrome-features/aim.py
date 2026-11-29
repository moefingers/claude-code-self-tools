"""aim.py: exact click coordinates from a saved capture. For agents that click by coordinates.

The loop (look, aim, commit), all in the browser tool's own frame:
  1. LOOK, in ONE batch: a `screenshot` (any `scale`), then javascript_tool
         [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale].join()
     Keep the frame the screenshot names ("coordinate frame: 1482x812") and that view string: the
     tool maps every later coordinate with the frame of the last screenshot it DELIVERED to you. If
     the batch failed after the screenshot, look again.
  2. CAPTURE, in one batch: the GUARD below (it stops the batch if the view changed), then `zoom` on
     40 to 300 units around the place with `save_to_disk: true` and NO `scale`. Move the pointer
     away first with `hover` if its arrow could cover the place.
  3. AIM: run this on the saved file with the same region, that frame and that view. It prints SEND
     (the coordinates to click) and GUARD, and writes a view: every screen pixel one cell, the CSS
     pixel a click would land on boxed in red, rows and columns numbered as offsets from the mark.
     Read the view. Box off the target: read the target's column and row numbers and rerun with
     --shift col,row.
  4. COMMIT, in one batch: the GUARD, then the click at SEND, exactly as printed (the fraction
     matters). A guard that throws means the window or the zoom changed: start again from 1.
  GUARD is one javascript_tool call:
     if ([innerWidth, innerHeight, devicePixelRatio, visualViewport.scale].join() !== '<view>') throw new Error('view changed')

  python -I aim.py <capture.png> --region x0,y0,x1,y1 --frame WxH --view W,H,dpr[,scale]
                   [--mark x,y] [--shift dx,dy] [--pick '#rrggbb'|dark|light|odd [--near x,y,r]]
                   [--radius cells] [--out view.png]

It needs Python 3 with numpy and Pillow, in this Python's own environment (python -m pip install numpy pillow;
not --user, since -I skips the user site). Without either, it says
which is missing and stops before any other work.

Without --view (a page where scripts can't run): start the region at the frame's left and top edge
(x0 = 0, y0 = 0); the capture then calibrates itself, assuming devicePixelRatio 1.

What it relies on, measured on Claude in Chrome at 67% to 175% zoom (November 2026) and checked on
every run against the capture's own size:
  - the frame is the page's CSS size shrunk to fit an image budget (1482x812 for a 1794x983 page), or
    the CSS size itself when that is small enough (1196x655 at 150%); it is fixed at the last
    screenshot delivered, so a zoom or resize after it makes every later coordinate wrong;
  - css_per_unit = innerWidth / frame width (innerHeight / frame height in y);
  - a capture of (x0..x1) is cut on whole CSS pixels, round(x0 * css_per_unit) to
    round(x1 * css_per_unit), and drawn in device pixels starting at round(left * devicePixelRatio);
  - a click sent to x lands on the whole CSS coordinate round(x * css_per_unit).
Nothing here touches the page.
"""
import argparse
import math
import os
import sys

# numpy and Pillow are the only modules it needs beyond Python's own. Without either, it says which is
# missing and how to install them, and stops before any other work.
try:
    import numpy as np
except ImportError:
    np = None
try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    Image = None
MISSING = [name for name, module in (('numpy', np), ('Pillow', Image)) if module is None]
if MISSING:
    sys.exit(f'aim: missing {" and ".join(MISSING)}. aim.py needs Python 3 with numpy and Pillow; '
             "install them into this Python's own environment, not with --user (-I skips the user site): "
             'python -m pip install numpy pillow')

RED = (220, 38, 38)
INK = (16, 19, 26)
MUTED = (90, 100, 115)
PAPER = (255, 255, 255)
OUTSIDE = (226, 230, 236)


def stop(message):
    sys.exit('aim: ' + message)


def numbers(text, counts, name):
    parts = [p for p in text.lower().replace('x', ',').replace('@', ',').replace(' ', ',').split(',') if p != '']
    if len(parts) not in counts:
        stop(f'{name} takes {" or ".join(str(c) for c in counts)} numbers, got "{text}"')
    try:
        return [float(p) for p in parts]
    except ValueError:
        stop(f'{name} takes numbers, got "{text}"')


def js_round(value):
    """Math.round: halves go up."""
    return math.floor(value + 0.5)


def font(size):
    for name in ('consola.ttf', 'DejaVuSansMono.ttf', 'Menlo.ttc'):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


class Axis:
    """One axis of the capture: image pixels (device pixels) <-> frame coordinates to send."""

    def __init__(self, name, low, high, size, frame, css, dpr):
        self.name, self.size, self.dpr, self.note = name, size, dpr, ''
        if css is not None:
            if frame is None:
                stop('--view needs --frame (the "coordinate frame" the capture result names)')
            self.css_per_unit = css / frame
            left = js_round(low * self.css_per_unit)
            self.origin = js_round(left * dpr)
            expect = js_round((js_round(high * self.css_per_unit) - left) * dpr)
            if expect == size:
                return
            if low != 0:
                stop(f'the capture is {size} pixels {name} but the view and frame you gave predict {expect}. Either the window, '
                     'the zoom level or the frame changed (read the view again, and take the frame from the newest capture '
                     'result), or the capture was taken with `scale` (take it without). A region that starts at 0 calibrates itself.')
            self.note = f'{name}: the view predicts {expect} pixels, the capture has {size}; used the capture itself'
        # No view (or one the capture contradicts): the capture's own size gives the scale.
        self.css_per_unit = size / (high - low) / dpr
        self.origin = js_round(js_round(low * self.css_per_unit) * dpr)
        if low != 0 and not self.note:
            self.note = (f'{name}: without --view, and with a region that does not start at 0, the result may be one pixel off. '
                         'Pass --view, or start the region at 0.')

    def reported(self, css):
        """What the browser reports for a click on whole CSS coordinate css: css itself, or a float32 hair beside it at a fractional zoom."""
        zoom = np.float32(self.dpr)
        return float(np.float32(np.float32(np.float32(css) * zoom) * (np.float32(1) / zoom)))

    def css_of(self, place):
        """The CSS pixel that holds a place in the image (continuous image pixels: pixel i spans i to i + 1)."""
        return math.floor((self.origin + place) / self.dpr + 1e-9)

    def lands(self, coordinate):
        """The whole CSS coordinate a click sent to this frame coordinate lands on."""
        return js_round(coordinate * self.css_per_unit)

    def span(self, css):
        """Where CSS pixel css lies in the image: (start, width) in continuous image pixels."""
        return css * self.dpr - self.origin, self.dpr

    def send(self, css):
        """The frame coordinate whose click lands on whole CSS coordinate css: the middle of its range."""
        return css / self.css_per_unit


def pick(pixels, spec, window):
    """The pixel a rule picks inside window (c0, r0, c1, r1): (col, row, centre x, centre y, note), the centre in continuous image pixels."""
    c0, r0, c1, r1 = window
    area = pixels[r0:r1, c0:c1, :3].astype(np.float64)
    if area.size == 0:
        stop('--near leaves nothing to look at')
    luminance = area @ np.array([0.2126, 0.7152, 0.0722])
    if spec == 'dark':
        score, what = luminance, 'the darkest pixel'
    elif spec == 'light':
        score, what = -luminance, 'the lightest pixel'
    elif spec == 'odd':
        padded = np.pad(area, ((1, 1), (1, 1), (0, 0)), mode='edge')
        total = sum(padded[dy:dy + area.shape[0], dx:dx + area.shape[1]] for dy in range(3) for dx in range(3))
        score, what = -np.abs(area - (total - area) / 8.0).sum(axis=2), 'the pixel that differs most from those around it'
    elif spec.startswith('#') and len(spec) == 7:
        try:
            goal = np.array([int(spec[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float64)
        except ValueError:
            stop(f'--pick takes a color as #rrggbb, got "{spec}"')
        # How much of the color each pixel holds, blended over the background: a thing smaller than a
        # screen pixel (a zoomed-out page) shows as a faint tint, which a plain nearest-color test loses
        # to any gray speck. A pixel off the line from background to color (another hue) holds none.
        ground = np.median(area.reshape(-1, 3), axis=0)
        toward = ground - goal
        length = float((toward ** 2).sum())
        if length < 1:
            stop(f'--pick {spec} is the background color here: nothing to tell apart')
        share = ((ground - area) @ toward) / length
        off_line = np.sqrt((((ground - area) - share[..., None] * toward) ** 2).sum(axis=2))
        share = np.where(off_line <= np.maximum(8.0, 0.5 * share * math.sqrt(length)), np.clip(share, 0, 1), 0)
        if share.max() < 0.05:
            stop(f'no pixel in this capture holds {spec}. The place moved, the pointer arrow covers it, or the region is wrong: look again.')
        score, what = -share, f'the pixel holding the most {spec}'
    else:
        stop(f"--pick takes '#rrggbb', dark, light or odd, got \"{spec}\"")
    best = score.min()
    rows, cols = np.nonzero(score <= best + 1e-9)
    # Of equal pixels, the one nearest their middle: a blob's centre, not its corner.
    middle = int(np.argmin((rows - rows.mean()) ** 2 + (cols - cols.mean()) ** 2))
    r, c = int(rows[middle]), int(cols[middle])
    # The centre of the small blob around it, each pixel weighted by how much it is the thing picked:
    # at a zoom, one CSS pixel is drawn over more than one device pixel.
    ring = float(np.median(score))
    centre_x, centre_y = c + 0.5, r + 0.5
    if ring - best > 1e-9:
        top, bottom, left, right = max(0, r - 3), min(score.shape[0], r + 4), max(0, c - 3), min(score.shape[1], c + 4)
        weight = np.clip((ring - score[top:bottom, left:right]) / (ring - best), 0, 1)
        weight[weight < 0.2] = 0
        gy, gx = np.mgrid[top:bottom, left:right]
        centre_x = float((weight * (gx + 0.5)).sum() / weight.sum())
        centre_y = float((weight * (gy + 0.5)).sum() / weight.sum())
    note = what + (f' ({len(rows)} equal pixels; took the middle one)' if len(rows) > 1 else '')
    return c0 + c, r0 + r, c0 + centre_x, r0 + centre_y, note


def main():
    parser = argparse.ArgumentParser(description='Exact click coordinates from a saved capture.')
    parser.add_argument('image')
    parser.add_argument('--region', required=True, help='x0,y0,x1,y1: the region the capture shows, in the click frame')
    parser.add_argument('--frame', help='WxH: the "coordinate frame" the capture result names')
    parser.add_argument('--view', help='innerWidth,innerHeight,devicePixelRatio[,visualViewport.scale], read from the page')
    parser.add_argument('--mark', help='x,y in the click frame: the place you mean to click (default: the middle)')
    parser.add_argument('--shift', help='columns,rows as numbered in the view, added to the mark')
    parser.add_argument('--pick', help="let the pixels choose the mark: '#rrggbb', dark, light or odd")
    parser.add_argument('--near', help='x,y,r in the click frame: where --pick looks (default: everywhere)')
    parser.add_argument('--radius', type=int, default=12, help='cells shown on each side of the mark (default 12)')
    parser.add_argument('--out', help='where to write the view (default: beside the capture)')
    args = parser.parse_args()

    image = Image.open(args.image).convert('RGB')
    width, height = image.size
    pixels = np.asarray(image)
    x0, y0, x1, y1 = numbers(args.region, (4,), '--region')
    if x1 <= x0 or y1 <= y0:
        stop('--region must be x0,y0,x1,y1 with x1 > x0 and y1 > y0')
    frame = numbers(args.frame, (2,), '--frame') if args.frame else (None, None)
    css_w = css_h = None
    dpr = 1.0
    if args.view:
        view = numbers(args.view, (3, 4), '--view')
        css_w, css_h, dpr = view[0], view[1], view[2]
        if len(view) == 4 and abs(view[3] - 1) > 1e-6:
            stop(f'the page is pinch-zoomed (visualViewport.scale {view[3]:g}): captures and clicks no longer share a frame. Reset the zoom first.')
    if max(width, height) >= 1568:
        stop(f'the capture is {width} x {height}: at that size the tool has shrunk it, so its pixels are not screen pixels. Capture a smaller region.')
    xs = Axis('wide', x0, x1, width, frame[0], css_w, dpr)
    ys = Axis('high', y0, y1, height, frame[1], css_h, dpr)

    note = 'the middle of the capture'
    col, row = width // 2, height // 2
    centre = None
    if args.mark:
        mx, my = numbers(args.mark, (2,), '--mark')
        # The device pixel at the start of the CSS pixel that click would land on.
        col = int(math.floor(xs.span(xs.lands(mx))[0] + 1e-9))
        row = int(math.floor(ys.span(ys.lands(my))[0] + 1e-9))
        note = f'--mark {args.mark}'
    if args.pick:
        window = (0, 0, width, height)
        if args.near:
            nx, ny, nr = numbers(args.near, (3,), '--near')
            near = [int(math.floor(v)) for v in (xs.span(xs.lands(nx - nr))[0], ys.span(ys.lands(ny - nr))[0],
                                                 xs.span(xs.lands(nx + nr))[0], ys.span(ys.lands(ny + nr))[0])]
            window = (max(0, near[0]), max(0, near[1]), min(width, near[2] + 1), min(height, near[3] + 1))
        col, row, cx, cy, note = pick(pixels, args.pick, window)
        centre = (cx, cy)
    if args.shift:
        dx, dy = numbers(args.shift, (2,), '--shift')
        col, row = col + int(round(dx)), row + int(round(dy))
        centre = None
        note += f', shifted by ({int(round(dx))}, {int(round(dy))})'
    if not (0 <= col < width and 0 <= row < height):
        stop(f'the mark is outside the capture (pixel {col}, {row} of {width} x {height}). Capture a region that holds it.')
    if centre is None:
        centre = (col + 0.5, row + 0.5)
    css_x, css_y = xs.css_of(centre[0]), ys.css_of(centre[1])
    send_x, send_y = xs.send(css_x), ys.send(css_y)
    (box_x, box_w), (box_y, box_h) = xs.span(css_x), ys.span(css_y)
    hair = [axis.name for axis, css in ((xs, css_x), (ys, css_y)) if axis.reported(css) < css]

    # The view: the whole capture on the left, one cell per screen pixel on the right.
    radius = max(2, min(40, args.radius))
    span = 2 * radius + 1
    cell = max(10, min(40, 720 // span))
    axis_room = 34
    detail = span * cell
    fit = min(8.0, 360 / max(width, height))
    ctx_w, ctx_h = max(1, int(width * fit)), max(1, int(height * fit))
    gap, foot = 24, 64
    body = max(ctx_h, axis_room + detail)
    canvas = Image.new('RGB', (ctx_w + gap + axis_room + detail + 12, body + foot + 12), PAPER)
    draw = ImageDraw.Draw(canvas)
    canvas.paste(image.resize((ctx_w, ctx_h), Image.NEAREST), (6, 6))
    draw.rectangle((5, 5, 6 + ctx_w, 6 + ctx_h), outline=MUTED)
    fx, fy = ctx_w / width, ctx_h / height
    draw.rectangle((6 + (col - radius) * fx, 6 + (row - radius) * fy, 6 + (col + radius + 1) * fx, 6 + (row + radius + 1) * fy), outline=RED, width=2)

    left, top = 6 + ctx_w + gap + axis_room, 6 + axis_room
    for j in range(span):
        for i in range(span):
            c, r = col - radius + i, row - radius + j
            inside = 0 <= c < width and 0 <= r < height
            color = tuple(int(v) for v in pixels[r, c, :3]) if inside else OUTSIDE
            draw.rectangle((left + i * cell, top + j * cell, left + (i + 1) * cell - 1, top + (j + 1) * cell - 1), fill=color)
    for k in range(span + 1):
        shade = (120, 130, 145) if (k - radius) % 5 == 0 else (196, 203, 213)
        draw.line((left + k * cell, top, left + k * cell, top + detail), fill=shade)
        draw.line((left, top + k * cell, left + detail, top + k * cell), fill=shade)
    label = font(max(9, min(15, int(cell * 0.55))))
    every = 1 if cell >= 24 else (2 if cell >= 14 else 5)
    for k in range(span):
        offset = k - radius
        if offset % every and offset != 0:
            continue
        text = f'{offset:+d}' if offset else '0'
        shade = RED if offset == 0 else INK
        draw.text((left + k * cell + cell / 2, top - 6), text, fill=shade, font=label, anchor='mb')
        draw.text((left - 6, top + k * cell + cell / 2), text, fill=shade, font=label, anchor='rm')
    box_left = left + (box_x - (col - radius)) * cell
    box_top = top + (box_y - (row - radius)) * cell
    for grow in (1, 2):
        draw.rectangle((box_left - grow, box_top - grow, box_left + box_w * cell + grow - 1, box_top + box_h * cell + grow - 1), outline=RED)
    foot_font = font(15)
    draw.text((6, body + 18), f'Red box: the CSS pixel a click sent to ({send_x:.2f}, {send_y:.2f}) lands on. One cell is one screen pixel.', fill=INK, font=foot_font)
    draw.text((6, body + 40), 'Box not on your target? Read its column and row numbers, then rerun with --shift <column>,<row>.', fill=MUTED, font=foot_font)

    out = args.out or os.path.splitext(args.image)[0] + '-aim.png'
    canvas.save(out)
    how = 'the view you gave, confirmed by the capture size' if args.view and not (xs.note or ys.note) else 'the capture itself'
    print(f'capture: {width} x {height} screen pixels for a region of {x1 - x0:g} x {y1 - y0:g}; scale from {how}; devicePixelRatio {dpr:g}')
    for axis_note in (xs.note, ys.note):
        if axis_note:
            print('note: ' + axis_note)
    print(f'mark: {note}; image pixel column {col}, row {row}; color #{pixels[row, col, 0]:02x}{pixels[row, col, 1]:02x}{pixels[row, col, 2]:02x}; CSS pixel ({css_x}, {css_y})')
    print(f'SEND: {send_x:.2f}, {send_y:.2f}')
    if args.view:
        print("GUARD: if ([innerWidth, innerHeight, devicePixelRatio, visualViewport.scale].join() !== '" + args.view.strip()
              + "') throw new Error('aim: the view changed; take a new screenshot and aim again')")
    if hair:
        print(f'note: at this zoom the browser reports that click a float32 hair below the whole coordinate ({" and ".join(hair)}): '
              'the pixel is right, but a page that floors raw coordinates reads the one before')
    print(f'view: {out}')


if __name__ == '__main__':
    main()
