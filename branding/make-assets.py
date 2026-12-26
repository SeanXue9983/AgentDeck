"""Generate AgentDeck icon assets from branding/agentdeck-logo-source.png.

Outputs (into packages/app):
  assets/images/agentdeck-mark.png    emblem only, transparent background
  assets/images/agentdeck-lockup.png  emblem + wordmark, transparent background
  assets/images/favicon.png
  public/favicon.ico
  public/favicon.png
  public/apple-touch-icon.png
  public/pwa-icon-192.png / pwa-icon-512.png
  public/pwa-icon-maskable-192.png / pwa-icon-maskable-512.png

The emblem is separated from the wordmark by scanning for the white row gap.
Border-connected white pixels become transparent; interior whites (the gaps the
mark is drawn with) stay opaque.
"""

import sys
from collections import deque
from PIL import Image

SOURCE = "branding/agentdeck-logo-source.png"
OUT_DIR = "packages/app"


def load_source():
    image = Image.open(SOURCE).convert("RGBA")
    return image


def content_rows(image):
    """Row indices that contain non-near-white pixels."""
    width, height = image.size
    pixels = image.load()
    rows = []
    for y in range(height):
        found = False
        for x in range(0, width, 2):
            r, g, b, _a = pixels[x, y]
            if r < 235 or g < 235 or b < 235:
                found = True
                break
        if found:
            rows.append(y)
    return rows


def split_regions(rows):
    """Split sorted content rows into [emblem, wordmark] at the widest gap."""
    if not rows:
        raise SystemExit("source image has no content")
    gaps = []
    for prev, cur in zip(rows, rows[1:]):
        gaps.append((cur - prev, prev, cur))
    widest = max(gaps)
    if widest[0] < 8:
        return rows, None  # single region (no wordmark)
    emblem = [r for r in rows if r <= widest[1]]
    wordmark = [r for r in rows if r >= widest[2]]
    return emblem, wordmark


def crop_region(image, rows, pad=0):
    """Crop to the columns/rows that hold content for the given rows."""
    width, height = image.size
    pixels = image.load()
    top, bottom = rows[0], rows[-1]
    left, right = width, 0
    for y in range(top, bottom + 1):
        for x in range(width):
            r, g, b, _a = pixels[x, y]
            if r < 235 or g < 235 or b < 235:
                if x < left:
                    left = x
                if x > right:
                    right = x
    left = max(0, left - pad)
    right = min(width - 1, right + pad)
    top = max(0, top - pad)
    bottom = min(height - 1, bottom + pad)
    return image.crop((left, top, right + 1, bottom + 1))


def make_transparent(image, threshold=242):
    """Border-connected near-white pixels -> transparent; interior whites kept."""
    image = image.convert("RGBA")
    width, height = image.size
    pixels = image.load()

    def is_white(x, y):
        r, g, b, _a = pixels[x, y]
        return r >= threshold and g >= threshold and b >= threshold

    visited = [[False] * width for _ in range(height)]
    queue = deque()
    for x in range(width):
        for y in (0, height - 1):
            if is_white(x, y) and not visited[y][x]:
                visited[y][x] = True
                queue.append((x, y))
    for y in range(height):
        for x in (0, width - 1):
            if is_white(x, y) and not visited[y][x]:
                visited[y][x] = True
                queue.append((x, y))
    while queue:
        x, y = queue.popleft()
        pixels[x, y] = (255, 255, 255, 0)
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < width and 0 <= ny < height and not visited[ny][nx] and is_white(nx, ny):
                visited[ny][nx] = True
                queue.append((nx, ny))
    return image


