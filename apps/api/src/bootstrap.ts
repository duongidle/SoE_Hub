import { createDb, type DbHandle } from "@soe/db";
import type { Logger } from "pino";
import { createAuthKit, type AuthKit } from "./auth";
import { installQueryGuard } from "./auth/query-guard";
import { loadConfig, type Config } from "./config";
import { OperationExecutor } from "./core/executor";
import { bindAutomationExecutor, bindSheetConfig } from "./modules/automation";
import type { EventRegistry } from "./core/events";
import type { Registry } from "./core/registry";
import { createLogger } from "./logger";
import { setFoldLogger } from "./modules/metrics/folds";
import { buildRegistry } from "./modules";
import { configurePush } from "./modules/notification/push";
import { createStorage, type StorageDriver } from "./storage";

export interface Container {
  config: Config;
  logger: Logger;
  db: DbHandle;
  storage: StorageDriver;
  registry: Registry;
  events: EventRegistry;
  executor: OperationExecutor;
  auth: AuthKit;
}

/** Wires config, database, storage, registry and executor. Shared by the api and the worker. */
export function createContainer(overrides: Partial<Config> = {}, role = "api"): Container {
  const config = { ...loadConfig(), ...overrides };
  const logger = createLogger(config, role);
  setFoldLogger(logger);
  configurePush(config, logger);
  const db = createDb(config.DATABASE_URL, { max: config.DB_POOL_MAX, applicationName: `soe-${role}` });
  if (config.queryGuard) installQueryGuard(db.pool);
  const storage = createStorage(config);
  const auth = createAuthKit(config, db.db);
  const { registry, events } = buildRegistry({ config, storage });
  const executor = new OperationExecutor({
    db: db.db,
    registry,
    events,
    authorizer: auth.authorizer,
    principals: auth.principals,
    logger,
    validateOutput: !config.isProduction,
  });
  bindAutomationExecutor(executor, config.APP_ENV);
  bindSheetConfig(config);
  return { config, logger, db, storage, registry, events, executor, auth };
}
