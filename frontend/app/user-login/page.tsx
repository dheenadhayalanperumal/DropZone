'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Customers sign in with mobile OTP on the main page ("/").
export default function UserLoginRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace('/'); }, [router]);
  return null;
}
