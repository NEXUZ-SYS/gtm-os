"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  userProfileSchema,
  emailChangeSchema,
  passwordChangeSchema,
} from "@/lib/validations/schemas";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sessão expirada — faça login novamente");
  return { supabase, user };
}

export async function updateProfile(formData: FormData) {
  const parsed = userProfileSchema.safeParse({
    full_name: formData.get("full_name"),
    role: formData.get("role"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Dados inválidos");
  }

  const { supabase, user } = await requireUser();
  const { error } = await supabase.from("user_profiles").upsert(
    {
      user_id: user.id,
      full_name: parsed.data.full_name,
      role: parsed.data.role || null,
    },
    { onConflict: "user_id" }
  );
  if (error) throw new Error(error.message);

  revalidatePath("/settings/account");
  return { ok: true };
}

export async function updateEmail(formData: FormData) {
  const parsed = emailChangeSchema.safeParse({
    new_email: formData.get("new_email"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Email inválido");
  }

  const { supabase, user } = await requireUser();
  if (parsed.data.new_email === user.email) {
    throw new Error("Use um email diferente do atual");
  }

  const { error } = await supabase.auth.updateUser({
    email: parsed.data.new_email,
  });
  if (error) {
    console.error("[updateEmail] supabase error:", error.message);
    throw new Error("Não foi possível alterar o email. Verifique e tente novamente.");
  }

  revalidatePath("/settings/account");
  return { ok: true };
}

export async function updatePassword(formData: FormData) {
  const parsed = passwordChangeSchema.safeParse({
    new_password: formData.get("new_password"),
    confirm_password: formData.get("confirm_password"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Senha inválida");
  }

  const { supabase } = await requireUser();
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.new_password,
  });
  if (error) throw new Error(error.message);

  revalidatePath("/settings/account");
  return { ok: true };
}
