'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Admin sign-in (mobile OTP) is rendered by the admin layout itself.
export default function LoginRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace('/dashboard'); }, [router]);
  return null;
}
