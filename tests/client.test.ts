/** Tests for CowayClient and CowayAuthClient. */

import { describe, it, expect, vi } from "vitest";
import { CowayAuthClient } from "../src/account/auth.js";
import { CowayClient } from "../src/client.js";

describe("CowayClient", () => {
  it("keeps credentials and legacy operations off the public client", () => {
    const client = new CowayClient("user@example.com", "s3cret");
    expect(JSON.stringify(client)).not.toContain("s3cret");
    expect(Object.getOwnPropertyNames(CowayClient.prototype).sort()).toEqual(
      ["checkMaintenance", "close", "constructor", "login"],
    );
    expect(client.devices.list).toBeTypeOf("function");
  });

  it("discovers with a provider and ignores unidentified devices", async () => {
    const client = CowayClient.fromTokenProvider(async () => "bearer");
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ data: { memberInfo: { countryCode: "US" } } }))
      .mockResolvedValueOnce(Response.json({ data: { content: [{ placeId: 7, deviceCnt: 2 }] } }))
      .mockResolvedValueOnce(Response.json({ data: { content: [
        { categoryName: "청정기", deviceSerial: 123, dvcNick: "Room" },
        { categoryName: "청정기" },
      ] } }))
      .mockResolvedValueOnce(Response.json({ data: { deviceInfos: [{ barcode: "123", prodName: "IconS" }] } }));
    try {
      const devices = await client.devices.list();
      expect(devices).toHaveLength(1);
      expect(devices[0].attributes).toMatchObject({ placeId: "7", deviceId: "123" });
      expect(devices[0].capabilities.lightModes).toContain("3");
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      fetch.mockRestore();
    }
  });
});

describe("CowayAuthClient – _checkToken", () => {
  it("calls login when tokens are missing", async () => {
    const client = new CowayAuthClient({ username: "test", password: "test" });

    interface ClientInternal {
      login: () => Promise<void>;
      _checkToken: () => Promise<void>;
    }
    const c = client as unknown as ClientInternal;

    const loginSpy = vi.spyOn(c, "login").mockResolvedValue(undefined);

    await c._checkToken();

    expect(loginSpy).toHaveBeenCalled();
  });
});

it("shares an in-flight sign-in and parses a Coway login form", async () => {
  const client = new CowayClient("test", "test");
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response('<form id="kc-form-login" action="https://example.test/sign-in"></form>'))
    .mockResolvedValueOnce(Object.defineProperty(new Response(""), "url", {
      value: "https://example.test/redirect?state=ok&code=sample&session=1",
    }))
    .mockResolvedValueOnce(Response.json({ data: { accessToken: "a", refreshToken: "r", expiresIn: 7200 } }))
    .mockResolvedValueOnce(Response.json({ data: { memberInfo: { countryCode: "US" } } }))
    .mockResolvedValueOnce(Response.json({ data: { content: [{ placeId: 1, deviceCnt: 1 }] } }));
  try {
    await Promise.all([client.login(), client.login()]);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(fetch.mock.calls[1][0]).toBe("https://example.test/sign-in");
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body)).authCode).toBe("sample");
  } finally {
    fetch.mockRestore();
  }
});

it("shares the maintenance cache across requests", async () => {
  const client = CowayClient.fromTokenProvider(async () => "token");
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ data: { content: [] } }));
  try {
    expect(await client.checkMaintenance()).toBeNull();
    expect(await client.checkMaintenance()).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    fetch.mockRestore();
  }
});
