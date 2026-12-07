"use client";

import Templates from "@/components/admin/Templates";
import { useAdmin } from "@/components/admin/adminContext";

export default function TemplatesPage() {
  const { templates, wa, settings, createTemplate, updateTemplate, deleteTemplate } = useAdmin();
  return (
    <Templates
      templates={templates}
      rewardTemplateName={wa.waTemplateName}
      brandName={settings.brandName}
      onCreate={createTemplate}
      onUpdate={updateTemplate}
      onDelete={deleteTemplate}
    />
  );
}
