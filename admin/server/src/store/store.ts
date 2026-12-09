import type { Job, Lab, LabEvent, Seat, SeatActivity, TemplateContent, TemplateVersion } from '../domain/types';

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

export interface Store {
  templates: {
    listLatest(): Promise<TemplateVersion[]>;
    versions(templateId: string): Promise<TemplateVersion[]>;
    get(templateId: string, version?: number): Promise<TemplateVersion | undefined>;
    /** Creates version 1; throws ConflictError if the template exists. */
    create(templateId: string, content: TemplateContent, by: string): Promise<TemplateVersion>;
    addVersion(templateId: string, content: TemplateContent, by: string): Promise<TemplateVersion>;
    archive(templateId: string): Promise<void>;
  };
  labs: {
    list(): Promise<Lab[]>;
    get(id: string): Promise<Lab | undefined>;
    create(lab: Lab): Promise<Lab>;
    /** Read-modify-write with optimistic concurrency; retries on conflicting writes. */
    update(id: string, mutate: (lab: Lab) => void): Promise<Lab>;
  };
  seats: {
    listByLab(labId: string): Promise<Seat[]>;
    get(labId: string, id: string): Promise<Seat | undefined>;
    create(seat: Seat): Promise<Seat>;
    update(labId: string, id: string, mutate: (seat: Seat) => void): Promise<Seat>;
    findByCode(code: string): Promise<Seat | undefined>;
  };
  jobs: {
    create(job: Job): Promise<Job>;
    get(labId: string, id: string): Promise<Job | undefined>;
    listByLab(labId: string, limit?: number): Promise<Job[]>;
    /** Queued or running jobs across all labs, oldest first. */
    listActive(): Promise<Job[]>;
    update(labId: string, id: string, mutate: (job: Job) => void): Promise<Job>;
  };
  events: {
    add(event: LabEvent): Promise<void>;
    listByLab(labId: string, limit?: number): Promise<LabEvent[]>;
  };
  activity: {
    listByLab(labId: string): Promise<SeatActivity[]>;
    put(doc: SeatActivity): Promise<void>;
  };
  settings: {
    get<T extends { id: string }>(id: string): Promise<T | undefined>;
    put<T extends { id: string }>(doc: T): Promise<void>;
    /** Single-writer lease for the job worker; returns true while this owner holds it. */
    acquireLease(name: string, owner: string, ttlMs: number): Promise<boolean>;
  };
}

/** Shared retry loop for optimistic concurrency (etag) updates. */
export async function withRetries<T>(attempt: () => Promise<T>, isConflict: (e: unknown) => boolean, tries = 6): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await attempt();
    } catch (e) {
      if (!isConflict(e)) throw e;
      last = e;
      await new Promise((r) => setTimeout(r, 25 * (i + 1) + Math.random() * 50));
    }
  }
  throw last;
}
