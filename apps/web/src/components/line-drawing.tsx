// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DishKind } from '@diet-app/shared';
import { cn } from '@/lib/utils';

/** The drawings in `public/drawings`, each kept as two masks: `<name>-line.webp` and `<name>-fill.webp`. */
export type DrawingName =
  'shoot-a' | 'vegetables-a' | 'dish-own' | `dish-${Exclude<DishKind, 'plate'>}`;

/**
 * The drawing of a kind of dish, in the place of a recipe's photo. A dish of no kind of its own (`plate`: vegetables,
 * cheese) has the bowl of vegetables, which passes for no food the dish may not hold. A meal of one's own, which has no
 * recipe and no kind, has a plate laid for a meal with nothing on it: what is eaten then is nobody's to say.
 */
export const dishDrawing = (kind: DishKind | null): DrawingName =>
  `dish-${kind === 'plate' ? 'salad' : (kind ?? 'own')}`;

/** The two colours a drawing is painted in, as classes: that of what it holds and that of its line. */
export interface DrawingTone {
  fill: string;
  line: string;
}

/**
 * A line drawing made by an image model in one style, kept as two masks, its line and the tint of what it holds,
 * and painted with the theme's own colours, or with those of its `tone`: light, dark and every palette follow without
 * another picture. It fills
 * the box its `className` gives (positioned, sized): `contain` keeps the whole drawing inside it, `top` lays it the
 * width of the box from its top, so that a box flatter than the drawing shows only its upper part. Decorative: a
 * screen reader passes it by, and it holds no script.
 */
export function LineDrawing({
  name,
  className,
  fit = 'contain',
  tone = { fill: 'bg-primary/15', line: 'bg-primary/70' },
}: {
  name: DrawingName;
  className?: string;
  fit?: 'contain' | 'top';
  tone?: DrawingTone;
}) {
  const fitted =
    fit === 'top'
      ? '[-webkit-mask-size:100%_auto] [mask-size:100%_auto] [-webkit-mask-position:top_left] [mask-position:top_left]'
      : '[-webkit-mask-size:contain] [mask-size:contain] [-webkit-mask-position:center] [mask-position:center]';
  const layer = (part: 'line' | 'fill') => {
    const url = `url(/drawings/${name}-${part}.webp)`;
    return { maskImage: url, WebkitMaskImage: url };
  };
  return (
    <div aria-hidden="true" className={cn('pointer-events-none', className)}>
      <div
        className={cn(
          'absolute inset-0 [-webkit-mask-repeat:no-repeat] [mask-repeat:no-repeat]',
          tone.fill,
          fitted,
        )}
        style={layer('fill')}
      />
      <div
        className={cn(
          'absolute inset-0 [-webkit-mask-repeat:no-repeat] [mask-repeat:no-repeat]',
          tone.line,
          fitted,
        )}
        style={layer('line')}
      />
    </div>
  );
}
