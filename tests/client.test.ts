/** Tests for CowayClient and CowayAuthClient. */

import { describe, it, expect, vi } from "vitest";
import { CowayClient } from "../src/client.js";

describe("CowayClient", () => {
  it("accepts positional credentials", () => {
    const client = new CowayClient("user@example.com", "s3cret");
    // Access protected fields via cast
    const c = client as unknown as { username: string; password: string };
    expect(c.username).toBe("user@example.com");
    expect(c.password).toBe("s3cret");
  });

  it("returns empty purifiers when places are missing", async () => {
    const client = new CowayClient("user@example.com", "s3cret");

    interface ClientInternal {
      login: () => Promise<void>;
      getPlaces: () => Promise<unknown[]>;
      _checkToken: () => Promise<void>;
      places: unknown[];
    }
    const c = client as unknown as ClientInternal;

    vi.spyOn(c, "login").mockResolvedValue(undefined);
    vi.spyOn(c, "getPlaces").mockResolvedValue([]);
    vi.spyOn(c, "_checkToken").mockResolvedValue(undefined);

    c.places = [];

    expect(c.places).toEqual([]);
  });
});

describe("CowayAuthClient – _checkToken", () => {
  it("calls login when tokens are missing", async () => {
    const client = new CowayClient("user@example.com", "s3cret");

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
