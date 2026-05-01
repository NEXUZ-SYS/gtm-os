"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Square } from "lucide-react";
import { LinkedInLoginModal } from "@/components/linkedin-login-modal";
import { stepConfig, defaultStepConfig } from "@/lib/agent/step-config";
import { createClient } from "@/lib/supabase/client";
import type { LogEntry } from "@/lib/agent/run-logger";

interface AgentFeedProps {
  /**
   * Run id returned by `/api/prospect` etc. (HTTP `202 { runId }`). When null,
   * the feed sits idle waiting for the parent to start a run.
   */
  runId: string | null;
  isRunning: boolean;
  initialLog?: LogEntry[];
  onComplete: () => void;
  /** Optional pre-cancel hook (UI-only, e.g. local cleanup). */
  onCancel?: () => void;
}

const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled", "interrupted"]);

export function AgentFeed({ runId, isRunning, initialLog = [], onComplete, onCancel }: AgentFeedProps) {
  const [entries, setEntries] = useState<LogEntry[]>(initialLog);
  const [showLoginModal, setShowLoginModal] = useState(false);
  // Track the log length we've already rendered so we can compute the diff
  // from each Realtime payload without re-rendering historical entries.
  const lastLengthRef = useRef(initialLog.length);

  const handleCancel = useCallback(async () => {
    if (!runId) return;
    onCancel?.();
    try {
      await fetch(`/api/runs/${runId}/cancel`, { method: "POST" });
    } catch {
      // Server-side state still owns the source of truth; if cancel fails the
      // pipeline will eventually finalize on its own.
    }
  }, [runId, onCancel]);

  useEffect(() => {
    if (!runId) {
      setEntries([]);
      lastLengthRef.current = 0;
      return;
    }

    // Reset for new run
    setEntries(initialLog);
    lastLengthRef.current = initialLog.length;
    setShowLoginModal(false);

    let cancelled = false;
    const supabase = createClient();

    const applySnapshot = (snapshot: { log?: LogEntry[] | null; status?: string | null }) => {
      const log = snapshot.log ?? [];
      if (log.length > lastLengthRef.current) {
        const fresh = log.slice(lastLengthRef.current);
        lastLengthRef.current = log.length;
        setEntries((prev) => [...prev, ...fresh]);
        if (fresh.some((l) => l.step === "linkedin_auth_required")) {
          setShowLoginModal(true);
        }
      }
      if (snapshot.status && TERMINAL_STATUSES.has(snapshot.status)) {
        onComplete();
      }
    };

    const channel = supabase
      .channel(`run:${runId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "agent_runs", filter: `id=eq.${runId}` },
        (payload) => {
          const next = payload.new as { log?: LogEntry[]; status?: string };
          applySnapshot(next);
        },
      )
      .subscribe();

    // Backfill any UPDATEs that landed between POST returning {runId} and
    // this subscription becoming active.
    void supabase
      .from("agent_runs")
      .select("log, status")
      .eq("id", runId)
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        applySnapshot(data as { log?: LogEntry[] | null; status?: string | null });
      });

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
    // initialLog is treated as a per-runId baseline; intentionally not in deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, onComplete]);

  return (
    <Card className="rounded-xl shadow-sm border-slate-200">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Progresso do Agente</CardTitle>
        {isRunning && runId && (
          <Button variant="destructive" size="sm" onClick={handleCancel}>
            <Square className="mr-2 h-3 w-3 fill-current" />
            Cancelar
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[600px]">
          {entries.length === 0 ? (
            isRunning ? (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />
                Iniciando busca...
              </div>
            ) : (
              <p className="text-sm text-slate-400">Aguardando inicio...</p>
            )
          ) : (
            <div className="space-y-2">
              {entries.map((entry, i) => {
                const config = stepConfig[entry.step] ?? defaultStepConfig;
                const Icon = config.icon;
                return (
                  <div key={i} className="flex items-start gap-3 text-sm">
                    <div className={`flex items-center justify-center w-7 h-7 rounded-full ${config.bg} shrink-0`}>
                      <Icon className={`w-3.5 h-3.5 ${config.text}`} />
                    </div>
                    <div>
                      <p className="text-slate-700 whitespace-pre-line">{entry.message}</p>
                      <p className="text-xs text-slate-400">
                        {new Date(entry.timestamp).toLocaleTimeString("pt-BR")}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </CardContent>
      <LinkedInLoginModal
        open={showLoginModal}
        onOpenChange={setShowLoginModal}
        onSuccess={() => setShowLoginModal(false)}
      />
    </Card>
  );
}
