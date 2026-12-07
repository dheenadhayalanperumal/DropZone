"use client";

import Branding from "@/components/admin/Branding";
import { useAdmin } from "@/components/admin/adminContext";

export default function BrandingPage() {
  const { settings, patchSettings, saveBranding, savingBrand, savedBrand, uploadImage, error } = useAdmin();
  return (
    <Branding
      settings={settings}
      onChange={patchSettings}
      onSave={saveBranding}
      onUpload={uploadImage}
      saving={savingBrand}
      saved={savedBrand}
      saveError={error}
    />
  );
}
