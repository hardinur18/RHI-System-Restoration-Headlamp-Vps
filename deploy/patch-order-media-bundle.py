#!/usr/bin/env python3
"""Add the reviewed order-media routes to the pinned VPS Edge bundle."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import struct

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("original")
parser.add_argument("route_javascript")
parser.add_argument("output")
args = parser.parse_args()

os.umask(0o077)
original = Path(args.original).read_bytes()
route = Path(args.route_javascript).read_text().strip()
output = Path(args.output)

assert original[:16] == b"ESZIP2.3\x00\x00\x00\x04\x00\x00\x01\x00", "Unsupported ESZIP format"
assert hashlib.sha256(original).hexdigest() == "cfd0a004979fdc4314c6c0cdf815680c1eed022be1d210d4096756df1655b08f"
assert not output.exists(), "Never overwrite an existing candidate"
assert route.startswith('const ORDER_MEDIA_BUCKET = "orders";')
assert 'app.post("/make-server-f781cd00/order-media/upload"' in route
assert 'app.post("/make-server-f781cd00/order-media/remove"' in route
assert "import " not in route and "export " not in route

read32 = lambda data, offset: struct.unpack_from(">I", data, offset)[0]
header_size = read32(original, 16)
original_header = original[20:20 + header_size]
header = bytearray(original_header)
entries = []
offset = 0
while offset < len(header):
    name_size = read32(header, offset)
    name = bytes(header[offset + 4:offset + 4 + name_size]).decode()
    offset += 4 + name_size
    kind = header[offset]
    offset += 1
    if kind == 0:
        entries.append((name, offset, read32(header, offset), read32(header, offset + 4)))
        offset += 17
    elif kind == 1:
        offset += 4 + read32(header, offset)
    elif kind == 2:
        offset += 4
    else:
        raise AssertionError("Unknown ESZIP header entry")
assert offset == len(header)

npm_start = 20 + header_size
source_size_offset = npm_start + 4 + read32(original, npm_start)
source_start = source_size_offset + 4
source_size = read32(original, source_size_offset)
source = original[source_start:source_start + source_size]
module_name = "source/supabase/functions/server/index.tsx"
entry = next(item for item in entries if item[0] == module_name)
_, header_offset, module_offset, module_size = entry
map_offset = read32(header, header_offset + 8)
map_length = read32(header, header_offset + 12)
map_size_offset = source_start + source_size
map_start = map_size_offset + 4
map_size = read32(original, map_size_offset)
maps = original[map_start:map_start + map_size]
old_module = source[module_offset:module_offset + module_size]
assert hashlib.sha256(old_module).hexdigest() == "dadd5e355654218eac1a6b87d985c6102d91325cb3ff880512f60f0d1d451cf9"

old = old_module.decode()
assert "ORDER_MEDIA_BUCKET" not in old and "/order-media/upload" not in old
app_marker = "const app = new Hono();\n"
registration_marker = """registerAppDataRoutes(app, {
  supabase,
  requireAuthorizedRequester,
  logActivity,
  runBackgroundTask,
  assertNoBlockingLeadDuplicate,
  getHttpErrorStatus
});\n"""
assert old.count(app_marker) == 1 and old.count(registration_marker) == 1
registration = """registerOrderMediaRoutes(app, {
  supabase,
  requireAuthorizedRequester,
  logActivity,
  runBackgroundTask
});\n"""
new_text = old.replace(app_marker, app_marker + route + "\n", 1)
new_text = new_text.replace(registration_marker, registration_marker + registration, 1)
new_module = new_text.encode()

change = len(new_module) - module_size
for name, at, position, length in entries:
    if name == module_name:
        struct.pack_into(">I", header, at + 4, len(new_module))
        struct.pack_into(">II", header, at + 8, 0, 0)
    elif length and position > module_offset:
        struct.pack_into(">I", header, at, position + change)
    if name != module_name and map_length and read32(header, at + 12) and read32(header, at + 8) > map_offset:
        struct.pack_into(">I", header, at + 8, read32(header, at + 8) - map_length)

new_source = source[:module_offset] + new_module + source[module_offset + module_size:]
new_maps = maps[:map_offset] + maps[map_offset + map_length:]
patched = (
    original[:20]
    + header
    + original[npm_start:source_size_offset]
    + struct.pack(">I", source_size + change)
    + new_source
    + struct.pack(">I", map_size - map_length)
    + new_maps
    + original[map_start + map_size:]
)

for name, at, position, length in entries:
    after_position, after_length = read32(header, at), read32(header, at + 4)
    before = source[position:position + length]
    after = new_source[after_position:after_position + after_length]
    assert after == (new_module if name == module_name else before), "Unexpected module change"
    before_map_at, before_map_len = read32(original_header, at + 8), read32(original_header, at + 12)
    after_map_at, after_map_len = read32(header, at + 8), read32(header, at + 12)
    expected_map = b"" if name == module_name else maps[before_map_at:before_map_at + before_map_len]
    assert new_maps[after_map_at:after_map_at + after_map_len] == expected_map

output.write_bytes(patched)
receipt = {
    "original_sha256": hashlib.sha256(original).hexdigest(),
    "patched_sha256": hashlib.sha256(patched).hexdigest(),
    "changed_module": module_name,
    "module_sha256": hashlib.sha256(new_module).hexdigest(),
    "module_count": len(entries),
    "all_module_bytes_and_maps_verified": True,
    "npm_snapshot_unchanged": True,
    "changed_module_stale_sourcemap_removed": True,
    "official_parser_verified": False,
}
output.with_suffix(".receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
print(json.dumps(receipt))
