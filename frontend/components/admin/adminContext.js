"use client";

import { createContext, useContext } from "react";

// Shared admin data + actions, provided by AdminLayout and consumed by each
// menu's page. Lets data load once and survive client-side navigation.
export const AdminContext = createContext(null);

export const useAdmin = () => {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used within the admin layout.");
  return ctx;
};

// Single source of truth for the admin menus and their routes.
export const TABS = [
  { id: "dashboard", label: "Dashboard", path: "/dashboard" },
  { id: "branding", label: "Branding", path: "/branding" },
  { id: "campaigns", label: "Campaigns", path: "/campaigns" },
  { id: "calendar", label: "Calendar", path: "/calendar" },
  { id: "rewards", label: "Rewards", path: "/rewards" },
  { id: "vouchers", label: "Vouchers", path: "/vouchers" },
  { id: "redeem", label: "Redeem", path: "/redeem" },
  { id: "records", label: "Users", path: "/users" },
  { id: "whatsapp", label: "WhatsApp", path: "/whatsapp" },
  { id: "templates", label: "Templates", path: "/templates" },
  { id: "promotions", label: "Promotions", path: "/promotions" },
  { id: "analytics", label: "Analytics", path: "/analytics" },
];
