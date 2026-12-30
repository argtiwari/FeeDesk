import { afterEach, expect, it, vi } from "vitest";
import { handle, checkedPng } from "../../supabase/functions/institute-logo";
import { deflateSync } from "node:zlib";
import { crc32 } from "node:zlib";

function chunk(type: string, data = Buffer.alloc(0)) {
  const part = Buffer.alloc(data.length + 12);
  part.writeUInt32BE(data.length);
  part.write(type, 4);
  data.copy(part, 8);
  part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4);
  return part;
}
function png(width = 1, raw = 5) {
  const header = Buffer.from("00000001000000010806000000", "hex");
  header.writeUInt32BE(width);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(raw))),
    chunk("IEND"),
  ]);
}
const tenant = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const request = (body: Buffer) =>
  new Request("https://fixture.invalid/?tenant=" + tenant, {
    method: "POST",
    headers: { authorization: "Bearer simulated", "Content-Type": "image/png" },
    body: new Uint8Array(body),
  });
afterEach(() => {
  vi.unstubAllGlobals();
});
it("validates compressed PNG data, dimensions and file bounds on the server", async () => {
  const valid = png();
  expect((await checkedPng(request(valid).body!)).size).toBe(valid.length);
  for (const payload of [
    Buffer.from("<svg/>"),
    Buffer.alloc(2097153),
    png(513),
    png(1, 1000),
    valid.subarray(0, -2),
  ]) {
    await expect(checkedPng(request(payload).body!)).rejects.toThrow();
  }
});
it("keeps untrusted writes out of storage and rechecks access before replacement", async () => {
  const fetch = vi
    .fn()
    .mockImplementation(() => Promise.resolve(Response.json(false)));
  vi.stubGlobal("fetch", fetch);
  const env = (key: string) =>
    key === "SUPABASE_URL" ? "https://fixture.invalid" : "mock";
  expect((await handle(request(png()), env)).status).toBe(403);
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValueOnce(Response.json(tenant));
  expect((await handle(request(png()), env)).status).toBe(403);
  expect(fetch).toHaveBeenCalledTimes(3);
  fetch
    .mockResolvedValueOnce(Response.json(tenant))
    .mockResolvedValueOnce(Response.json(tenant))
    .mockResolvedValueOnce(Response.json({}));
  expect((await handle(request(png()), env)).status).toBe(200);
  expect(fetch.mock.calls.at(-1)?.[0]).toMatch(/record_logo_change$/);
  expect(fetch.mock.calls.at(-2)?.[0]).toBe(
    "https://fixture.invalid/storage/v1/object/institute-logos/" +
      tenant +
      "/logo.png",
  );
});

it("deletes only the authorized logo and reports an unconfirmed audit", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(tenant))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", fetch);
  const result = await handle(
    new Request("https://fixture.invalid/?tenant=" + tenant, {
      method: "DELETE",
      headers: { authorization: "Bearer simulated" },
    }),
    (key) => (key === "SUPABASE_URL" ? "https://fixture.invalid" : "mock"),
  );
  expect(result.status).toBe(502);
  expect(fetch).toHaveBeenCalledTimes(3);
  const [url, init] = fetch.mock.calls[1];
  expect(url).toBe("https://fixture.invalid/storage/v1/object/institute-logos");
  expect(init.method).toBe("DELETE");
  expect(init.headers).not.toHaveProperty("x-upsert");
  expect(JSON.parse(init.body)).toEqual({ prefixes: [tenant + "/logo.png"] });
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    tenant,
    actor: tenant,
    uploaded: false,
  });
});
