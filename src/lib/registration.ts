// This public build switch controls presentation only. Auth and SQL enforce access.
export const registrationEnabled =
  process.env.NEXT_PUBLIC_REGISTRATION_ENABLED === "true" &&
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  ) &&
  /^sb_publishable_[\w-]+$/.test(
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
  );
