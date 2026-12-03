import { rhiVpsConfigErrorMessage, rhiVpsApiUrl } from '/utils/rhiVps/info';

const envApiBaseUrl = (
  import.meta.env.VITE_RHI_FUNCTIONS_URL ||
  import.meta.env.VITE_FUNCTIONS_BASE_URL ||
  ''
).trim().replace(/\/+$/, '');

export const rhiApiBaseUrl =
  envApiBaseUrl || (rhiVpsApiUrl ? `${rhiVpsApiUrl}/functions/v1/make-server-f781cd00` : '');

export function buildRhiApiUrl(path = '') {
  if (!rhiApiBaseUrl) {
    throw new Error(rhiVpsConfigErrorMessage);
  }

  if (!path) {
    return rhiApiBaseUrl;
  }

  return `${rhiApiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}
