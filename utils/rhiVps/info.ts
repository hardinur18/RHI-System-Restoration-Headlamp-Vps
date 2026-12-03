const envApiUrl = (
  import.meta.env.VITE_RHI_API_URL ||
  import.meta.env.VITE_SUPABASE_URL ||
  ''
).trim().replace(/\/+$/, '');

const envProjectId = (
  import.meta.env.VITE_RHI_PROJECT_ID ||
  import.meta.env.VITE_SUPABASE_PROJECT_ID ||
  ''
).trim();

const envPublicKey = (
  import.meta.env.VITE_RHI_PUBLIC_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  ''
).trim();

/**
 * Public browser configuration for the self-hosted RHI VPS gateway.
 *
 * The legacy VITE_SUPABASE_* aliases are read only as a transition aid for
 * previously provisioned local environments. New builds must use VITE_RHI_*.
 */
export const rhiVpsApiUrl = envApiUrl;
export const rhiVpsProjectId = envProjectId || 'rhi-vps';
export const rhiVpsPublicKey = envPublicKey;
export const isRhiVpsConfigured = Boolean(rhiVpsApiUrl && rhiVpsPublicKey);
export const rhiVpsConfigErrorMessage =
  'Konfigurasi layanan RHI VPS belum lengkap. Isi VITE_RHI_API_URL, VITE_RHI_PROJECT_ID, dan VITE_RHI_PUBLIC_KEY sebelum menjalankan aplikasi.';
