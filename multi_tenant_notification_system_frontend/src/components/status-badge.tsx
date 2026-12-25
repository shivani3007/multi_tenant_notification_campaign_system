import { CampaignStatus, DeliveryStatus } from '@/lib/types';

type AnyStatus = CampaignStatus | DeliveryStatus;

const STATUS_STYLES: Record<
  AnyStatus,
  { bg: string; text: string; dot: string; label: string; pulse?: boolean }
> = {
  DRAFT: {
    bg: 'bg-slate-100',
    text: 'text-slate-700',
    dot: 'bg-slate-400',
    label: 'Draft',
  },
  RUNNING: {
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    dot: 'bg-blue-500',
    label: 'Running',
    pulse: true,
  },
  PAUSED: {
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    dot: 'bg-amber-500',
    label: 'Paused',
  },
  COMPLETED: {
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    dot: 'bg-emerald-500',
    label: 'Completed',
  },
  CANCELLED: {
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    dot: 'bg-rose-500',
    label: 'Cancelled',
  },
  QUEUED: {
    bg: 'bg-indigo-50',
    text: 'text-indigo-700',
    dot: 'bg-indigo-400',
    label: 'Queued',
  },
  PROCESSING: {
    bg: 'bg-sky-50',
    text: 'text-sky-700',
    dot: 'bg-sky-500',
    label: 'Processing',
    pulse: true,
  },
  RETRYING: {
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    dot: 'bg-amber-500',
    label: 'Retrying',
    pulse: true,
  },
  SENT: {
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    dot: 'bg-emerald-500',
    label: 'Sent',
  },
  FAILED: {
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    dot: 'bg-rose-500',
    label: 'Failed',
  },
  SKIPPED: {
    bg: 'bg-slate-100',
    text: 'text-slate-600',
    dot: 'bg-slate-400',
    label: 'Skipped',
  },
};

export function StatusBadge({ status }: { status: AnyStatus }) {
  const style = STATUS_STYLES[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${style.bg} ${style.text}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${style.dot} ${
          style.pulse ? 'animate-pulse' : ''
        }`}
      />
      {style.label}
    </span>
  );
}
