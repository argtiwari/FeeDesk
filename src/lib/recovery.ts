import { createClient } from "@supabase/supabase-js";

export type RecoveryLink = { code: string } | { token_hash: string };

export function readRecoveryLink(url: URL): RecoveryLink | null {
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const code = query.get("code");
  const hash = fragment.get("token_hash");
  // Accept exactly one supported credential. No redirects, errors or mixed flows.
  if (code && query.size === 1 && !url.hash && /^[\w-]{1,512}$/.test(code))
    return { code };
  if (hash && fragment.size === 1 && !url.search && /^[\w-]{1,512}$/.test(hash))
    return { token_hash: hash };
  return null;
}

export function recoveryClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || typeof window === "undefined" || !crypto.subtle)
    return null;
  // Random client key isolates SDK broadcasts. Only the SDK's fixed PKCE
  // verifier crosses tabs. Its session, user and flow slots stay in memory.
  const storageKey = "mfd-reset-" + crypto.randomUUID();
  const verifierKey = storageKey + "-code-verifier";
  const pendingKey = "mfd-reset-pkce:" + new URL(url).host;
  const memory = new Map<string, string>();
  const { auth } = createClient(url, key, {
    auth: {
      storageKey,
      flowType: "pkce",
      detectSessionInUrl: false,
      autoRefreshToken: false,
      persistSession: true,
      storage: {
        getItem: (name) => memory.get(name) ?? null,
        setItem(name, value) {
          if (name === verifierKey) {
            localStorage.setItem(
              pendingKey,
              JSON.stringify({ value, expires: Date.now() + 3600000 }),
            );
          }
          memory.set(name, value);
        },
        removeItem(name) {
          if (name === verifierKey && memory.has(name)) {
            const pending = localStorage.getItem(pendingKey);
            if (pending && JSON.parse(pending).value === memory.get(name))
              localStorage.removeItem(pendingKey);
          }
          memory.delete(name);
        },
      },
    },
  });
  return {
    auth,
    async verify(link: RecoveryLink) {
      if ("token_hash" in link) {
        const result = await auth.verifyOtp({
          type: "recovery",
          token_hash: link.token_hash,
        });
        if (result.error || !result.data.session) throw Error();
        try {
          localStorage.removeItem(pendingKey);
        } catch {
          /* hash recovery needs no browser storage */
        }
        return;
      }
      const pending = localStorage.getItem(pendingKey);
      if (!pending) throw Error();
      localStorage.removeItem(pendingKey);
      const { value, expires } = JSON.parse(pending);
      if (
        !Number.isFinite(expires) ||
        expires <= Date.now() ||
        typeof value !== "string"
      )
        throw Error();
      memory.set(verifierKey, value);
      const { data, error } = await auth.exchangeCodeForSession(link.code);
      if (
        error ||
        !data.session ||
        !("redirectType" in data) ||
        data.redirectType !== "recovery"
      )
        throw Error();
    },
  };
}
