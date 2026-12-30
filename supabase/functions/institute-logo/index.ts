// Edge runtime only. No privileged credentials in the static application.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (r: Request) => Promise<Response>): void;
};
const limit = 2 * 1024 * 1024;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
};
function response(status: number) {
  return new Response(JSON.stringify({ ok: status === 200 }), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function bounded(stream: ReadableStream<Uint8Array>, max: number) {
  const reader = stream.getReader();
  const result = new Uint8Array(max);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return result.slice(0, offset);
    if (offset + value.length > max) {
      await reader.cancel();
      throw Error();
    }
    result.set(value, offset);
    offset += value.length;
  }
}

// Accept only non-interlaced, 8-bit RGB/RGBA canvas output. Strip ancillary chunks.
// Enforce both compressed and inflated bounds before writing to private Storage.
export async function checkedPng(stream: ReadableStream<Uint8Array>) {
  const bytes = await bounded(stream, limit);
  const view = new DataView(bytes.buffer);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a)
    throw Error();
  const chunks = [bytes.slice(0, 8)];
  const pixels: Uint8Array<ArrayBuffer>[] = [];
  let stride = 0,
    rows = 0;
  for (let pos = 8; pos < bytes.length;) {
    const size = view.getUint32(pos);
    const end = pos + 12 + size;
    if (end > bytes.length || chunks.length > 512) throw Error();
    const kind = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    let crc = -1;
    for (let i = pos + 4; i < end - 4; i++) {
      crc ^= bytes[i];
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    if (~crc >>> 0 !== view.getUint32(end - 4)) throw Error();
    if (pos === 8) {
      const width = view.getUint32(16);
      rows = view.getUint32(20);
      if (
        kind !== "IHDR" ||
        size !== 13 ||
        !width ||
        !rows ||
        width > 512 ||
        rows > 512 ||
        bytes[24] !== 8 ||
        ![2, 6].includes(bytes[25]) ||
        bytes[26] ||
        bytes[27] ||
        bytes[28]
      )
        throw Error();
      stride = 1 + width * (bytes[25] === 6 ? 4 : 3);
    } else if (kind === "IDAT") pixels.push(bytes.slice(pos + 8, end - 4));
    else if (kind === "IEND") {
      if (size || end !== bytes.length || !pixels.length) throw Error();
      const raw = await bounded(
        new Blob(pixels)
          .stream()
          .pipeThrough(new DecompressionStream("deflate")),
        stride * rows,
      );
      if (raw.length !== stride * rows) throw Error();
      for (let i = 0; i < raw.length; i += stride)
        if (raw[i] > 4) throw Error();
      return new Blob([...chunks, bytes.slice(pos, end)], {
        type: "image/png",
      });
    } else if (bytes[pos + 4] & 32) {
      pos = end;
      continue;
    } else throw Error();
    chunks.push(bytes.slice(pos, end));
    pos = end;
  }
  throw Error();
}

export async function handle(
  req: Request,
  env: (key: string) => string | undefined,
) {
  if (req.method === "OPTIONS") return response(200);
  const tenant = new URL(req.url).searchParams.get("tenant");
  const authorization = req.headers.get("authorization");
  if (
    !authorization?.startsWith("Bearer ") ||
    !tenant ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(tenant)
  )
    return response(403);
  const upload = req.method === "POST";
  if (!upload && req.method !== "DELETE") return response(405);
  const url = env("SUPABASE_URL"),
    apikey = env("SUPABASE_ANON_KEY"),
    secret = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !apikey || !secret) return response(503);
  try {
    let body: Blob | undefined;
    if (upload) {
      if (
        !req.body ||
        req.headers.get("content-type") !== "image/png" ||
        Number(req.headers.get("content-length")) > limit
      )
        return response(400);
    }
    const allowed = async () => {
      const auth = await fetch(url + "/rest/v1/rpc/logo_admin_id", {
        method: "POST",
        headers: { apikey, authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ tenant }),
      });
      const id = auth.ok ? await auth.json() : null;
      return typeof id === "string" && /^[a-f0-9-]{36}$/.test(id) ? id : null;
    };
    const actor = await allowed();
    if (!actor) return response(403);
    if (upload) {
      try {
        body = await checkedPng(req.body!);
      } catch {
        return response(400);
      }
      if ((await allowed()) !== actor) return response(403);
    }
    const bucket = url + "/storage/v1/object/institute-logos";
    const path = tenant + "/logo.png";
    const result = await fetch(upload ? bucket + "/" + path : bucket, {
      method: req.method,
      headers: {
        apikey: secret,
        authorization: "Bearer " + secret,
        "Content-Type": upload ? "image/png" : "application/json",
        ...(upload ? { "x-upsert": "true" } : {}),
        "cache-control": "max-age=0",
      },
      body: body ?? JSON.stringify({ prefixes: [path] }),
    });
    if (!result.ok) return response(502);
    const audit = await fetch(url + "/rest/v1/rpc/record_logo_change", {
      method: "POST",
      headers: {
        apikey: secret,
        authorization: "Bearer " + secret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tenant, actor, uploaded: upload }),
    });
    return response(audit.ok ? 200 : 502);
  } catch {
    return response(502);
  }
}
if (typeof Deno !== "undefined")
  Deno.serve((r) => handle(r, (key) => Deno.env.get(key)));
