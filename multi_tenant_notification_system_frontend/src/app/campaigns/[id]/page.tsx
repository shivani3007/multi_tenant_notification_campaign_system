'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-context';
import { PageSpinner, Spinner, TableSkeleton } from '@/components/loading-skeleton';
import { ProgressBar } from '@/components/progress-bar';
import { StatusBadge } from '@/components/status-badge';
import { api, ApiError } from '@/lib/api';
import {
  AuthenticatedUser,
  Campaign,
  CampaignProgressEvent,
  Contact,
  Delivery,
  DeliveryStatus,
  PopulatedContactRef,
} from '@/lib/types';
import { useCampaignStream } from '@/lib/use-campaign-stream';

const DELIVERY_FILTERS: Array<{ label: string; value: DeliveryStatus | 'ALL' }> = [
  { label: 'All', value: 'ALL' },
  { label: 'Queued', value: 'QUEUED' },
  { label: 'Processing', value: 'PROCESSING' },
  { label: 'Retrying', value: 'RETRYING' },
  { label: 'Sent', value: 'SENT' },
  { label: 'Failed', value: 'FAILED' },
  { label: 'Skipped', value: 'SKIPPED' },
  { label: 'Cancelled', value: 'CANCELLED' },
];

const PAGE_LIMIT = 15;

function formatTimestamp(value?: string): string {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return value;
  }
}

function getContactDisplay(contactRef: Delivery['contactId']): {
  name: string;
  email: string;
} {
  if (contactRef && typeof contactRef === 'object') {
    const c = contactRef as PopulatedContactRef;
    return { name: c.name, email: c.email };
  }
  return { name: 'Contact', email: String(contactRef) };
}

const TEMPLATE_VAR_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const ACTIVE_REMINDER_STATUSES = new Set<DeliveryStatus>([
  'QUEUED',
  'PROCESSING',
  'RETRYING',
  'SENT',
]);

function getTimeGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function matchesUser(
  user: AuthenticatedUser,
  name: string,
  email: string,
): boolean {
  const userEmail = user.email.trim().toLowerCase();
  const userName = user.name.trim().toLowerCase();
  return (
    email.trim().toLowerCase() === userEmail ||
    name.trim().toLowerCase() === userName
  );
}

function getPersonalizedMessage(params: {
  campaign: Campaign;
  user: AuthenticatedUser | null;
  allDeliveries: Delivery[];
  matchingContact: Contact | null;
}): { message: string; subtitle: string; isFallbackGreeting: boolean } {
  const { campaign, user, allDeliveries, matchingContact } = params;
  const greeting = getTimeGreeting();

  if (!user) {
    return {
      message: `Hello ${greeting}`,
      subtitle: 'No pending appointment reminder',
      isFallbackGreeting: true,
    };
  }

  // Prefer an active/sent delivery for the logged-in user in this campaign
  const userDelivery = allDeliveries.find((d) => {
    if (!d.contactId || typeof d.contactId !== 'object') return false;
    const c = d.contactId as PopulatedContactRef;
    return (
      matchesUser(user, c.name, c.email) &&
      ACTIVE_REMINDER_STATUSES.has(d.status)
    );
  });

  // Also allow DRAFT campaigns where deliveries haven't been created yet
  const isDraftTargetMatch =
    campaign.status === 'DRAFT' &&
    matchingContact !== null &&
    !matchingContact.optedOut &&
    (campaign.targetTags.length === 0 ||
      matchingContact.tags.some((t) => campaign.targetTags.includes(t)));

  if (!userDelivery && !isDraftTargetMatch) {
    return {
      message: `Hello ${greeting}`,
      subtitle: `No pending appointment reminder for ${user.name}`,
      isFallbackGreeting: true,
    };
  }

  if (userDelivery?.renderedMessage) {
    return {
      message: userDelivery.renderedMessage,
      subtitle: `Personalized for ${user.name}`,
      isFallbackGreeting: false,
    };
  }

  const variables: Record<string, string> = {
    ...(matchingContact?.attributes ?? {}),
    name: user.name,
    email: user.email,
  };

  const rendered = campaign.messageTemplate.replace(
    TEMPLATE_VAR_REGEX,
    (_full, key: string) => {
      const value = variables[key];
      if (typeof value === 'string' && value.trim().length > 0) {
        return value;
      }
      return key === 'date' ? 'TBD' : '';
    },
  );

  return {
    message: rendered.trim(),
    subtitle: `Personalized for ${user.name}`,
    isFallbackGreeting: false,
  };
}

