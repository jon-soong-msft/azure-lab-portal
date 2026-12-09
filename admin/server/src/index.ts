import { readFileSync } from 'node:fs';
import { DefaultAzureCredential } from '@azure/identity';
import { createApp } from './app';
import { createAzureCloud } from './cloud/azure';
import { createFakeCloud } from './cloud/fake';
import { loadConfig, readVersion } from './config';
import { SEED_TEMPLATE, SEED_TEMPLATE_ID } from './domain/templates';
import type { Deps } from './jobs/common';
import { JobEngine } from './jobs/engine';
import { runReconciler, runScheduler } from './jobs/scheduler';
import { refreshAllCosts } from './services/costs';
import { createCosmosStore } from './store/cosmos';
import { createMemoryStore } from './store/memory';

const config = loadConfig();
const version = readVersion();
const credential = new DefaultAzureCredential({ managedIdentityClientId: config.managedIdentityClientId });
const store = config.storeMode === 'cosmos' ? createCosmosStore({ endpoint: config.cosmosEndpoint, database: config.cosmosDatabase, credential }) : createMemoryStore();
const cloud = config.cloudMode === 'azure' ? createAzureCloud(config, credential) : createFakeCloud({ deploymentMs: 4000 }).cloud;

let labTemplate: unknown = {};
try {
  labTemplate = JSON.parse(readFileSync(config.labTemplatePath, 'utf8'));
} catch {
  console.warn(`Lab template not found at ${config.labTemplatePath}; provisioning will fail until it is built (npm run build:template).`);
}

const deps: Deps = { store, cloud, config, labTemplate, now: () => new Date() };

// Warm the VM SKU cache so the first pre-flight check in the new-lab wizard is quick.
if (config.cloudMode === 'azure') cloud.vmSkuAvailability(config.location, []).catch(() => undefined);

// First run: give instructors a ready-made template to start from.
if (!(await store.templates.get(SEED_TEMPLATE_ID))) {
  await store.templates.create(SEED_TEMPLATE_ID, SEED_TEMPLATE, 'system').catch(() => undefined);
}

const app = createApp(deps, { version });
const server = app.listen(config.port, () => {
  console.log(`Lab backoffice ${version} listening on :${config.port} (auth ${config.authMode}, store ${config.storeMode}, cloud ${config.cloudMode})`);
});

let engine: JobEngine | undefined;
if (config.workerEnabled) {
  engine = new JobEngine(deps, { pollMs: config.workerPollMs, maxConcurrent: 2 });
  engine.start();
  const every = (ms: number, name: string, fn: () => Promise<void>) =>
    setInterval(() => fn().catch((e) => console.error(`${name} failed:`, (e as Error).message)), ms);
  every(config.schedulerIntervalMs, 'Scheduler', () => runScheduler(deps));
  every(config.reconcileIntervalMs, 'Reconciler', () => runReconciler(deps));
  // Estimates are cheap to recompute (Cost Management actuals stay cached for an hour), so keep the overview current.
  every(10 * 60_000, 'Cost refresh', () => refreshAllCosts(deps));
  setTimeout(() => refreshAllCosts(deps).catch((e) => console.error('Cost refresh failed:', (e as Error).message)), 30_000);
}

// During a rollout the old revision gets SIGTERM: stop taking jobs so the new revision (with any template fixes) runs
// them. The worker lease then expires and the new revision resumes interrupted jobs from their last completed step.
const shutdown = (signal: string) => {
  console.log(`${signal} received: no new jobs will start`);
  engine?.stop();
  server.close();
  setTimeout(() => process.exit(0), 5_000).unref();
};
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
