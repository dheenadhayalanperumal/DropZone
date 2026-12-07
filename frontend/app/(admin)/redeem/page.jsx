"use client";

import RedeemCoupon from "@/components/admin/RedeemCoupon";
import { useAdmin } from "@/components/admin/adminContext";

export default function RedeemPage() {
  const { records, refreshRecords } = useAdmin();
  // Redeemed history lists coupons by their reward-issue id.
  const spins = records.filter((r) => r.isWin).map((r) => ({ ...r, id: r.issueId }));
  return <RedeemCoupon spins={spins} onChanged={refreshRecords} />;
}
