import { afterEach, describe, expect, it, vi } from "vitest";

import { CowayClient } from "../src/client.js";
import type { DeviceAttributes } from "../src/devices/models.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("control validation", () => {
  it("fails before any network call when required device identifiers are missing", async () => {
    const client = new CowayClient("user@example.com", "s3cret");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("fetch should not be called"));
    const invalidDeviceAttr: DeviceAttributes = {
      deviceId: null,
      model: null,
      modelCode: null,
      code: null,
      name: "Living Room",
      productName: null,
      placeId: "place-001",
    };

    await expect(client.asyncSetPower(invalidDeviceAttr, true)).rejects.toThrow(
      /DeviceAttributes\.deviceId and DeviceAttributes\.placeId are required/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

it("rejects unsuccessful command codes even on HTTP 200", async () => {
  const client = CowayClient.fromTokenProvider(async () => "token");
  vi.spyOn(client, "asyncControlPurifier").mockResolvedValue({ code: "F1014" });
  await expect(client.asyncSetPower({} as DeviceAttributes, true)).rejects.toThrow("F1014");
});

it("shares provider calls without password fallback", async () => {
  const provider = vi.fn(async () => "token");
  const client = CowayClient.fromTokenProvider(provider);
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ code: "S1000" }));
  const device = { placeId: "1", deviceId: "one" } as DeviceAttributes;
  await Promise.all([client.asyncSetPower(device, true), client.asyncSetPower(device, false)]);
  expect(provider).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ authorization: "Bearer token" });
});
