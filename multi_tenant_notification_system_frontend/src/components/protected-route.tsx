'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from './auth-context';
import { PageSpinner } from './loading-skeleton';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [isLoading, user, router]);

  if (isLoading) {
    return <PageSpinner label="Checking your session..." />;
  }

  if (!user) {
    return <PageSpinner label="Redirecting to login..." />;
  }

  return <>{children}</>;
}
