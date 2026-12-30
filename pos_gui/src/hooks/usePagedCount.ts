import { useState } from "react";

/** Items drawn at once - thousands of rows make a slow till freeze. */
export const PAGE_SIZE = 100;

/** How many rows of a long list to load: PAGE_SIZE, plus as many again on each
 * showMore(). Starts over whenever `listKey` (search, category...) changes. */
export function usePagedCount(listKey: string) {
  const [state, setState] = useState({ listKey, count: PAGE_SIZE });
  const count = state.listKey === listKey ? state.count : PAGE_SIZE;
  return { count, showMore: () => setState({ listKey, count: count + PAGE_SIZE }) };
}
