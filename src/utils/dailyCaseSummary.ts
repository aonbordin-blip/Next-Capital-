import { SavedCaseRecord } from '../types';

export interface DealerCaseTally {
  /** Display name chosen from the first/most common case record for this branch */
  dealerName: string;
  /** Whitespace-insensitive lowercase key used to match equivalent branch names */
  dealerKey: string;
  /** Number of approved cases (`approvalStatus === 'approved'`) -> A */
  approved: number;
  /** Number of pending cases (no final result yet) -> P */
  pending: number;
  /** Number of rejected or cancelled cases -> R */
  rejected: number;
  /** Total cases counted for this dealer on this date */
  total: number;
  /** Formatted summary string for NCAP row, e.g. "1A", "2A", "1R", "1P", "2A 1P" */
  formattedCount: string;
}

export interface DailyReportFinanceRow {
  id: string;
  name: string;
  count: string;
  manualCount?: boolean;
}

export interface DailyReportDealerEntry {
  id: string;
  dealerName: string;
  finances: DailyReportFinanceRow[];
  /** True when the dealer row was added automatically from saved cases */
  autoAdded?: boolean;
}

/**
 * Convert a millisecond timestamp into local YYYY-MM-DD (matches Thailand UTC+7).
 */
export function timestampToLocalDateStr(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Normalizes dealer names so "ป.ยานยนต์ (สนญ.)" and "ป.ยานยนต์(สนญ.)" map to the same branch key.
 */
export function normalizeDealerMatchKey(name?: string): string {
  if (!name) return '';
  return name.trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * Checks whether a finance row represents the user's own finance company (NCAP / Next Capital).
 */
export function isNcapFinanceName(name?: string): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  return lower === 'ncap' || lower.includes('ncap') || lower.includes('next capital') || lower === 'next';
}

/**
 * Format approved (A), pending (P), rejected/cancelled (R) counts into compact report notation.
 * Examples:
 *  - 1 approved -> "1A"
 *  - 2 approved -> "2A"
 *  - 1 rejected/cancelled -> "1R"
 *  - 1 pending -> "1P"
 *  - 2 approved + 1 pending -> "2A 1P"
 *  - 0 total -> "0"
 */
export function formatDealerStatusCode(approved: number, pending: number, rejected: number): string {
  const parts: string[] = [];
  if (approved > 0) parts.push(`${approved}A`);
  if (pending > 0) parts.push(`${pending}P`);
  if (rejected > 0) parts.push(`${rejected}R`);
  return parts.length > 0 ? parts.join(' ') : '0';
}

/**
 * Sums all numeric counts inside a report cell string.
 * Fixes the single-match bug where "2A 1P" previously counted as 2 instead of 3.
 */
export function parseFinanceCaseTotal(raw?: string): number {
  if (!raw) return 0;
  const matches = raw.trim().match(/\d+/g);
  if (!matches) return 0;
  return matches.reduce((sum, token) => sum + parseInt(token, 10), 0);
}

/**
 * Aggregates saved cases created on the given local date (YYYY-MM-DD) grouped by dealer branch.
 */
export function aggregateCasesForDate(
  cases: readonly SavedCaseRecord[],
  dateStr: string
): DealerCaseTally[] {
  if (!dateStr) return [];

  const buckets = new Map<
    string,
    {
      dealerName: string;
      dealerKey: string;
      approved: number;
      pending: number;
      rejected: number;
      firstSeenAt: number;
    }
  >();

  for (const record of cases) {
    const createdDateStr = timestampToLocalDateStr(record.createdAt || record.updatedAt);
    if (createdDateStr !== dateStr) continue;

    const rawDealer = (record.dealerName || '').trim() || 'ไม่ระบุสาขา';
    const dealerKey = normalizeDealerMatchKey(rawDealer) || 'ไม่ระบุสาขา';

    let bucket = buckets.get(dealerKey);
    if (!bucket) {
      bucket = {
        dealerName: rawDealer,
        dealerKey,
        approved: 0,
        pending: 0,
        rejected: 0,
        firstSeenAt: record.createdAt || 0,
      };
      buckets.set(dealerKey, bucket);
    } else if ((record.createdAt || 0) < bucket.firstSeenAt) {
      bucket.firstSeenAt = record.createdAt || 0;
    }

    const status = record.approvalStatus || 'pending';
    if (status === 'approved') {
      bucket.approved += 1;
    } else if (status === 'rejected' || status === 'cancelled') {
      bucket.rejected += 1;
    } else {
      bucket.pending += 1;
    }
  }

  // Keep consistent chronological branch order (earliest saved case first)
  return Array.from(buckets.values())
    .sort((a, b) => a.firstSeenAt - b.firstSeenAt)
    .map((b) => ({
      dealerName: b.dealerName,
      dealerKey: b.dealerKey,
      approved: b.approved,
      pending: b.pending,
      rejected: b.rejected,
      total: b.approved + b.pending + b.rejected,
      formattedCount: formatDealerStatusCode(b.approved, b.pending, b.rejected),
    }));
}

/**
 * Merges daily saved-case tallies into the current list of daily report dealers.
 * - Auto-adds any dealer present in today's saved cases with ONLY the NCAP row.
 * - Updates ONLY the NCAP row for matching dealers, preserving any manually added competitors.
 * - Leaves manually added dealers untouched (never auto-deletes them).
 */
export function mergeDailyCasesIntoReportDealers(
  existingDealers: readonly DailyReportDealerEntry[],
  tallies: readonly DealerCaseTally[],
  options?: { resetMissingAutoDealers?: boolean; forceOverwriteManual?: boolean }
): { dealers: DailyReportDealerEntry[]; changed: boolean } {
  const tallyByKey = new Map<string, DealerCaseTally>();
  for (const t of tallies) {
    tallyByKey.set(t.dealerKey, t);
  }

  let changed = false;
  const matchedKeys = new Set<string>();
  const now = Date.now();
  const forceOverwriteManual = options?.forceOverwriteManual === true;

  const updatedExisting: DailyReportDealerEntry[] = existingDealers.map((dealer) => {
    const key = normalizeDealerMatchKey(dealer.dealerName);
    const tally = tallyByKey.get(key);

    if (tally) {
      matchedKeys.add(key);
      const ncapIdx = dealer.finances.findIndex((f) => isNcapFinanceName(f.name));
      if (ncapIdx >= 0) {
        const currentNcap = dealer.finances[ncapIdx];
        if (currentNcap.manualCount && !forceOverwriteManual) {
          return dealer;
        }
        const needsCountUpdate = currentNcap.count.trim() !== tally.formattedCount;
        const needsFlagClear = forceOverwriteManual && Boolean(currentNcap.manualCount);
        if (needsCountUpdate || needsFlagClear) {
          changed = true;
          const nextFinances = dealer.finances.map((f, idx) => {
            if (idx !== ncapIdx) return f;
            const nextRow: DailyReportFinanceRow = {
              id: f.id,
              name: f.name,
              count: tally.formattedCount,
            };
            return nextRow;
          });
          return { ...dealer, finances: nextFinances };
        }
        return dealer;
      }

      // Dealer exists without an NCAP row -> prepend NCAP with the synced count
      changed = true;
      return {
        ...dealer,
        finances: [
          { id: `f-ncap-${now}-${key}`, name: 'NCAP', count: tally.formattedCount },
          ...dealer.finances,
        ],
      };
    }

    // Dealer has no saved cases on this date; if it was auto-added with no competitors, zero NCAP (unless manually edited)
    if (options?.resetMissingAutoDealers && dealer.autoAdded) {
      const ncapIdx = dealer.finances.findIndex((f) => isNcapFinanceName(f.name));
      if (ncapIdx >= 0) {
        const currentNcap = dealer.finances[ncapIdx];
        if (currentNcap.manualCount && !forceOverwriteManual) {
          return dealer;
        }
        const needsZero = currentNcap.count !== '0';
        const needsFlagClear = forceOverwriteManual && Boolean(currentNcap.manualCount);
        if (needsZero || needsFlagClear) {
          changed = true;
          return {
            ...dealer,
            finances: dealer.finances.map((f, idx) =>
              idx === ncapIdx ? { id: f.id, name: f.name, count: '0' } : f
            ),
          };
        }
      }
    }

    return dealer;
  });

  // Auto-add any branch from saved cases that isn't yet in the report (NCAP only)
  const newEntries: DailyReportDealerEntry[] = [];
  tallies.forEach((tally, idx) => {
    if (matchedKeys.has(tally.dealerKey)) return;
    changed = true;
    newEntries.push({
      id: `d-auto-${tally.dealerKey}-${idx}`,
      dealerName: tally.dealerName,
      autoAdded: true,
      finances: [
        {
          id: `f-ncap-${tally.dealerKey}`,
          name: 'NCAP',
          count: tally.formattedCount,
        },
      ],
    });
  });

  if (!changed) {
    return { dealers: existingDealers as DailyReportDealerEntry[], changed: false };
  }

  return {
    dealers: [...updatedExisting, ...newEntries],
    changed: true,
  };
}
