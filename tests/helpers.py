"""Test helpers shared across modules (fixtures live in conftest.py)."""

from __future__ import annotations

import base64
import io
import struct
import zlib

from PIL import Image


def _png_chunk(kind: bytes, payload: bytes) -> bytes:
    body = kind + payload
    return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body))


def png_bytes(size: int = 16) -> bytes:
    """A real, decodable PNG, built by hand (byte for byte the same on every run)."""
    rows = b"".join(
        b"\x00" + b"".join(bytes([x * 16 % 256, y * 16 % 256, 150]) for x in range(size))
        for y in range(size)
    )
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
        + _png_chunk(b"IDAT", zlib.compress(rows))
        + _png_chunk(b"IEND", b"")
    )


def png_header(width: int, height: int) -> bytes:
    """A PNG that declares `width` x `height` but holds no pixel data.

    What a decompression bomb looks like to anything that reads only the header,
    without allocating the pixels a real image of that size would need.
    """
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + _png_chunk(b"IEND", b"")
    )


def image_bytes(kind: str, width: int = 16, height: int = 16) -> bytes:
    """A real image of the given Pillow format name ("JPEG", "WEBP", "PNG", …)."""
    buffer = io.BytesIO()
    Image.new("L", (width, height)).save(buffer, format=kind)
    return buffer.getvalue()


def data_uri(mime: str, payload: bytes) -> str:
    return f"data:image/{mime};base64,{base64.b64encode(payload).decode()}"
