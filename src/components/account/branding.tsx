import { useEffect, useState } from "react";
import { browserClient } from "@/lib/supabase";
import { Upload } from "lucide-react";
import Image from "next/image";

function usePreview(file: Blob | null) {
  const [view, show] = useState<{ file: Blob; url: string }>();
  useEffect(() => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => show({ file, url: String(reader.result) });
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file]);
  return file && view?.file === file ? view.url : null;
}

export function useLogo(id: string) {
  const [record, set] = useState<{ id: string; file: Blob | null }>();
  const file = record?.id === id ? record.file : null;
  const url = usePreview(file);
  useEffect(() => {
    let active = true;
    const bucket = browserClient()!.storage.from("institute-logos");
    void bucket.download(id + "/logo.png").then(({ data }) => {
      if (active) set({ id, file: data });
    });
    return () => {
      active = false;
    };
  }, [id]);
  return {
    url,
    loaded: record?.id === id,
    save: async (next: Blob | null) => {
      const { error } = await browserClient()!.functions.invoke(
        "institute-logo?tenant=" + encodeURIComponent(id),
        next
          ? { body: next, headers: { "Content-Type": "image/png" } }
          : { method: "DELETE" },
      );
      if (error) throw error;
      set({ id, file: next });
    },
  };
}

export function Logo({ name, url }: { name: string; url: string | null }) {
  return url ? (
    <Image
      className="org-logo"
      unoptimized
      width={44}
      height={44}
      src={url}
      alt="Institute logo"
    />
  ) : (
    <span aria-hidden className="org-logo">
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => Array.from(w)[0])
        .join("")
        .toUpperCase()}
    </span>
  );
}

async function normalize(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 2097152
  )
    throw Error();
  const prefix = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const bytes = String.fromCharCode(...prefix);
  if (!(
    (file.type === "image/png" && bytes.startsWith("\x89PNG\r\n\x1a\n")) ||
    (file.type === "image/jpeg" && bytes.startsWith("\xff\xd8\xff")) ||
    (file.type === "image/webp" &&
      bytes.startsWith("RIFF") &&
      bytes.slice(8) === "WEBP")
  ))
    throw Error();
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw Error();
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/png"),
    );
  } finally {
    bitmap.close();
  }
}

export default function Branding({
  name,
  admin,
  logo,
  mark,
}: {
  name: string;
  admin: boolean;
  logo: ReturnType<typeof useLogo>;
  mark: (v: boolean) => void;
}) {
  const [draft, set] = useState<Blob | null | undefined>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [message, say] = useState("");
  const url = usePreview(draft ?? null);
  function select(value: Blob | null | undefined) {
    set(value);
    mark(value !== undefined);
    fail("");
    say("");
  }
  async function save() {
    if (busy || draft === undefined) return;
    wait(true);
    try {
      await logo.save(draft);
      select(undefined);
      say(draft ? "Logo saved." : "Logo removed.");
    } catch {
      fail(
        "Couldn’t confirm the logo update. Refresh to check its status before retrying.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="branding">
      <Logo url={draft === undefined ? logo.url : url} name={name} />
      <strong>{name}</strong>
      {admin ? (
        <>
          <p>
            Choose a JPG, PNG or WebP up to 2 MB. We’ll fit it within 512 × 512
            pixels.
          </p>
          <fieldset disabled={busy || !logo.loaded}>
            <label className="upload">
              <Upload size={18} />
              {logo.url ? "Replace logo" : "Choose logo"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  wait(true);
                  say("");
                  try {
                    select(await normalize(file));
                  } catch {
                    fail("Choose a valid JPG, PNG or WebP up to 2 MB.");
                  } finally {
                    wait(false);
                  }
                }}
              />
            </label>
            {logo.url && draft !== null && (
              <button
                className="danger"
                type="button"
                onClick={() => select(null)}
              >
                Remove logo
              </button>
            )}
            {draft !== undefined && (
              <div className="prefs-actions">
                <button
                  className="secondary-action"
                  onClick={() => select(undefined)}
                >
                  Cancel
                </button>
                <button className="primary-action" onClick={save}>
                  {busy ? "Saving…" : draft ? "Save logo" : "Confirm removal"}
                </button>
              </div>
            )}
          </fieldset>
        </>
      ) : (
        <p>Only an institute admin can change the logo.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <p role="status">{message}</p>
    </div>
  );
}
