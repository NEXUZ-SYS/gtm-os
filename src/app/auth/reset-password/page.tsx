"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { resetPasswordSchema } from "@/lib/validations/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Gem } from "lucide-react";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState<"loading" | "ok" | "invalid">("loading");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // KNOWN GAP (tracked as follow-up): a normal logged-in session reaching
  // this page directly will be treated the same as a recovery session.
  // Properly differentiating the two requires either (a) implicit-flow hash
  // tokens (incompatible with our PKCE callback) or (b) a server-issued
  // marker cookie set during recovery exchange. Mirrors the same "trust
  // session" choice taken for the password card on /settings/account.
  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      setReady(data.user ? "ok" : "invalid");
    });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = resetPasswordSchema.safeParse({
      new_password: newPassword,
      confirm_password: confirmPassword,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Senha inválida");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { error: updateErr } = await supabase.auth.updateUser({
      password: parsed.data.new_password,
    });
    if (updateErr) {
      setError(updateErr.message);
      setLoading(false);
      return;
    }
    await supabase.auth.signOut();
    router.push("/login?reset=1");
  }

  return (
    <div className="bg-slate-50 min-h-screen flex items-center justify-center">
      <Card className="max-w-sm w-full rounded-xl shadow-sm border border-slate-200 p-8">
        <CardContent className="p-0">
          <div className="flex flex-col items-center mb-8">
            <Gem className="w-10 h-10 text-indigo-500 mb-3" />
            <h1 className="text-xl font-bold text-slate-900">Definir nova senha</h1>
          </div>

          {ready === "loading" && (
            <p className="text-center text-sm text-slate-500">Validando link...</p>
          )}

          {ready === "invalid" && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Link inválido ou expirado.
              </p>
              <Link
                href="/auth/forgot-password"
                className="block text-center text-sm text-indigo-600 hover:underline font-medium"
              >
                Solicitar novo link
              </Link>
            </div>
          )}

          {ready === "ok" && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new_password">Nova senha</Label>
                <Input
                  id="new_password"
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm_password">Confirmar nova senha</Label>
                <Input
                  id="confirm_password"
                  type="password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
              {error && <p className="text-sm text-red-500">{error}</p>}
              <Button
                type="submit"
                className="bg-indigo-600 hover:bg-indigo-700 text-white w-full"
                disabled={loading}
              >
                {loading ? "Salvando..." : "Definir nova senha"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
