"use client";

import Promotions from "@/components/admin/Promotions";
import { useAdmin } from "@/components/admin/adminContext";

export default function PromotionsPage() {
  const { templates, settings, wa } = useAdmin();
  return <Promotions templates={templates} brandName={settings.brandName} waEnabled={wa.waEnabled} />;
}
