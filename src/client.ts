import type { MaintenanceInfo } from "./account/maintenance.js";
/** TypeScript API for Coway IoCare Purifiers. */

import { DeviceCollection } from "./devices/collection.js";
import { CowayControlClient } from "./devices/control.js";

export interface CowayClientOptions {
  timeout?: number;
  skipPasswordChange?: boolean;
}

/** Account lifecycle and a collection sharing one authenticated session. */
export class CowayClient {
  readonly #api: CowayControlClient;
  readonly devices: DeviceCollection;

  constructor(username: string, password: string, options: CowayClientOptions = {}) {
    this.#api = new CowayControlClient({ ...options, username, password });
    this.devices = new DeviceCollection(this.#api);
  }

  static fromTokenProvider(provider: () => Promise<string>, timeout?: number): CowayClient {
    const client = new CowayClient("", "", timeout === undefined ? {} : { timeout });
    client.#api.useTokenProvider(provider);
    return client;
  }

  login(): Promise<void> {
    return this.#api.login();
  }

  checkMaintenance(): Promise<MaintenanceInfo | null> {
    return this.#api.maintenanceNotice();
  }

  close(): Promise<void> {
    return this.#api.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}
