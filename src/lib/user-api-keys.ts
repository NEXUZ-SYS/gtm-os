import { createClient } from "@/lib/supabase/server";
import { decrypt } from "@/lib/encryption";

export async function getUserApiKey(
  userId: string,
  service: string
): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("api_keys")
    .select("encrypted_key")
    .eq("user_id", userId)
    .eq("service", service)
    .single();

  if (!data) return null;

  try {
    return decrypt(data.encrypted_key);
  } catch {
    return null;
  }
}
