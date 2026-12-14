import { rhiVpsPublicKey } from '/utils/rhiVps/info';
import { rhiVpsClient } from '@/lib/rhiVpsClient';
import { buildRhiApiUrl, rhiApiBaseUrl } from '@/app/services/internal/rhiApiBaseUrl';
import {
    extractMapCoordinates,
    isValidMapCoordinate,
    type MapCoordinate,
    type MapCoordinateConfidence,
    type MapCoordinateSource,
} from './mapCoordinates';

export { isValidMapCoordinate };
export const getCoordinatesFromUrl = extractMapCoordinates;

export const getDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371; // Radius of the earth in km
  const dLat = deg2rad(lat2 - lat1);
  const dLon = deg2rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const d = R * c; // Distance in km
  return d;
};

function deg2rad(deg: number) {
  return deg * (Math.PI / 180);
}

export interface MapsLocationResolution {
    expandedUrl: string;
    coordinate: MapCoordinate | null;
    confidence: MapCoordinateConfidence;
    source: MapCoordinateSource;
    reason?: string | null;
}

const unresolvedResolution = (url: string, reason?: string): MapsLocationResolution => ({
    expandedUrl: url,
    coordinate: null,
    confidence: 'unverified',
    source: 'unresolved',
    reason: reason || null,
});

const requestMapsResolution = async (url: string): Promise<MapsLocationResolution> => {
    // Gunakan server-side proxy untuk menghindari CORS dan mendapatkan lokasi redirect
    if (!rhiApiBaseUrl || !rhiVpsPublicKey) return unresolvedResolution(url, 'resolver_not_configured');

    try {
        const { data } = await rhiVpsClient.auth.getSession();
        const accessToken = data.session?.access_token;

        if (!accessToken) return unresolvedResolution(url, 'authentication_required');

        const response = await fetch(buildRhiApiUrl('/expand-url'), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`,
                'x-client-token': accessToken
            },
            body: JSON.stringify({ url })
        });

        if (!response.ok) {
            return unresolvedResolution(url, `resolver_http_${response.status}`);
        }

        const payload = await response.json();
        const expandedUrl = typeof payload.expandedUrl === 'string' && payload.expandedUrl.trim()
            ? payload.expandedUrl.trim()
            : url;
        const coordinate = payload.coordinate && isValidMapCoordinate(payload.coordinate.lat, payload.coordinate.lng)
            ? { lat: Number(payload.coordinate.lat), lng: Number(payload.coordinate.lng) }
            : null;
        const confidence: MapCoordinateConfidence = payload.confidence === 'exact' ? 'exact' : 'unverified';
        const source: MapCoordinateSource = ['direct_url', 'redirect_url', 'google_places'].includes(payload.source)
            ? payload.source
            : 'unresolved';

        if (!coordinate || confidence !== 'exact' || source === 'unresolved') {
            return {
                ...unresolvedResolution(expandedUrl, payload.reason || 'exact_coordinate_not_found'),
                expandedUrl,
            };
        }

        return {
            expandedUrl,
            coordinate,
            confidence,
            source,
            reason: null,
        };
    } catch (e) {
        return unresolvedResolution(url, e instanceof Error ? e.message : 'resolver_request_failed');
    }
};

export const expandShortUrl = async (url: string) => {
    const resolution = await requestMapsResolution(url);
    return resolution.expandedUrl || url;
};

export const resolveMapsLocation = async (url?: string | null): Promise<MapsLocationResolution> => {
    const normalizedUrl = url?.trim();
    if (!normalizedUrl) return unresolvedResolution('', 'url_required');

    const directCoordinate = getCoordinatesFromUrl(normalizedUrl);
    if (directCoordinate) {
        return {
            expandedUrl: normalizedUrl,
            coordinate: directCoordinate,
            confidence: 'exact',
            source: 'direct_url',
            reason: null,
        };
    }
    if (!/^https?:\/\//i.test(normalizedUrl)) {
        return unresolvedResolution(normalizedUrl, 'invalid_url');
    }

    return requestMapsResolution(normalizedUrl);
};

const coordinateResolutionCache = new Map<string, Promise<MapsLocationResolution>>();

export const resolveCoordinatesFromMapsUrl = async (url?: string | null): Promise<MapCoordinate | null> => {
    const normalizedUrl = url?.trim();
    if (!normalizedUrl) return null;

    const cachedResolution = coordinateResolutionCache.get(normalizedUrl);
    if (cachedResolution) {
        const cached = await cachedResolution;
        return cached.confidence === 'exact' ? cached.coordinate : null;
    }

    const pendingResolution = resolveMapsLocation(normalizedUrl);
    coordinateResolutionCache.set(normalizedUrl, pendingResolution);

    if (coordinateResolutionCache.size > 500) {
        const oldestKey = coordinateResolutionCache.keys().next().value;
        if (oldestKey) coordinateResolutionCache.delete(oldestKey);
    }

    const resolution = await pendingResolution;
    if (resolution.confidence !== 'exact' || !resolution.coordinate) {
        coordinateResolutionCache.delete(normalizedUrl);
        return null;
    }
    return resolution.coordinate;
};
