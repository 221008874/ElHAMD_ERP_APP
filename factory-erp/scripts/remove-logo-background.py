"""
Strip the flat background off a logo and write a transparent PNG.

Usage:
    python scripts/remove-logo-background.py <input.png> <output.png> [--threshold 40] [--crop]

Why luminance-as-alpha: the BODA mark is light artwork (white/silver + blue) on
a flat black background. Keying "black" to transparent hard-clips the
anti-aliased edges and leaves a dark halo; turning brightness into opacity keeps
the soft edges and the gradient, while fully dark pixels disappear completely.
Letter counters (the hole of the O / D / A) are background too, so they go
transparent as well.

--crop trims the empty margin around the artwork (the bounding box of the
non-transparent pixels), which is what you want before placing the logo in a
header or footer.
"""
from __future__ import annotations

import argparse

from PIL import Image


def strip_background(src: str, dst: str, threshold: int, crop: bool) -> None:
    img = Image.open(src).convert("RGBA")
    pixels = img.load()
    width, height = img.size

    span = max(1, 255 - threshold)
    for y in range(height):
        for x in range(width):
            r, g, b, _a = pixels[x, y]
            luminance = max(r, g, b)
            if luminance <= threshold:
                alpha = 0
            else:
                alpha = round((luminance - threshold) * 255 / span)
            pixels[x, y] = (r, g, b, alpha)

    if crop:
        bbox = img.getbbox()
        if bbox:
            img = img.crop(bbox)

    img.save(dst, "PNG")
    print(f"wrote {dst} ({img.size[0]}x{img.size[1]}) from {src}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input")
    parser.add_argument("output")
    parser.add_argument("--threshold", type=int, default=40,
                        help="channel value at or below which a pixel is fully transparent (default 40)")
    parser.add_argument("--crop", action="store_true", help="trim the empty margin around the artwork")
    args = parser.parse_args()
    strip_background(args.input, args.output, args.threshold, args.crop)


if __name__ == "__main__":
    main()
