"""Build Jabodetabek driving tiles in a new directory from a verified Java OSM PBF."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

import osmium as osm
import valhalla


def eligible(way, nodes):
    if not way.nodes or way.nodes[0].ref not in nodes:
        return False
    if way.tags.get('highway') in {
        'motorway', 'motorway_link', 'construction', 'proposed', 'footway',
        'steps', 'cycleway', 'path', 'pedestrian', 'bridleway', 'track',
    }:
        return False
    if any((tag.k == 'toll' or tag.k.startswith('toll:')) and tag.v not in ('no', 'false', '0')
           for tag in way.tags):
        return False
    if re.search(r'\b(tol|toll|tollway|tollgate)\b', way.tags.get('name', ''), re.I):
        return False
    return all(node.ref in nodes for node in way.nodes)


def build(source):
    if Path('tiles').exists() or Path('config.json').exists() or Path('local.osm.pbf').exists():
        raise SystemExit('Use a clean build directory')
    nodes = osm.index.IdSet()
    ways = osm.index.IdSet()
    with osm.SimpleWriter('local.osm.pbf') as out:
        for node in osm.FileProcessor(str(source), osm.osm.NODE):
            if 106.35 <= node.location.lon <= 107.32 and -6.86 <= node.location.lat <= -5.91:
                nodes.set(node.id)
                out.add_node(node)
        for way in osm.FileProcessor(str(source), osm.osm.WAY).with_filter(osm.filter.KeyFilter('highway')):
            if eligible(way, nodes):
                ways.set(way.id)
                out.add_way(way)
        for relation in osm.FileProcessor(str(source), osm.osm.RELATION).with_filter(osm.filter.KeyFilter('restriction')):
            if all((m.type == 'w' and m.ref in ways) or (m.type == 'n' and m.ref in nodes)
                   for m in relation.members):
                out.add_relation(relation)
    Path('tiles').mkdir()
    config = valhalla.get_config(tile_extract='', tile_dir='tiles')
    config['service_limits']['allow_hard_exclusions'] = True
    config['mjolnir'].update(concurrency=3, include_driveways=False)
    Path('config.json').write_text(json.dumps(config))
    subprocess.run([
        str(Path(valhalla.__file__).parent / 'bin/valhalla_build_tiles'),
        '-c', 'config.json', 'local.osm.pbf',
    ], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--md5', required=True, help='Published Geofabrik file checksum')
    args = parser.parse_args()
    with args.source.open('rb') as stream:
        if hashlib.file_digest(stream, 'md5').hexdigest() != args.md5:
            raise SystemExit('OSM extract checksum mismatch')
    build(args.source)
