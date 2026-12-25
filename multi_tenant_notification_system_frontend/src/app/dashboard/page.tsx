'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-context';
import { TableSkeleton } from '@/components/loading-skeleton';
import { ProgressBar } from '@/components/progress-bar';
import { StatusBadge } from '@/components/status-badge';
import { api, ApiError } from '@/lib/api';
import { Campaign } from '@/lib/types';

function formatDate(dateString: string): string {
  try {
    return new Date(dateString).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateString;
  }
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchCampaigns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listCampaigns();
      setCampaigns(data);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to load campaigns.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void fetchCampaigns();
    }
  }, [user, fetchCampaigns]);

  const runningCount = campaigns.filter((c) => c.status === 'RUNNING').length;
  const completedCount = campaigns.filter(
    (c) => c.status === 'COMPLETED',
  ).length;
  const totalSent = campaigns.reduce(
    (sum, c) => sum + (c.counters?.sent ?? 0),
    0,
  );

  return (
    <AppShell>
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Campaigns Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Monitor notification campaigns and delivery progress for your
            organisation.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void fetchCampaigns()}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Refresh
          </button>
          <Link
            href="/campaigns/new"
            className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            + New Campaign
          </Link>
        </div>
      </div>

      {/* Overview Stats */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Total Campaigns
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {loading ? '—' : campaigns.length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Running
          </p>
          <p className="mt-2 text-2xl font-bold text-blue-600">
            {loading ? '—' : runningCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Completed
          </p>
          <p className="mt-2 text-2xl font-bold text-emerald-600">
            {loading ? '—' : completedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Messages Sent
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {loading ? '—' : totalSent}
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchCampaigns()}
            className="font-semibold underline hover:text-rose-900"
          >
            Retry
          </button>
        </div>
      )}

      {/* Campaigns Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            All Campaigns
          </h2>
        </div>

        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : campaigns.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-medium text-slate-900">
              No campaigns yet
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Create your first notification campaign to start reaching
              contacts.
            </p>
            <Link
              href="/campaigns/new"
              className="mt-5 inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
            >
              Create Campaign
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-6 py-3">Campaign</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Counts</th>
                  <th className="min-w-[180px] px-6 py-3">Progress</th>
                  <th className="px-6 py-3">Created</th>
                  <th className="px-6 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {campaigns.map((campaign) => {
                  const c = campaign.counters ?? {
                    total: 0,
                    queued: 0,
                    sent: 0,
                    failed: 0,
                    skipped: 0,
                    retrying: 0,
                  };

                  return (
                    <tr
                      key={campaign._id}
                      className="transition hover:bg-slate-50/80"
                    >
                      <td className="px-6 py-4">
                        <Link
                          href={`/campaigns/${campaign._id}`}
                          className="font-semibold text-slate-900 hover:text-indigo-600"
                        >
                          {campaign.name}
                        </Link>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {campaign.targetTags.length === 0 ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                              All contacts
                            </span>
                          ) : (
                            campaign.targetTags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700"
                              >
                                {tag}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-6 py-4">
                        <StatusBadge status={campaign.status} />
                      </td>
                      <td className="whitespace-nowrap px-6 py-4 text-xs">
                        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                          <span className="text-slate-600">
                            Targeted:{' '}
                            <strong className="text-slate-900">{c.total}</strong>
                          </span>
                          <span className="text-emerald-700">
                            Sent: <strong>{c.sent}</strong>
                          </span>
                          <span className="text-rose-700">
                            Failed: <strong>{c.failed}</strong>
                          </span>
                          <span className="text-slate-500">
                            Skipped: <strong>{c.skipped}</strong>
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <ProgressBar counters={c} showPercent />
                      </td>
                      <td className="whitespace-nowrap px-6 py-4 text-xs text-slate-500">
                        {formatDate(campaign.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-6 py-4 text-right">
                        <Link
                          href={`/campaigns/${campaign._id}`}
                          className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700"
                        >
                          View Details →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
