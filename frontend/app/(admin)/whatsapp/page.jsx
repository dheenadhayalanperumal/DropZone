"use client";

import WhatsApp from "@/components/admin/WhatsApp";
import { useAdmin } from "@/components/admin/adminContext";

export default function WhatsAppPage() {
  const { wa, patchWa, saveWhatsApp, savingWa, savedWa, templates } = useAdmin();
  return (
    <WhatsApp settings={wa} templates={templates} onChange={patchWa} onSave={saveWhatsApp} saving={savingWa} saved={savedWa} />
  );
}