def square_with_padding(image, canvas, scale=1.0):
    """Center `image` on a transparent square canvas of `canvas` px."""
    target = int(canvas * scale)
    resized = image.copy()
    resized.thumbnail((target, target), Image.LANCZOS)
    out = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    offset = ((canvas - resized.width) // 2, (canvas - resized.height) // 2)
    out.paste(resized, offset, resized)
    return out


def maskable(image, canvas):
    """Maskable icons need the mark inside the inner 80% safe zone."""
    return square_with_padding(image, canvas, scale=0.72)


RUNNING_DOT_RGB = (59, 130, 246)
ATTENTION_DOT_RGB = (34, 197, 94)


def with_status_dot(mark, rgb):
    """Copy the paseo favicon convention: a status dot in the bottom-right corner."""
    size = 48
    icon = mark.resize((size, size), Image.LANCZOS).copy()
    from PIL import ImageDraw

    draw = ImageDraw.Draw(icon)
    center = (38, 38)
    radius = 9
    draw.ellipse(
        (center[0] - radius, center[1] - radius, center[0] + radius, center[1] + radius),
        fill=rgb + (255,),
    )
    return icon


def build_horizontal_lockup(emblem, wordmark):
    """Mark left, wordmark right, composed onto an exact 580:144 aspect canvas (2x).

    The 580x144 aspect matches the canonical Paseo lockup constants that phone
    sidebar layout math relies on, so no layout code changes.
    """
    target_w, target_h = 1160, 288
    mark = emblem.copy()
    mark.thumbnail((10000, target_h), Image.LANCZOS)
    text = wordmark.copy()
    text.thumbnail((10000, int(target_h * 0.42)), Image.LANCZOS)
    gap = 36
    composed = Image.new("RGBA", (mark.width + gap + text.width, target_h), (0, 0, 0, 0))
    composed.paste(mark, (0, (target_h - mark.height) // 2), mark)
    composed.paste(text, (mark.width + gap, (target_h - text.height) // 2), text)
    aspect = target_w / target_h
    if composed.width / composed.height >= aspect:
        canvas = Image.new("RGBA", (composed.width, int(round(composed.width / aspect))), (0, 0, 0, 0))
        canvas.paste(composed, (0, (canvas.height - composed.height) // 2), composed)
    else:
        canvas = Image.new("RGBA", (int(round(composed.height * aspect)), composed.height), (0, 0, 0, 0))
        canvas.paste(composed, ((canvas.width - composed.width) // 2, 0), composed)
    return canvas


def save_ico(mark, path):
    sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    mark.save(path, format="ICO", sizes=sizes)


def main():
    image = load_source()
    rows = content_rows(image)
    emblem_rows, wordmark_rows = split_regions(rows)
    print(f"content rows {rows[0]}..{rows[-1]}, split at gap")

    emblem_crop = crop_region(image, emblem_rows)
    emblem = make_transparent(emblem_crop)
    print(f"emblem {emblem.size}")

    mark = square_with_padding(emblem, 512, scale=0.94)
    mark.save(f"{OUT_DIR}/assets/images/agentdeck-mark.png")

    if wordmark_rows:
        lockup_crop = crop_region(image, rows)
        lockup = make_transparent(lockup_crop)
        lockup.save(f"{OUT_DIR}/assets/images/agentdeck-lockup.png")
        print(f"lockup {lockup.size}")
    else:
        lockup = emblem
        print("no wordmark region found; lockup = emblem")

    # Horizontal mark+wordmark lockup at the canonical 580x144 aspect.
    if wordmark_rows:
        wordmark_crop = make_transparent(crop_region(image, wordmark_rows))
        horizontal = build_horizontal_lockup(emblem, wordmark_crop)
        horizontal.save(f"{OUT_DIR}/assets/images/agentdeck-lockup-horizontal.png")
        print(f"horizontal lockup {horizontal.size}")

    # Favicon state variants (the web app swaps these while agents run).
    plain = mark.resize((48, 48), Image.LANCZOS)
    running = with_status_dot(mark, RUNNING_DOT_RGB)
    attention = with_status_dot(mark, ATTENTION_DOT_RGB)
    for name, icon in (
        ("favicon", plain),
        ("favicon-dark", plain),
        ("favicon-light", plain),
        ("favicon-dark-running", running),
        ("favicon-light-running", running),
        ("favicon-dark-attention", attention),
        ("favicon-light-attention", attention),
    ):
        icon.save(f"{OUT_DIR}/assets/images/{name}.png")

    save_ico(mark, f"{OUT_DIR}/public/favicon.ico")
    plain.save(f"{OUT_DIR}/public/favicon.png")
    square_with_padding(emblem, 180, scale=0.92).save(f"{OUT_DIR}/public/apple-touch-icon.png")
    square_with_padding(emblem, 192, scale=0.92).save(f"{OUT_DIR}/public/pwa-icon-192.png")
    square_with_padding(emblem, 512, scale=0.92).save(f"{OUT_DIR}/public/pwa-icon-512.png")
    maskable(emblem, 192).save(f"{OUT_DIR}/public/pwa-icon-maskable-192.png")
    maskable(emblem, 512).save(f"{OUT_DIR}/public/pwa-icon-maskable-512.png")
    print("assets written")


if __name__ == "__main__":
    main()
