"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import Records from "@/components/admin/Records";
import { useAdmin } from "@/components/admin/adminContext";

const toMs = (s) => (s ? new Date(String(s).replace(" ", "T") + "Z").getTime() : null);

export default function UsersPage() {
  const { users, records, refreshRecords, updateIssueStatus } = useAdmin();
  const router = useRouter();

  // Shape users the way the ported Records table expects (oldest first).
  const rows = useMemo(() => {
    const last = {};
    for (const r of records) last[r.userId] = r; // records are oldest → newest
    return [...users]
      .map((u) => ({
        id: u.id,
        name: u.name || "Unnamed",
        mobile: u.mobile || String(u.identifier || "").replace(/\D/g, "").slice(-10),
        createdAt: toMs(u.created_at),
        spinCount: Number(u.opens ?? 0),
        lastSpin: last[u.id] || null,
        marketingOptIn: Boolean(Number(u.marketing_opt_in)),
      }))
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }, [users, records]);

  return (
    <Records
      users={rows}
      spins={records}
      onRefresh={refreshRecords}
      onUpdateStatus={updateIssueStatus}
      onOpenUser={(id) => router.push(`/users/detail?id=${id}`)}
    />
  );
}
