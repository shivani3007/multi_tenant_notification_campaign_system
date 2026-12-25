import type { Metadata } from 'next';
import { AuthProvider } from '@/components/auth-context';
import './globals.css';

export const metadata: Metadata = {
  title: 'Relay – Multi-Tenant Notification Campaigns',
  description:
    'Manage contacts, create campaigns, and monitor notification delivery in real time.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
