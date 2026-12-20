"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { campo } from "./ui";

export function FiltroCarteira({ busca, meus }: { busca: string; meus: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(busca);

  useEffect(() => {
    if (q === busca) return;
    const id = setTimeout(() => {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (meus) p.set("meus", "1");
      router.replace(`${pathname}${p.size ? `?${p}` : ""}`);
    }, 300);
    return () => clearTimeout(id);
  }, [q, busca, meus, pathname, router]);

  function alternarMeus() {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (!meus) p.set("meus", "1");
    router.replace(`${pathname}${p.size ? `?${p}` : ""}`);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/35" />
        <input className={campo("pl-9")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar empresa por nome, código ou CNPJ" />
      </div>
      <button
        type="button"
        onClick={alternarMeus}
        className={cn(
          "h-9 cursor-pointer rounded-lg border px-3 text-sm font-medium",
          meus ? "border-brand bg-brand-soft text-brand" : "border-border bg-surface text-foreground/70 hover:bg-surface-muted",
        )}
      >
        Só os meus
      </button>
    </div>
  );
}
