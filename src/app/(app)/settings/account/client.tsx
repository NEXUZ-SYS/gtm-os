"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { createClient } from "@/lib/supabase/client";
import { updateProfile, updateEmail, updatePassword } from "./actions";

interface Profile {
  full_name: string;
  role: string | null;
}

export function AccountClient({
  email,
  profile,
  avatarUrl,
}: {
  email: string;
  profile: Profile;
  avatarUrl: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();

  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailChangedDialogOpen, setEmailChangedDialogOpen] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordChangedDialogOpen, setPasswordChangedDialogOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const initial = (profile.full_name || email || "U").charAt(0).toUpperCase();

  async function handleProfileSubmit(formData: FormData) {
    setProfileError(null);
    setProfileSaving(true);
    try {
      await updateProfile(formData);
      toast({ title: "Perfil salvo." });
      router.refresh();
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "Erro ao salvar perfil");
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleEmailSubmit(formData: FormData) {
    setEmailError(null);
    setEmailSaving(true);
    try {
      await updateEmail(formData);
      // Same security-driven logout pattern as password change.
      // Email change requires confirmation from both addresses (Secure
      // email change), and signing the user out limits damage if a
      // session was hijacked.
      setEmailSaving(false);
      setEmailChangedDialogOpen(true);
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : "Erro ao alterar email");
      setEmailSaving(false);
    }
  }

  async function handleEmailChangedAck() {
    setSigningOut(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login?email_changed=1");
  }

  async function handlePasswordSubmit(formData: FormData) {
    setPasswordError(null);
    setPasswordSaving(true);
    try {
      await updatePassword(formData);
      // Surface a confirmation dialog before signing out — the user
      // explicitly acknowledges the forced logout. Sign out + redirect
      // happen in handlePasswordChangedAck.
      setPasswordSaving(false);
      setPasswordChangedDialogOpen(true);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "Erro ao alterar senha");
      setPasswordSaving(false);
    }
  }

  async function handlePasswordChangedAck() {
    setSigningOut(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login?password_changed=1");
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle>Perfil</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-6">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt="Avatar"
                className="h-16 w-16 rounded-full object-cover"
              />
            ) : (
              <div className="h-16 w-16 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-2xl font-semibold">
                {initial}
              </div>
            )}
            <form action={handleProfileSubmit} className="flex-1 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="full_name">Nome</Label>
                <Input
                  id="full_name"
                  name="full_name"
                  defaultValue={profile.full_name}
                  maxLength={100}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="role">Cargo</Label>
                <Input
                  id="role"
                  name="role"
                  defaultValue={profile.role ?? ""}
                  maxLength={100}
                  placeholder="Ex.: Head of Sales"
                />
              </div>
              {profileError && (
                <p className="text-sm text-red-600">{profileError}</p>
              )}
              <Button type="submit" disabled={profileSaving}>
                {profileSaving ? "Salvando..." : "Salvar"}
              </Button>
            </form>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Email</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={handleEmailSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Email atual</Label>
              <Input value={email} readOnly disabled />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new_email">Novo email</Label>
              <Input
                id="new_email"
                name="new_email"
                type="email"
                required
              />
              <p className="text-xs text-slate-500">
                Você receberá um link de confirmação no novo email. O email atual continua válido até a confirmação.
              </p>
            </div>
            {emailError && (
              <p className="text-sm text-red-600">{emailError}</p>
            )}
            <Button type="submit" disabled={emailSaving}>
              {emailSaving ? "Enviando..." : "Alterar email"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Senha</CardTitle>
        </CardHeader>
        <CardContent>
          <form id="password-form" action={handlePasswordSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="current_password">Senha atual</Label>
              <Input
                id="current_password"
                name="current_password"
                type="password"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new_password">Nova senha</Label>
              <Input
                id="new_password"
                name="new_password"
                type="password"
                minLength={8}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm_password">Confirmar nova senha</Label>
              <Input
                id="confirm_password"
                name="confirm_password"
                type="password"
                minLength={8}
                required
              />
            </div>
            {passwordError && (
              <p className="text-sm text-red-600">{passwordError}</p>
            )}
            <Button type="submit" disabled={passwordSaving}>
              {passwordSaving ? "Alterando..." : "Alterar senha"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Dialog
        open={passwordChangedDialogOpen}
        onOpenChange={(open) => {
          // Block dismissing the dialog by clicking outside or pressing Esc
          // — the user must acknowledge the logout explicitly.
          if (!open && !signingOut) return;
          setPasswordChangedDialogOpen(open);
        }}
      >
        <DialogContent
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Senha alterada</DialogTitle>
            <DialogDescription>
              Sua senha foi alterada com sucesso. Por segurança, vamos encerrar sua sessão. Faça login novamente para continuar.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={handlePasswordChangedAck} disabled={signingOut}>
              {signingOut ? "Saindo..." : "OK"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={emailChangedDialogOpen}
        onOpenChange={(open) => {
          if (!open && !signingOut) return;
          setEmailChangedDialogOpen(open);
        }}
      >
        <DialogContent
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Alteração de email solicitada</DialogTitle>
            <DialogDescription className="sr-only">
              Solicitação registrada. Confirme pelo email novo e faça login novamente após a confirmação.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-sm text-slate-700">
            <p>Sua solicitação de alteração de email foi registrada.</p>
            <p>
              Você vai receber um <strong>email de confirmação no endereço novo</strong>. Clique no link para concluir a troca.
            </p>
            <p className="border-t border-slate-200 pt-3 text-xs text-slate-500">
              Por segurança, vamos encerrar sua sessão. Faça login novamente após a confirmação para continuar.
            </p>
          </div>

          <DialogFooter>
            <Button onClick={handleEmailChangedAck} disabled={signingOut}>
              {signingOut ? "Saindo..." : "OK"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
