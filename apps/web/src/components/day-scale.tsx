// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Scale } from '@/lib/day-scale';

const share = (part: number) => `${part * 100}%`;

/**
 * A bar of the day drawn as `scale` has it, on the eaten card's tint: the track, what counts as within, the fill to its
 * share and the mark in the text's colour, standing out of the bar with a gap of the tint beside it. `thick` for the
 * day's energy, thin for a macro; a `warning` fills it in the warning's colour, where the words beside it take it. The
 * words say what it draws, so it is hidden from what reads them out.
 */
export function ScaleBar({
  scale,
  thick = false,
  warning = false,
}: {
  scale: Scale;
  thick?: boolean;
  warning?: boolean;
}) {
  return (
    <span aria-hidden className={`relative block w-full ${thick ? 'h-5 py-1' : 'h-2.5 py-[3px]'}`}>
      <span className="relative block h-full overflow-hidden rounded-full bg-eaten-line/35">
        {scale.within && (
          <span
            className="absolute inset-y-0 bg-eaten-line"
            style={{
              left: share(scale.within.from),
              width: share(scale.within.to - scale.within.from),
            }}
          />
        )}
        {scale.fill > 0 && (
          <span
            className={`absolute inset-y-0 left-0 rounded-full ${warning ? 'bg-warning' : 'bg-eaten'}`}
            style={{ width: share(scale.fill) }}
          />
        )}
      </span>
      {scale.mark !== null && (
        <span
          className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-foreground ring-1 ring-eaten-soft"
          style={{ left: share(scale.mark) }}
        />
      )}
    </span>
  );
}
