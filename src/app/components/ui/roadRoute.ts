type Summary = { has_toll?: boolean; length: number; time: number };
type Leg = { summary: Summary; shape: string; maneuvers?: { toll?: boolean; street_names?: string[] }[] };
type Trip = { status: number; units: string; summary: Summary; legs: Leg[] };

// Valhalla polyline6 stores signed latitude/longitude deltas in microdegrees.
function decodeShape(shape: string) {
    let cursor = 0;
    function delta() {
        let value = 0;
        for (let shift = 0; shift <= 30 && cursor < shape.length; shift += 5) {
            const chunk = shape.charCodeAt(cursor++) - 63;
            if (chunk < 0 || chunk > 63) break;
            value |= (chunk & 31) << shift;
            if (chunk < 32) return (value >>> 1) ^ -(value & 1);
        }
        throw new Error('Geometri rute tidak lengkap');
    }
    let lat = 0;
    let lon = 0;
    const coordinates: number[][] = [];
    while (cursor < shape.length) {
        lat += delta();
        lon += delta();
        if (Math.abs(lat) > 90000000 || Math.abs(lon) > 180000000) throw new Error('Koordinat tidak valid');
        coordinates.push([lon / 1e6, lat / 1e6]);
    }
    if (coordinates.length < 2) throw new Error('Rute terlalu pendek');
    return coordinates;
}

export function checkedRoute(trip: Trip, count: number) {
    if (trip?.status !== 0 || trip.units !== 'kilometers' || trip.summary?.has_toll !== false
        || !Array.isArray(trip.legs) || trip.legs.length !== count - 1 || count < 2) return;
    const coordinates: number[][] = [];
    const legs = [];
    let distance = 0;
    let duration = 0;
    for (const { summary, shape, maneuvers } of trip.legs) {
        if (summary?.has_toll !== false || !Number.isFinite(summary.length) || summary.length < 0
            || !Number.isFinite(summary.time) || summary.time < 0 || typeof shape !== 'string'
            || !maneuvers?.length || maneuvers.some(step => step.toll ||
                step.street_names?.some(name => /\b(tol|toll|tollway|tollgate)\b/i.test(name)))) return;
        const geometry = { coordinates: decodeShape(shape) };
        coordinates.push(...geometry.coordinates);
        legs.push({ distance: summary.length * 1000, duration: summary.time, steps: [{ geometry }] });
        distance += summary.length * 1000;
        duration += summary.time;
    }
    return { geometry: { coordinates }, distance, duration, legs };
}

export async function requestCarRoute(endpoint: string, points: { lat: number; lng: number }[], signal: AbortSignal) {
    const response = await fetch(endpoint, {
        method: 'POST', signal, credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            locations: points.map(({ lat, lng }) => ({ lat, lon: lng, type: 'break' })),
            costing: 'auto', costing_options: { auto: { use_tolls: 0, exclude_tolls: true } },
            shape_format: 'polyline6', units: 'kilometers',
        }),
    });
    if (!response.ok) throw new Error('Layanan rute tidak tersedia');
    const { trip } = await response.json();
    return checkedRoute(trip, points.length);
}


export function getRoadRouteUrl(): string | undefined {
    return import.meta.env.VITE_RHI_UAT === 'true'
        ? '/__rhi/road/route' : import.meta.env.VITE_RHI_VALHALLA_ROUTE_URL;
}
