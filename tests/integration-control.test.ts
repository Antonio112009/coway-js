/**
 * Integration tests — Control commands against the real Coway IoCare API.
 *
 * ⚠️  These tests SEND REAL COMMANDS to your purifier.
 *     They attempt to restore original state afterward.
 *
 * Requires COWAY_USERNAME and COWAY_PASSWORD in .anton/test-app/.env
 * Run only with COWAY_LIVE_TESTS=1 and a dedicated test account.
 *
 * Run:  npx vitest run tests/integration-control.test.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { CowayClient } from "../src/client.js";
import { LightMode } from "../src/constants.js";
import type { CowayPurifier, PurifierDevice } from "../src/index.js";

// ---------------------------------------------------------------------------
// Load credentials from .anton/test-app/.env
// ---------------------------------------------------------------------------
function loadEnv(): { username: string; password: string } | null {
  const root = path.resolve(import.meta.dirname ?? __dirname, "..");
  const candidates = [
    path.join(root, ".env"),
    path.join(root, ".anton/test-app/.env"),
  ];
  const envPath = candidates.find((p) => fs.existsSync(p));
  if (!envPath) return null;

  const lines = fs.readFileSync(envPath, "utf-8").split("\n");
  const vars: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    vars[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }

  const username = vars.COWAY_USERNAME;
  const password = vars.COWAY_PASSWORD;
  if (
    !username ||
    !password ||
    username === "your-email@example.com" ||
    password === "your-password"
  ) {
    return null;
  }
  return { username, password };
}

const creds = process.env.COWAY_LIVE_TESTS === "1" ? loadEnv() : null;
const HAS_CREDENTIALS = creds !== null;

/** Small delay between control commands to avoid hammering the API. */
const COMMAND_DELAY = 2000;
function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Control integration tests — skipped automatically without credentials
// ---------------------------------------------------------------------------
describe.skipIf(!HAS_CREDENTIALS)("Integration: Control commands", () => {
  let client: CowayClient;
  let device: PurifierDevice;
  let originalState: CowayPurifier;

  beforeAll(async () => {
    client = new CowayClient(creds?.username ?? "", creds?.password ?? "", {
      skipPasswordChange: true,
    });

    // Login and get the first purifier
    const data = await client.devices.refresh();
    const ids = Object.keys(data.purifiers);
    expect(ids.length).toBeGreaterThan(0);

    const firstId = ids[0];
    originalState = data.purifiers[firstId];
    device = client.devices.forState(originalState);

    expect(device.attributes.deviceId).toBeTruthy();
    expect(device.attributes.placeId).toBeTruthy();
  }, 120_000);

  afterAll(async () => {
    // Best-effort restore of original state
    try {
      if (originalState.isOn === true) {
        await device.setPower(true);
        await delay(COMMAND_DELAY);

        // Restore mode
        if (originalState.autoMode) {
          await device.setMode("auto");
        } else if (originalState.nightMode) {
          await device.setMode("night");
        } else if (originalState.fanSpeed !== null) {
          const speed = Math.min(Math.max(originalState.fanSpeed, 1), 3) as 1 | 2 | 3;
          await device.setSpeed(speed);
        }
        await delay(COMMAND_DELAY);

        // Restore light
        if (device.capabilities.lightModes.length > 2 && originalState.lightMode !== null) {
          const mode = device.capabilities.lightModes.find(m => Number(m) === originalState.lightMode);
          if (mode) await device.setLightMode(mode);
        } else if (originalState.lightOn !== null) {
          await device.setLight(originalState.lightOn);
        }
      } else if (originalState.isOn === false) {
        await device.setPower(false);
      }
    } catch {
      // Swallow errors during cleanup — don't mask test failures
    }

    await client?.close();
  }, 60_000);

  // -----------------------------------------------------------------------
  // Power
  // -----------------------------------------------------------------------
  describe("Power", () => {
    it("should turn the purifier ON", async () => {
      await expect(
        device.setPower(true),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should turn the purifier OFF", async () => {
      await expect(
        device.setPower(false),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should turn it back ON for remaining tests", async () => {
      await expect(
        device.setPower(true),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);
  });

  // -----------------------------------------------------------------------
  // Modes
  // -----------------------------------------------------------------------
  describe("Modes", () => {
    it("should set auto mode", async () => {
      await expect(
        device.setMode("auto"),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set night mode", async (ctx) => {
      if (!device.capabilities.modes.includes("night")) ctx.skip();
      await expect(
        device.setMode("night"),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should switch back to auto mode", async () => {
      await expect(
        device.setMode("auto"),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);
  });

  // -----------------------------------------------------------------------
  // Fan speed
  // -----------------------------------------------------------------------
  describe("Fan speed", () => {
    it("should set fan speed to 1", async () => {
      await expect(
        device.setSpeed(1),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set fan speed to 2", async () => {
      await expect(
        device.setSpeed(2),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set fan speed to 3", async () => {
      await expect(
        device.setSpeed(3),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should reject invalid fan speed", async () => {
      await expect(
        // @ts-expect-error testing invalid input
        device.setSpeed(5),
      ).rejects.toThrow("Invalid fan speed");
    });
  });

  // -----------------------------------------------------------------------
  // Light
  // -----------------------------------------------------------------------
  describe("Light", () => {
    it("should turn light on", async () => {
      await expect(
        device.setLight(true),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should turn light off", async () => {
      await expect(
        device.setLight(false),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set light mode ON", async (ctx) => {
      if (device.capabilities.lightModes.length <= 2) ctx.skip();
      await expect(
        device.setLightMode(LightMode.ON),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set light mode OFF", async (ctx) => {
      if (device.capabilities.lightModes.length <= 2) ctx.skip();
      await expect(
        device.setLightMode(LightMode.OFF),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);
  });

  // -----------------------------------------------------------------------
  // Timer
  // -----------------------------------------------------------------------
  describe("Timer", () => {
    it("should set timer to 60 minutes", async () => {
      await expect(
        device.setTimer(60),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should cancel timer", async () => {
      await expect(
        device.setTimer(0),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);
  });

  // -----------------------------------------------------------------------
  // Smart sensitivity
  // -----------------------------------------------------------------------
  describe("Smart mode sensitivity", () => {
    it("should set sensitivity to Sensitive (1)", async () => {
      await expect(
        device.setSensitivity(1),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set sensitivity to Moderate (2)", async () => {
      await expect(
        device.setSensitivity(2),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should set sensitivity to Insensitive (3)", async () => {
      await expect(
        device.setSensitivity(3),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);
  });

  // -----------------------------------------------------------------------
  // Button lock
  // -----------------------------------------------------------------------
  describe("Button lock", () => {
    it("should enable button lock", async () => {
      await expect(
        device.setButtonLock(true),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);

    it("should disable button lock", async () => {
      await expect(
        device.setButtonLock(false),
      ).resolves.not.toThrow();
      await delay(COMMAND_DELAY);
    }, 30_000);
  });

  // -----------------------------------------------------------------------
  // Verify state changed — re-fetch after commands
  // -----------------------------------------------------------------------
  describe("State verification", () => {
    it("re-fetched data should reflect a powered-on purifier", async () => {
      // Ensure it's on and in auto mode for verification
      await device.setPower(true);
      await delay(COMMAND_DELAY);
      await device.setMode("auto");
      await delay(COMMAND_DELAY * 2); // Extra wait for state to propagate

      const data = await client.devices.refresh();
      const deviceId = device.attributes.deviceId;
      expect(deviceId).toBeTruthy();

      const purifier = data.purifiers[deviceId as string];
      expect(purifier).toBeDefined();
      expect(purifier.isOn).toBe(true);
    }, 120_000);
  });
});
