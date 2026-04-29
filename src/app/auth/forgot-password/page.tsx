"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { forgotPasswordSchema } from "@/lib/validations/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Gem } from "lucide-react";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Email inválido");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const origin = window.location.origin;
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      parsed.data.email,
      { redirectTo: `${origin}/auth/callback?next=/auth/reset-password` }
    );
    // Log errors server-side / browser console for diagnostics, but always
    // show the generic success UI to avoid email enumeration. Rate limits,
    // SMTP failures and other ops-relevant signals only show up here.
    if (resetError) {
      console.error("[forgot-password] supabase error:", resetError.message, resetError);
    }
    setSubmitted(true);
    setLoading(false);
  }

  return (
    <div className="bg-slate-50 min-h-screen flex items-center justify-center">
      <Card className="max-w-sm w-full rounded-xl shadow-sm border border-slate-200 p-8">
        <CardContent className="p-0">
          <div className="flex flex-col items-center mb-8">
            <Gem className="w-10 h-10 text-indigo-500 mb-3" />
            <h1 className="text-xl font-bold text-slate-900">Recuperar senha</h1>
          </div>

          {submitted ? (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Se existir uma conta para este email, enviamos um link de recuperação. Verifique sua caixa de entrada.
              </p>
              <Link
                href="/login"
                className="block text-center text-sm text-indigo-600 hover:underline font-medium"
              >
                Voltar ao login
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              {error && <p className="text-sm text-red-500">{error}</p>}
              <Button
                type="submit"
                className="bg-indigo-600 hover:bg-indigo-700 text-white w-full"
                disabled={loading}
              >
                {loading ? "Enviando..." : "Enviar link"}
              </Button>
              <Link
                href="/login"
                className="block text-center text-sm text-slate-500 hover:text-slate-800"
              >
                Voltar ao login
              </Link>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
