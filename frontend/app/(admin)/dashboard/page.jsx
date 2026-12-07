"use client";

import { useRouter } from "next/navigation";
import Dashboard from "@/components/admin/Dashboard";
import { TABS, useAdmin } from "@/components/admin/adminContext";

export default function DashboardPage() {
  const { users, records, vouchers } = useAdmin();
  const router = useRouter();
  const go = (id) => {
    const t = TABS.find((x) => x.id === id);
    if (t) router.push(t.path);
  };
  return <Dashboard users={users} spins={records} coupons={vouchers} onGo={go} />;
}
