'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Admin entry point — the dashboard shows the OTP sign-in when signed out.
export default function AdminEntry() {
  const router = useRouter();
  useEffect(() => { router.replace('/dashboard'); }, [router]);
  return null;
}
