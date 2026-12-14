import { afterEach, expect, it, vi } from "vitest";
import { CowayError, LightMode } from "../src/index.js";
import { DeviceCollection } from "../src/devices/collection.js";
import { CowayControlClient } from "../src/devices/control.js";
import { sampleDevice } from "./fixtures.js";

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup(model = "250S", code = "S1000") {
  const api = new CowayControlClient({ username: "", password: "" });
  const provider = vi.fn(async () => "token");
  api.useTokenProvider(provider);
  const dev = { ...sampleDevice(), productModel: model, modelCode: model };
  vi.spyOn(api, "inventory").mockResolvedValue([{ dev, metadata: null }]);
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ code }));
  const [device] = await new DeviceCollection(api).list();
  return { device, fetch, provider, api };
}

it("fails before any network call for missing identifiers", async () => {
  const { api, device, fetch } = await setup();
  await expect(api.sendControl({ ...device.attributes, deviceId: null }, "0001", "1", "power"))
    .rejects.toThrow(/required/);
  expect(fetch).not.toHaveBeenCalled();
});

it("rejects unsuccessful command codes even on HTTP 200", async () => {
  const { device } = await setup("250S", "F1014");
  await expect(device.setPower(true)).rejects.toThrow("F1014");
});

it("shares provider calls without password fallback", async () => {
  const { device, provider, fetch } = await setup();
  await Promise.all([device.setPower(true), device.setPower(false)]);
  expect(provider).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ authorization: "Bearer token" });
});

it("encodes commands and targets the selected device", async () => {
  const { device, fetch } = await setup();
  await device.setPower(true);
  await device.setMode("rapid");
  await device.setSpeed(2);
  await device.setTimer(120);
  await device.setSensitivity(3);
  await device.setButtonLock(false);
  await device.setLight(true);
  await device.setLightMode(LightMode.AQI_OFF);
  await device.setPrefilterCycle(3);
  expect(fetch.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).attributes))
    .toEqual([{ "0001": "1" }, { "0002": "5" }, { "0003": "2" }, { "0008": "120" },
      { "000A": "3" }, { "0024": "0" }, { "0007": "0" }, { "0007": "1" }, { "0001": "168" }]);
  expect(fetch.mock.calls[0][0]).toContain("place-001/devices/ABC123/control-status");
  expect(fetch.mock.calls.at(-1)?.[0]).toContain("place-001/devices/ABC123/control-param");
});

it("supports eco and basic light encoding on 1512 models", async () => {
  const { device, fetch } = await setup("AP-1512HHS");
  await device.setMode("eco");
  await device.setLight(true);
  expect(fetch.mock.calls[0][1]?.body).toContain('"0002":"6"');
  expect(fetch.mock.calls[1][1]?.body).toContain('"0007":"2"');
  await expect(device.setMode("night")).rejects.toThrow(CowayError);
  await expect(device.setLightMode(LightMode.ON)).rejects.toThrow(CowayError);
});

it("rejects invalid JS inputs and unsupported modes before sending", async () => {
  const { device, fetch } = await setup();
  await expect(device.setLightMode(LightMode.HALF_OFF)).rejects.toThrow(CowayError);
  await expect(device.setMode("eco")).rejects.toThrow(CowayError);
  await expect(device.setSpeed("2" as never)).rejects.toThrow(CowayError);
  await expect(device.setPower("false" as never)).rejects.toThrow(CowayError);
  await expect(device.setButtonLock(1 as never)).rejects.toThrow(CowayError);
  await expect(device.setTimer(20 as never)).rejects.toThrow(CowayError);
  await expect(device.setSensitivity(4 as never)).rejects.toThrow(CowayError);
  await expect(device.setPrefilterCycle("3" as never)).rejects.toThrow(CowayError);
  expect(fetch).not.toHaveBeenCalled();
});
