"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface Props {
  userId: string;
  collapsed?: boolean;
}

export function ActiveRunsBadge({ userId, collapsed }: Props) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;

    fetch("/api/runs/active")
      .then((r) => (r.ok ? r.json() : []))
      .then((data: { id: string }[]) => {
        if (!cancelled) setCount(data.length);
      })
      .catch(() => {
        // silent: badge simply stays at 0
      });

    const supabase = createClient();
    const channel = supabase
      .channel(`active-runs-badge:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "agent_runs",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if ((payload.new as { status?: string }).status === "running") {
            setCount((c) => c + 1);
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "agent_runs",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const oldStatus = (payload.old as { status?: string }).status;
          const newStatus = (payload.new as { status?: string }).status;
          if (oldStatus === "running" && newStatus !== "running") {
            setCount((c) => Math.max(0, c - 1));
          } else if (oldStatus !== "running" && newStatus === "running") {
            setCount((c) => c + 1);
          }
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [userId]);

  if (count === 0) return null;

  if (collapsed) {
    return (
      <div
        className="flex justify-center py-1"
        title={`${count} run${count > 1 ? "s" : ""} ativa${count > 1 ? "s" : ""}`}
      >
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500" />
      </div>
    );
  }

  return (
    <a
      href="/runs"
      className={cn(
        "mt-1 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium",
        "text-blue-400 transition-colors hover:bg-slate-800 hover:text-blue-300"
      )}
    >
      <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-blue-500" />
      <span className="truncate">
        {count} run{count > 1 ? "s" : ""} ativa{count > 1 ? "s" : ""}
      </span>
    </a>
  );
}
