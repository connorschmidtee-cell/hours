#!/usr/bin/env python3
"""Draw the Hours app icons. No third-party libraries."""

import math
import struct
import zlib
from pathlib import Path

PINE = (30, 107, 69)
CREAM = (244, 241, 232)
DEEP = (18, 64, 42)
ROOT = Path(__file__).resolve().parents[1] / "icons"


def dist_seg(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    length = dx * dx + dy * dy
    if length == 0:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / length))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def hand(u, v, angle, length, width):
    theta = math.radians(angle)
    return dist_seg(u, v, 32, 32, 32 + math.sin(theta) * length, 32 - math.cos(theta) * length) <= width


def shade(u, v):
    distance = math.hypot(u - 32, v - 32)
    if distance <= 16:
        if hand(u, v, 0, 10.5, 1.35) or hand(u, v, 58, 7.2, 1.45) or distance <= 1.8:
            return DEEP
        return CREAM
    return PINE


def pixel(x, y, width, height):
    samples = 4
    acc = [0, 0, 0]
    for sy in range(samples):
        for sx in range(samples):
            u = (x + (sx + 0.5) / samples) / width * 64
            v = (y + (sy + 0.5) / samples) / height * 64
            red, green, blue = shade(u, v)
            acc[0] += red
            acc[1] += green
            acc[2] += blue
    count = samples * samples
    return tuple(round(channel / count) for channel in acc) + (255,)


def write_png(path, width, height):
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            raw.extend(pixel(x, y, width, height))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    write_png(ROOT / "icon-192.png", 192, 192)
    write_png(ROOT / "icon-512.png", 512, 512)
    write_png(ROOT / "icon-maskable-512.png", 512, 512)
    write_png(ROOT / "apple-touch-icon.png", 180, 180)


if __name__ == "__main__":
    main()
