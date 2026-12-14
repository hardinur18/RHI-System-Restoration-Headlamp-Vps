const PWA_REPAIR_PATH = '/backup/pwa-repair.html';

export function openPwaRecovery() {
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const params = new URLSearchParams({ return: returnTo });

  window.location.assign(`${PWA_REPAIR_PATH}?${params.toString()}`);
}
