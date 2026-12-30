// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** The place's id, by which a card finds it (`AtTheFoot`). */
export const FOOT = 'foot';

/**
 * The place over the foot of the screen for what a change came to, and over the bar of an address not confirmed where one
 * stands there (`--bottom-bar`): it is seen from wherever the change was pressed, and nothing of the page moves to make
 * room for it. Its cards stand one above another, a new one over those there, which stay where they are; beside them the
 * page is pressed as before. The app's layout holds one, sent with the page: it takes no script.
 */
export function FootPlace() {
  return (
    <div
      id={FOOT}
      className="pointer-events-none fixed inset-x-4 bottom-[calc(1rem+var(--bottom-bar,0px))] z-50 flex flex-col-reverse gap-2 *:pointer-events-auto print:hidden"
    />
  );
}
