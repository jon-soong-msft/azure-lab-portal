// Domain types are owned by the server; the web app only imports them type-only.
export type * from '../../../server/src/domain/types';

import type { Lab, LabState, TemplateVersion } from '../../../server/src/domain/types';

/** One row of GET /api/labs. */
export type LabListItem = Lab & { seatsReady: number };

/** GET /api/templates/:templateId */
export interface TemplateDetail {
  latest: TemplateVersion;
  versions: { version: number; createdAt: string; createdBy: string }[];
}

/** GET /api/labs/:id/seats/:seatId/tap */
export interface TapReveal {
  tap: string;
  expiresAt: string;
}

/** GET /api/version */
export interface VersionInfo {
  version: string;
}

/** GET /api/costs */
export interface CostsOverview {
  currency: string;
  labs: {
    labId: string;
    name: string;
    state: LabState;
    estimateToDate: number;
    actualTotal?: number;
    asOf?: string;
  }[];
  platform: { estimatePerDay: number; actualMonthToDate?: number; asOf?: string };
}
