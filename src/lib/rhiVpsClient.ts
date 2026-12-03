import { createClient } from '@supabase/supabase-js';
export type { Session, User } from '@supabase/supabase-js';
import {
  isRhiVpsConfigured,
  rhiVpsApiUrl,
  rhiVpsPublicKey,
} from '/utils/rhiVps/info';

const RHI_VPS_REQUEST_TIMEOUT_MS = 45_000;

const fetchWithTimeout: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const upstreamSignal = init?.signal;
  let didTimeout = false;

  const handleUpstreamAbort = () => {
    controller.abort(upstreamSignal?.reason);
  };

  if (upstreamSignal?.aborted) {
    handleUpstreamAbort();
  } else {
    upstreamSignal?.addEventListener('abort', handleUpstreamAbort, { once: true });
  }

  const timeoutId = globalThis.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, RHI_VPS_REQUEST_TIMEOUT_MS);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (didTimeout) {
      throw new Error('Koneksi layanan data VPS timeout. Coba ulang beberapa detik lagi.');
    }

    throw error;
  } finally {
    globalThis.clearTimeout(timeoutId);
    upstreamSignal?.removeEventListener('abort', handleUpstreamAbort);
  }
};

// Satu-satunya adapter browser untuk Auth, Data, Storage, dan Realtime RHI VPS.
// Detail vendor/protokol tidak boleh bocor ke modul fitur.
export const rhiVpsClient = createClient(
  isRhiVpsConfigured ? rhiVpsApiUrl : 'https://invalid.rhi.local',
  isRhiVpsConfigured ? rhiVpsPublicKey : 'missing-rhi-vps-public-key',
  {
    global: {
      fetch: fetchWithTimeout,
    },
  },
);
