"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Linkedin, Search, Flame, Loader2, HelpCircle } from "lucide-react";
import { saveApiKey, deleteApiKey } from "./actions";

interface ApiKeyStatus {
  configured: boolean;
  lastChars: string;
}

export function IntegrationsClient({
  initialSerperStatus,
  initialFirecrawlStatus,
}: {
  initialSerperStatus: ApiKeyStatus;
  initialFirecrawlStatus: ApiKeyStatus;
}) {
  const router = useRouter();
  const [linkedinConnected, setLinkedinConnected] = useState(false);
  const [linkedinLoading, setLinkedinLoading] = useState(false);
  const [linkedinPolling, setLinkedinPolling] = useState(false);
  const [linkedinChecked, setLinkedinChecked] = useState(false);
  const [serperSaving, setSerperSaving] = useState(false);
  const [firecrawlSaving, setFirecrawlSaving] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const checkLinkedinStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/linkedin/status");
      if (res.ok) {
        const data = await res.json();
        setLinkedinConnected(data.connected);
        return data.connected;
      }
    } catch {
      // ignore
    }
    return false;
  }, []);

  // Check LinkedIn status on mount
  useEffect(() => {
    checkLinkedinStatus().then(() => setLinkedinChecked(true));
  }, [checkLinkedinStatus]);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  async function handleLinkedinConnect() {
    setLinkedinLoading(true);
    try {
      const res = await fetch("/api/linkedin/login", { method: "POST" });
      if (!res.ok) {
        setLinkedinLoading(false);
        return;
      }

      // Start polling
      setLinkedinPolling(true);
      setLinkedinLoading(false);

      pollingRef.current = setInterval(async () => {
        const connected = await checkLinkedinStatus();
        if (connected) {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setLinkedinPolling(false);
        }
      }, 3000);
    } catch {
      setLinkedinLoading(false);
    }
  }

  async function handleSerperSave(formData: FormData) {
    setSerperSaving(true);
    try {
      await saveApiKey(formData);
      router.refresh();
    } finally {
      setSerperSaving(false);
    }
  }

  async function handleSerperDelete() {
    await deleteApiKey("serper");
    router.refresh();
  }

  async function handleFirecrawlSave(formData: FormData) {
    setFirecrawlSaving(true);
    try {
      await saveApiKey(formData);
      router.refresh();
    } finally {
      setFirecrawlSaving(false);
    }
  }

  async function handleFirecrawlDelete() {
    await deleteApiKey("firecrawl");
    router.refresh();
  }

  const [tutorialOpen, setTutorialOpen] = useState<
    "linkedin" | "serper" | "firecrawl" | null
  >(null);

  return (
    <div className="space-y-4">
      {/* LinkedIn Card */}
      <Card className="rounded-xl shadow-sm border-slate-200 p-8">
        <CardContent className="p-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100">
                <Linkedin className="h-5 w-5 text-blue-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  LinkedIn
                </h2>
                <p className="text-sm text-slate-500">
                  Navegador persistente para scraping
                </p>
                <button
                  type="button"
                  onClick={() => setTutorialOpen("linkedin")}
                  className="flex items-center gap-1 text-xs text-indigo-600 hover:underline mt-0.5"
                >
                  <HelpCircle className="h-3 w-3" />
                  Como configurar?
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {linkedinChecked && (
                <Badge
                  className={
                    linkedinConnected
                      ? "bg-green-100 text-green-700 border-green-200"
                      : "bg-red-100 text-red-700 border-red-200"
                  }
                >
                  {linkedinConnected ? "Conectado" : "Desconectado"}
                </Badge>
              )}
              {linkedinPolling ? (
                <Button disabled variant="outline" size="sm">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Aguardando login...
                </Button>
              ) : (
                <Button
                  onClick={handleLinkedinConnect}
                  disabled={linkedinLoading}
                  variant="outline"
                  size="sm"
                >
                  {linkedinLoading && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {linkedinConnected ? "Reconectar" : "Conectar LinkedIn"}
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Serper Card */}
      <Card className="rounded-xl shadow-sm border-slate-200 p-8">
        <CardContent className="p-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100">
                <Search className="h-5 w-5 text-amber-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Serper (Google Search)
                </h2>
                <p className="text-sm text-slate-500">
                  API de busca para prospecção
                </p>
                <button
                  type="button"
                  onClick={() => setTutorialOpen("serper")}
                  className="flex items-center gap-1 text-xs text-indigo-600 hover:underline mt-0.5"
                >
                  <HelpCircle className="h-3 w-3" />
                  Como configurar?
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Badge
                className={
                  initialSerperStatus.configured
                    ? "bg-green-100 text-green-700 border-green-200"
                    : "bg-red-100 text-red-700 border-red-200"
                }
              >
                {initialSerperStatus.configured
                  ? "Configurado"
                  : "Não configurado"}
              </Badge>
            </div>
          </div>

          <div className="mt-4">
            {initialSerperStatus.configured ? (
              <div className="flex items-center gap-3">
                <span className="text-sm text-slate-600 font-mono">
                  ••••••{initialSerperStatus.lastChars}
                </span>
                <Button
                  onClick={handleSerperDelete}
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-700 hover:bg-red-50"
                >
                  Remover
                </Button>
              </div>
            ) : (
              <form action={handleSerperSave} className="flex items-center gap-3">
                <input type="hidden" name="service" value="serper" />
                <Input
                  name="key"
                  type="password"
                  placeholder="Cole sua API key do Serper"
                  required
                  className="max-w-sm"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={serperSaving}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {serperSaving && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  Salvar
                </Button>
              </form>
            )}
          </div>
        </CardContent>
      </Card>
      {/* Firecrawl Card */}
      <Card className="rounded-xl shadow-sm border-slate-200 p-8">
        <CardContent className="p-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-100">
                <Flame className="h-5 w-5 text-orange-600" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Firecrawl
                </h2>
                <p className="text-sm text-slate-500">
                  Scraping de sites para enriquecimento de empresas
                </p>
                <button
                  type="button"
                  onClick={() => setTutorialOpen("firecrawl")}
                  className="flex items-center gap-1 text-xs text-indigo-600 hover:underline mt-0.5"
                >
                  <HelpCircle className="h-3 w-3" />
                  Como configurar?
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Badge
                className={
                  initialFirecrawlStatus.configured
                    ? "bg-green-100 text-green-700 border-green-200"
                    : "bg-red-100 text-red-700 border-red-200"
                }
              >
                {initialFirecrawlStatus.configured
                  ? "Configurado"
                  : "Não configurado"}
              </Badge>
            </div>
          </div>

          <div className="mt-4">
            {initialFirecrawlStatus.configured ? (
              <div className="flex items-center gap-3">
                <span className="text-sm text-slate-600 font-mono">
                  ••••••{initialFirecrawlStatus.lastChars}
                </span>
                <Button
                  onClick={handleFirecrawlDelete}
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-700 hover:bg-red-50"
                >
                  Remover
                </Button>
              </div>
            ) : (
              <form action={handleFirecrawlSave} className="flex items-center gap-3">
                <input type="hidden" name="service" value="firecrawl" />
                <Input
                  name="key"
                  type="password"
                  placeholder="Cole sua API key do Firecrawl"
                  required
                  className="max-w-sm"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={firecrawlSaving}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {firecrawlSaving && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  Salvar
                </Button>
              </form>
            )}
          </div>
        </CardContent>
      </Card>
      {/* Tutorial Modal */}
      <Dialog
        open={tutorialOpen !== null}
        onOpenChange={(open) => !open && setTutorialOpen(null)}
      >
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {tutorialOpen === "linkedin" && "Como configurar o LinkedIn"}
              {tutorialOpen === "serper" && "Como configurar o Serper"}
              {tutorialOpen === "firecrawl" && "Como configurar o Firecrawl"}
            </DialogTitle>
          </DialogHeader>

          {tutorialOpen === "linkedin" && (
            <div className="space-y-4 text-sm text-slate-700">
              <p className="font-medium text-slate-900">
                O LinkedIn usa um navegador persistente para scraping de perfis.
              </p>
              <div className="space-y-3">
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    1
                  </span>
                  <p>
                    Clique em <strong>&quot;Conectar LinkedIn&quot;</strong> no card acima.
                    Um navegador Chromium será aberto automaticamente.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    2
                  </span>
                  <p>
                    Faça login normalmente no LinkedIn com seu email e senha.
                    Complete a verificação em duas etapas se solicitado.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    3
                  </span>
                  <p>
                    Após o login, o status mudará para{" "}
                    <Badge className="bg-green-100 text-green-700 border-green-200 text-xs">
                      Conectado
                    </Badge>
                    . Sua sessão será salva e reutilizada automaticamente.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    4
                  </span>
                  <p>
                    Se a sessão expirar durante a prospecção, um aviso aparecerá
                    pedindo para reconectar.
                  </p>
                </div>
              </div>
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                <strong>Limite:</strong> O LinkedIn permite ~50 scrapes/dia e ~30
                buscas/dia. O sistema controla isso automaticamente.
              </div>
            </div>
          )}

          {tutorialOpen === "serper" && (
            <div className="space-y-4 text-sm text-slate-700">
              <p className="font-medium text-slate-900">
                O Serper fornece resultados do Google Search via API para
                encontrar empresas e profissionais.
              </p>
              <div className="space-y-3">
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    1
                  </span>
                  <p>
                    Acesse{" "}
                    <a
                      href="https://serper.dev"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 underline"
                    >
                      serper.dev
                    </a>{" "}
                    e crie uma conta gratuita.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    2
                  </span>
                  <p>
                    No dashboard do Serper, vá em <strong>API Key</strong>. Sua
                    chave estará visível na página principal.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    3
                  </span>
                  <p>
                    Copie a API key e cole no campo acima. Clique{" "}
                    <strong>&quot;Salvar&quot;</strong>.
                  </p>
                </div>
              </div>
              <div className="rounded-lg bg-green-50 border border-green-200 p-3 text-xs text-green-800">
                <strong>Plano gratuito:</strong> 2.500 buscas/mês, sem precisar
                de cartão de crédito.
              </div>
            </div>
          )}

          {tutorialOpen === "firecrawl" && (
            <div className="space-y-4 text-sm text-slate-700">
              <p className="font-medium text-slate-900">
                O Firecrawl converte sites em texto limpo para análise de
                empresas (descrição, setor, tecnologias, etc).
              </p>
              <div className="space-y-3">
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    1
                  </span>
                  <p>
                    Acesse{" "}
                    <a
                      href="https://www.firecrawl.dev"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 underline"
                    >
                      firecrawl.dev
                    </a>{" "}
                    e crie uma conta.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    2
                  </span>
                  <p>
                    No dashboard, vá em{" "}
                    <strong>API Keys</strong> no menu lateral esquerdo.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    3
                  </span>
                  <p>
                    Clique em <strong>&quot;Create API Key&quot;</strong>, dê um nome
                    (ex: &quot;GTM OS&quot;) e copie a chave gerada.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                    4
                  </span>
                  <p>
                    Cole a API key no campo acima e clique{" "}
                    <strong>&quot;Salvar&quot;</strong>.
                  </p>
                </div>
              </div>
              <div className="rounded-lg bg-green-50 border border-green-200 p-3 text-xs text-green-800">
                <strong>Plano gratuito:</strong> 500 páginas/mês para começar.
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
