import { CampaignCounters } from '@/lib/types';

interface ProgressBarProps {
  counters?: CampaignCounters;
  showPercent?: boolean;
  heightClass?: string;
}

export function computeCompletionPercent(counters?: CampaignCounters): number {
  if (!counters || counters.total <= 0) return 0;
  const terminal = counters.sent + counters.failed + counters.skipped;
  return Math.min(100, Math.round((terminal / counters.total) * 100));
}

export function ProgressBar({
  counters,
  showPercent = false,
  heightClass = 'h-2',
}: ProgressBarProps) {
  const total = counters?.total ?? 0;
  const sentPct = total > 0 ? ((counters?.sent ?? 0) / total) * 100 : 0;
  const failedPct = total > 0 ? ((counters?.failed ?? 0) / total) * 100 : 0;
  const skippedPct = total > 0 ? ((counters?.skipped ?? 0) / total) * 100 : 0;
  const retryingPct = total > 0 ? ((counters?.retrying ?? 0) / total) * 100 : 0;
  const percent = computeCompletionPercent(counters);

  return (
    <div className="w-full">
      <div
        className={`flex w-full overflow-hidden rounded-full bg-slate-200 ${heightClass}`}
      >
        {sentPct > 0 && (
          <div
            className="bg-emerald-500 transition-all duration-300"
            style={{ width: `${sentPct}%` }}
            title={`Sent: ${counters?.sent ?? 0}`}
          />
        )}
        {failedPct > 0 && (
          <div
            className="bg-rose-500 transition-all duration-300"
            style={{ width: `${failedPct}%` }}
            title={`Failed: ${counters?.failed ?? 0}`}
          />
        )}
        {skippedPct > 0 && (
          <div
            className="bg-slate-400 transition-all duration-300"
            style={{ width: `${skippedPct}%` }}
            title={`Skipped: ${counters?.skipped ?? 0}`}
          />
        )}
        {retryingPct > 0 && (
          <div
            className="bg-amber-400 transition-all duration-300"
            style={{ width: `${retryingPct}%` }}
            title={`Retrying: ${counters?.retrying ?? 0}`}
          />
        )}
      </div>
      {showPercent && (
        <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
          <span>
            {total === 0
              ? 'Not launched yet'
              : `${(counters?.sent ?? 0) + (counters?.failed ?? 0) + (counters?.skipped ?? 0)} of ${total} processed`}
          </span>
          <span className="font-medium text-slate-700">{percent}%</span>
        </div>
      )}
    </div>
  );
}
