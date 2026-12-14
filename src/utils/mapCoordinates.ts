export interface MapCoordinate {
  lat: number;
  lng: number;
}

export type MapCoordinateConfidence = 'exact' | 'unverified';
export type MapCoordinateSource =
  | 'direct_url'
  | 'redirect_url'
  | 'google_places'
  | 'verified_backfill'
  | 'unresolved';

export const isValidMapCoordinate = (lat?: number | null, lng?: number | null) => {
  const numericLat = Number(lat);
  const numericLng = Number(lng);
  return Number.isFinite(numericLat) &&
    Number.isFinite(numericLng) &&
    Math.abs(numericLat) <= 90 &&
    Math.abs(numericLng) <= 180 &&
    !(numericLat === 0 && numericLng === 0);
};

const toCoordinateResult = (latValue?: string, lngValue?: string): MapCoordinate | null => {
  const lat = Number(latValue);
  const lng = Number(lngValue);
  return isValidMapCoordinate(lat, lng) ? { lat, lng } : null;
};

const decodeMapSource = (value: string) => {
  const normalized = value.trim().replace(/[.,;]+$/, '').replace(/&amp;/g, '&');
  try {
    return decodeURIComponent(normalized);
  } catch {
    return normalized;
  }
};

/**
 * Extract only an explicit destination pin from a Google Maps URL.
 *
 * `@lat,lng`, `center=lat,lng`, and the older `!2d...!3d...` pair are
 * intentionally rejected: Google also uses those formats for a viewport,
 * which may be tens of kilometres away from the shared place.
 */
export const extractMapCoordinates = (value?: string | null): MapCoordinate | null => {
  if (!value) return null;

  const source = decodeMapSource(value);
  const coordinate = '(-?\\d+(?:\\.\\d+)?)';

  // Google place pin: latitude then longitude.
  const placePinMatch = source.match(new RegExp(`!3d${coordinate}!4d${coordinate}`));
  if (placePinMatch) {
    const parsed = toCoordinateResult(placePinMatch[1], placePinMatch[2]);
    if (parsed) return parsed;
  }

  const targetQueryMatch = source.match(
    new RegExp(`[?&](?:q|query|destination|daddr)=${coordinate}(?:,|%2C)${coordinate}`),
  );
  if (targetQueryMatch) {
    const parsed = toCoordinateResult(targetQueryMatch[1], targetQueryMatch[2]);
    if (parsed) return parsed;
  }

  const placePathMatch = source.match(new RegExp(`/place/${coordinate}(?:,|%2C)${coordinate}`));
  if (placePathMatch) {
    const parsed = toCoordinateResult(placePathMatch[1], placePathMatch[2]);
    if (parsed) return parsed;
  }

  const searchPathMatch = source.match(new RegExp(`/search/${coordinate}(?:,|%2C)${coordinate}`));
  if (searchPathMatch) {
    const parsed = toCoordinateResult(searchPathMatch[1], searchPathMatch[2]);
    if (parsed) return parsed;
  }

  const rawPairMatch = source.match(new RegExp(`^\\s*${coordinate}\\s*,\\s*${coordinate}\\s*$`));
  if (rawPairMatch) {
    const parsed = toCoordinateResult(rawPairMatch[1], rawPairMatch[2]);
    if (parsed) return parsed;
  }

  return null;
};

export const toGoogleMapsCoordinateUrl = (value?: string | null) => {
  const coordinate = extractMapCoordinates(value);
  if (!coordinate) return null;
  return `https://www.google.com/maps/search/?api=1&query=${coordinate.lat},${coordinate.lng}`;
};

export const selectVerifiedMapCoordinate = ({
  mapsUrl,
  storedLat,
  storedLng,
  storedConfidence,
  storedSource,
  storedVerifiedUrl,
  resolvedUrl,
  resolvedCoordinate,
  resolvedConfidence,
}: {
  mapsUrl?: string | null;
  storedLat?: number | null;
  storedLng?: number | null;
  storedConfidence?: MapCoordinateConfidence | null;
  storedSource?: MapCoordinateSource | null;
  storedVerifiedUrl?: string | null;
  resolvedUrl?: string | null;
  resolvedCoordinate?: MapCoordinate | null;
  resolvedConfidence?: MapCoordinateConfidence | null;
}): MapCoordinate | null => {
  const normalizedMapsUrl = mapsUrl?.trim();
  if (normalizedMapsUrl) {
    const directCoordinate = extractMapCoordinates(normalizedMapsUrl);
    if (directCoordinate) return directCoordinate;

    if (
      storedConfidence === 'exact' &&
      storedSource !== 'unresolved' &&
      storedVerifiedUrl?.trim() === normalizedMapsUrl &&
      isValidMapCoordinate(storedLat, storedLng)
    ) {
      return { lat: Number(storedLat), lng: Number(storedLng) };
    }

    if (
      resolvedUrl?.trim() === normalizedMapsUrl &&
      resolvedConfidence === 'exact' &&
      resolvedCoordinate &&
      isValidMapCoordinate(resolvedCoordinate.lat, resolvedCoordinate.lng)
    ) {
      return resolvedCoordinate;
    }

    // A Maps link takes ownership of the location. Its stale stored coordinate
    // must not be rendered until the link itself has been resolved.
    return null;
  }

  return isValidMapCoordinate(storedLat, storedLng)
    ? { lat: Number(storedLat), lng: Number(storedLng) }
    : null;
};
