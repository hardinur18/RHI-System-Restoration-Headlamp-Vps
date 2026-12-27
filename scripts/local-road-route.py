"""Serve RHI routes via loopback with a prebuilt, toll-filtered Valhalla graph."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from valhalla import Actor

actor = Actor(Path('config.json').resolve())


class RouteHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != '/route' or self.headers.get_content_type() != 'application/json':
            return self.send_error(400)
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= 16384:
                return self.send_error(413)
            points = json.loads(self.rfile.read(size))['locations']
            if not isinstance(points, list) or not 2 <= len(points) <= 20:
                return self.send_error(400)
            locations = []
            for point in points:
                lat, lon = float(point['lat']), float(point['lon'])
                if not (-6.84 <= lat <= -5.93 and 106.37 <= lon <= 107.30):
                    return self.send_error(422)
                locations.append(dict(lat=lat, lon=lon, type='break', search_cutoff=150))
            result = actor.route({
                'locations': locations, 'costing': 'auto', 'units': 'kilometers',
                'costing_options': {'auto': {'exclude_tolls': True, 'use_tolls': 0}},
                'shape_format': 'polyline6',
            })
            trip = result['trip']
            if result.get('warnings') or trip.get('warnings') or trip['summary'].get('has_toll') is not False:
                return self.send_error(422)
            for leg in trip['legs']:
                if leg['summary'].get('has_toll') is not False:
                    return self.send_error(422)
            payload = json.dumps(result).encode()
        except (ValueError, KeyError, TypeError, RuntimeError, OverflowError, RecursionError):
            return self.send_error(422)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class RouteServer(HTTPServer):
    request_queue_size = 64


RouteServer(('127.0.0.1', 18473), RouteHandler).serve_forever()