export default function CampaignDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [allCampaignDeliveries, setAllCampaignDeliveries] = useState<Delivery[]>([]);
  const [matchingContact, setMatchingContact] = useState<Contact | null>(null);
  const [deliveryTotal, setDeliveryTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<DeliveryStatus | 'ALL'>('ALL');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const fetchCampaign = useCallback(async () => {
    try {
      const data = await api.getCampaign(id);
      setCampaign(data);
      setError(null);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to load campaign.',
      );
    } finally {
      setLoading(false);
    }
  }, [id]);

  const fetchDeliveries = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoadingDeliveries(true);
      try {
        const res = await api.getCampaignDeliveries(id, {
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          page,
          limit: PAGE_LIMIT,
        });
        setDeliveries(res.items);
        setDeliveryTotal(res.total);
      } catch {
        // Keep existing rows on transient refresh failures
      } finally {
        if (!opts?.silent) setLoadingDeliveries(false);
      }
    },
    [id, statusFilter, page],
  );

  useEffect(() => {
    if (user && id) {
      void fetchCampaign();
    }
  }, [user, id, fetchCampaign]);

  useEffect(() => {
    if (!user || !id) return;
    let active = true;

    const loadUserMatchContext = async () => {
      try {
        const [unfiltered, contacts] = await Promise.all([
          api.getCampaignDeliveries(id, { page: 1, limit: 100 }),
          api.listContacts(),
        ]);
        if (!active) return;
        setAllCampaignDeliveries(unfiltered.items);
        const matched =
          contacts.find((c) => matchesUser(user, c.name, c.email)) ?? null;
        setMatchingContact(matched);
      } catch {
        // Non-fatal; falls back to time-based greeting
      }
    };

    void loadUserMatchContext();
    return () => {
      active = false;
    };
  }, [user, id, campaign?.status]);

  useEffect(() => {
    if (user && id && campaign) {
      void fetchDeliveries();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, id, statusFilter, page, campaign?._id]);

  const handleProgressEvent = useCallback(
    (event: CampaignProgressEvent) => {
      setCampaign((prev) =>
        prev
          ? {
              ...prev,
              status: event.status,
              counters: event.counters,
              updatedAt: event.updatedAt,
            }
          : prev,
      );
      void fetchDeliveries({ silent: true });
    },
    [fetchDeliveries],
  );

  const shouldStream =
    Boolean(campaign) &&
    campaign?.status !== 'COMPLETED' &&
    campaign?.status !== 'CANCELLED';

  const streamState = useCampaignStream({
    campaignId: id,
    enabled: shouldStream,
    onEvent: handleProgressEvent,
    onFallbackRefresh: () => {
      void fetchCampaign();
      void fetchDeliveries({ silent: true });
    },
  });

  const runLifecycleAction = async (
    action: 'launch' | 'pause' | 'resume' | 'cancel',
  ) => {
    setActionError(null);
    setActionLoading(action);
    try {
      let updated: Campaign;
      if (action === 'launch') updated = await api.launchCampaign(id);
      else if (action === 'pause') updated = await api.pauseCampaign(id);
      else if (action === 'resume') updated = await api.resumeCampaign(id);
      else updated = await api.cancelCampaign(id);

      setCampaign(updated);
      setConfirmCancelOpen(false);
      await fetchDeliveries({ silent: true });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 403) {
          setActionError(
            err.message ||
              'Forbidden: only ADMIN users can control campaign execution.',
          );
        } else {
          setActionError(err.message);
        }
      } else {
        setActionError(`Failed to ${action} campaign.`);
      }
    } finally {
      setActionLoading(null);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <PageSpinner label="Loading campaign details..." />
      </AppShell>
    );
  }

  if (error || !campaign) {
    return (
      <AppShell>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-700">
          <h1 className="text-lg font-semibold">Unable to load campaign</h1>
          <p className="mt-1 text-sm">{error ?? 'Campaign not found.'}</p>
          <Link
            href="/dashboard"
            className="mt-4 inline-block text-sm font-semibold underline"
          >
            ← Back to Dashboard
          </Link>
        </div>
      </AppShell>
    );
  }

  const c = campaign.counters ?? {
    total: 0,
    queued: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    retrying: 0,
  };

  const canLaunch = campaign.status === 'DRAFT';
  const canPause = campaign.status === 'RUNNING';
  const canResume = campaign.status === 'PAUSED';
  const canCancel =
    campaign.status === 'DRAFT' ||
    campaign.status === 'RUNNING' ||
    campaign.status === 'PAUSED';

  const totalPages = Math.max(1, Math.ceil(deliveryTotal / PAGE_LIMIT));
  const adminTooltip = !isAdmin
    ? 'Only ADMIN users can launch, pause, resume, or cancel campaigns'
    : undefined;

  const statCards = [
    { label: 'Total Targeted', value: c.total, color: 'text-slate-900' },
    { label: 'Queued', value: c.queued, color: 'text-indigo-700' },
    { label: 'Sent', value: c.sent, color: 'text-emerald-700' },
    { label: 'Failed', value: c.failed, color: 'text-rose-700' },
    { label: 'Skipped', value: c.skipped, color: 'text-slate-600' },
    { label: 'Retrying', value: c.retrying, color: 'text-amber-600' },
  ];

  return (
    <AppShell>
      <div className="mb-6">
        <Link
          href="/dashboard"
          className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
          ← Back to Dashboard
        </Link>

        <div className="mt-3 flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                {campaign.name}
              </h1>
              <StatusBadge status={campaign.status} />

              {/* SSE Live Indicator */}
              {shouldStream ? (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    streamState === 'live'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      streamState === 'live'
                        ? 'animate-pulse bg-emerald-500'
                        : 'bg-amber-500'
                    }`}
                  />
                  {streamState === 'live'
                    ? 'Live'
                    : streamState === 'reconnecting'
                      ? 'Reconnecting...'
                      : 'Connecting...'}
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
                  Final state
                </span>
              )}
            </div>

            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>Created: {formatTimestamp(campaign.createdAt)}</span>
              {campaign.launchedAt && (
                <span>Launched: {formatTimestamp(campaign.launchedAt)}</span>
              )}
              {campaign.completedAt && (
                <span>Completed: {formatTimestamp(campaign.completedAt)}</span>
              )}
              {campaign.cancelledAt && (
                <span>Cancelled: {formatTimestamp(campaign.cancelledAt)}</span>
              )}
            </div>
          </div>

          {/* Role-Aware Action Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void fetchCampaign();
                void fetchDeliveries();
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Refresh
            </button>

            {canLaunch && (
              <span title={adminTooltip}>
                <button
                  type="button"
                  disabled={!isAdmin || actionLoading !== null}
                  onClick={() => void runLifecycleAction('launch')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionLoading === 'launch' && (
                    <Spinner className="h-3.5 w-3.5 text-white" />
                  )}
                  Launch Campaign
                </button>
              </span>
            )}

            {canPause && (
              <span title={adminTooltip}>
                <button
                  type="button"
                  disabled={!isAdmin || actionLoading !== null}
                  onClick={() => void runLifecycleAction('pause')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionLoading === 'pause' && (
                    <Spinner className="h-3.5 w-3.5 text-white" />
                  )}
                  Pause
                </button>
              </span>
            )}

            {canResume && (
              <span title={adminTooltip}>
                <button
                  type="button"
                  disabled={!isAdmin || actionLoading !== null}
                  onClick={() => void runLifecycleAction('resume')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {actionLoading === 'resume' && (
                    <Spinner className="h-3.5 w-3.5 text-white" />
                  )}
                  Resume
                </button>
              </span>
            )}

            {canCancel && (
              <span title={adminTooltip}>
                <button
                  type="button"
                  disabled={!isAdmin || actionLoading !== null}
                  onClick={() => setConfirmCancelOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel Campaign
                </button>
              </span>
            )}
          </div>
        </div>
      </div>

      {!isAdmin && canCancel && (
        <div className="mb-5 rounded-xl border border-slate-200 bg-slate-100 px-4 py-2.5 text-xs text-slate-600">
          You are signed in as <strong>MEMBER</strong>. Campaign execution
          controls (Launch, Pause, Resume, Cancel) require an{' '}
          <strong>ADMIN</strong> account.
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {actionError}
        </div>
      )}

      {/* 6 Summary Stat Cards */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {statCards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-xs font-medium text-slate-500">{card.label}</p>
            <p className={`mt-1.5 text-2xl font-bold ${card.color}`}>
              {card.value}
            </p>
          </div>
        ))}
      </div>

      {/* Live Progress Bar + Template Preview */}
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Delivery Progress
          </h2>
          <ProgressBar counters={c} showPercent heightClass="h-3" />
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              Sent
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
              Failed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
              Skipped / Cancelled
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
              Retrying
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Message Template
          </h2>
          {(() => {
            const personalized = getPersonalizedMessage({
              campaign,
              user,
              allDeliveries: allCampaignDeliveries,
              matchingContact,
            });
            return (
              <>
                <p className="mt-2 whitespace-pre-line rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                  {personalized.message}
                </p>
                <p
                  className={`mt-1.5 text-[11px] ${
                    personalized.isFallbackGreeting
                      ? 'text-slate-500'
                      : 'font-medium text-emerald-700'
                  }`}
                >
                  {personalized.subtitle}
                </p>
              </>
            );
          })()}
          <div className="mt-3 flex flex-wrap gap-1">
            {campaign.targetTags.length === 0 ? (
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                All contacts
              </span>
            ) : (
              campaign.targetTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700"
                >
                  {tag}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Filterable Deliveries Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Deliveries Log
            </h2>
            <p className="text-xs text-slate-500">
              {deliveryTotal} record(s)
              {statusFilter !== 'ALL' ? ` matching ${statusFilter}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DELIVERY_FILTERS.map((filter) => {
              const active = statusFilter === filter.value;
              return (
                <button
                  key={filter.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(filter.value);
                    setPage(1);
                  }}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {filter.label}
                </button>
              );
            })}
          </div>
        </div>

        {loadingDeliveries ? (
          <TableSkeleton rows={6} cols={5} />
        ) : deliveries.length === 0 ? (
          <div className="px-6 py-14 text-center text-sm text-slate-500">
            {campaign.status === 'DRAFT'
              ? 'Launch this campaign to generate delivery jobs.'
              : 'No deliveries found for the selected filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-6 py-3">Contact</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Attempts</th>
                  <th className="px-6 py-3">Details / Reason</th>
                  <th className="px-6 py-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveries.map((delivery) => {
                  const contact = getContactDisplay(delivery.contactId);
                  const detailText =
                    delivery.skipReason ||
                    delivery.lastError ||
                    (delivery.providerMessageId
                      ? `Delivered (${delivery.providerMessageId.slice(0, 14)}...)`
                      : '—');

                  return (
                    <tr
                      key={delivery._id}
                      className="transition hover:bg-slate-50/70"
                    >
                      <td className="whitespace-nowrap px-6 py-3.5">
                        <p className="font-medium text-slate-900">
                          {contact.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {contact.email}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-6 py-3.5">
                        <StatusBadge status={delivery.status} />
                      </td>
                      <td className="whitespace-nowrap px-6 py-3.5 text-xs font-medium text-slate-700">
                        {delivery.attempts} / {delivery.maxAttempts}
                      </td>
                      <td className="max-w-xs truncate px-6 py-3.5 text-xs text-slate-600" title={detailText}>
                        {detailText}
                      </td>
                      <td className="whitespace-nowrap px-6 py-3.5 text-xs text-slate-500">
                        {formatTimestamp(delivery.updatedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-6 py-3 text-xs text-slate-600">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Cancel Confirmation Dialog */}
      {confirmCancelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-semibold text-slate-900">
              Cancel campaign?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Pending queued and retrying deliveries will be cancelled and no
              further messages will be sent. This action cannot be undone.
            </p>
            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Keep Running
              </button>
              <button
                type="button"
                disabled={actionLoading === 'cancel'}
                onClick={() => void runLifecycleAction('cancel')}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {actionLoading === 'cancel' && (
                  <Spinner className="h-4 w-4 text-white" />
                )}
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
