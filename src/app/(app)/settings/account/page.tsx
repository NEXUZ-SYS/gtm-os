import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { AccountClient } from "./client";

export default async function AccountPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const metaFullName = (user.user_metadata?.full_name as string | undefined)?.trim();
  const fallbackName = metaFullName || user.email?.split("@")[0] || "Usuário";

  // ignoreDuplicates: true → INSERT ... ON CONFLICT DO NOTHING.
  // Existing rows are NEVER overwritten. DO NOT change this without redesigning
  // the lazy-create contract — it would clobber user-edited names.
  await supabase
    .from("user_profiles")
    .upsert(
      { user_id: user.id, full_name: fallbackName },
      { onConflict: "user_id", ignoreDuplicates: true }
    );

  const { data: profile } = await supabase
    .from("user_profiles")
    .select("full_name, role")
    .eq("user_id", user.id)
    .single();

  const display = profile ?? { full_name: fallbackName, role: null };
  const avatarUrl = (user.user_metadata?.avatar_url as string | undefined) ?? null;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Conta</h1>
      <AccountClient
        email={user.email ?? ""}
        profile={display}
        avatarUrl={avatarUrl}
      />
    </div>
  );
}
