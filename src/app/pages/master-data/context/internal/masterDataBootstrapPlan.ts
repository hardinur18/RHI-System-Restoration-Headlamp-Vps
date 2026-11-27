import { getTodayDateKey } from '../../dateKeys';

export const getDeferredBootstrapTablesForPath = (path: string) => {
  const normalizedPath = path.toLowerCase();
  const isTechnicianMobilePath = normalizedPath.startsWith('/technician/mobile');
  const tables = new Set<string>();

  const add = (...tableNames: string[]) => {
    tableNames.forEach((tableName) => tables.add(tableName));
  };

  if (
    normalizedPath.startsWith('/orders') ||
    normalizedPath.startsWith('/leads') ||
    normalizedPath.startsWith('/monitoring') ||
    (normalizedPath.startsWith('/technician') && !isTechnicianMobilePath)
  ) {
    add('prospect_bookings', 'technician_schedules');
  }

  // Schedule owns a month-scoped loader for both tables. Loading their full
  // history here duplicates the same work and is especially expensive when a
  // mobile PWA resumes from the background.

  if (normalizedPath.startsWith('/leads')) {
    add('lead_social_contacts', 'prospect_labels');
  }

  if (
    normalizedPath.startsWith('/orders') ||
    normalizedPath.startsWith('/leads') ||
    normalizedPath.startsWith('/technician') ||
    normalizedPath.startsWith('/whatsapp')
  ) {
    add('wa_templates');
  }

  if (
    normalizedPath.startsWith('/audit-logs') ||
    normalizedPath.startsWith('/reports') ||
    normalizedPath.startsWith('/finance')
  ) {
    add('audit_logs');
  }

  return tables;
};

export const shouldBootstrapAdPerformanceInputsForPath = (path: string) => {
  const normalizedPath = path.toLowerCase();
  return (
    normalizedPath.startsWith('/dashboard') ||
    normalizedPath.startsWith('/reports') ||
    normalizedPath.startsWith('/ads')
  );
};

export const getCurrentMonthDateRange = () => {
  const now = new Date();
  return {
    from: getTodayDateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: getTodayDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
};
