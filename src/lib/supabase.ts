import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
let client: SupabaseClient | undefined;

// Account routes only, after hydration.
export function browserClient() {
  if (!url || !key || typeof window === "undefined") return null;
  return (client ??= createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
    },
  }));
}

export async function loadWorkspace(
  db: SupabaseClient,
  userId: string,
  signal: AbortSignal,
  email: string,
) {
  // An admin can also see other memberships. Always constrain by verified UID.
  const result = await db
    .from("institute_memberships")
    .select("institute_id,role")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("institute_id")
    .abortSignal(signal)
    .throwOnError();
  const memberships = result.data;
  if (!memberships.length) return null;
  const [profile, institutes] = await Promise.all([
    db
      .from("profiles")
      .select("display_name")
      .eq("id", userId)
      .abortSignal(signal)
      .maybeSingle()
      .throwOnError(),
    db
      .from("institutes")
      .select("id,name")
      .in(
        "id",
        memberships.map((m) => m.institute_id),
      )
      .abortSignal(signal)
      .throwOnError(),
  ]);
  const offices = memberships.flatMap((m) => {
    const institute = institutes.data.find((i) => i.id === m.institute_id);
    if (!institute || !["admin", "accountant"].includes(m.role)) return [];
    return [
      {
        id: String(institute.id),
        name: String(institute.name),
        admin: m.role === "admin",
      },
    ];
  });
  if (!profile.data || !offices.length) return null;
  return { userId, email, name: String(profile.data.display_name), offices };
}
export type Workspace = NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;

// Recovery and reauthentication must never replace the workspace session.
export function temporaryAuth() {
  if (!url || !key || typeof window === "undefined") return null;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: "mfd-temporary-" + crypto.randomUUID(),
    },
  }).auth;
}
