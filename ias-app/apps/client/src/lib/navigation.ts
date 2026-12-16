import { useNavigate } from 'react-router';

/**
 * Whether "back" stays inside the app. React Router keeps its position in
 * history.state.idx: 0 means this page was opened directly (a link in a text, a
 * home-screen shortcut, a new tab), and going back would leave the app.
 */
export function canGoBack(state: unknown = typeof window === 'undefined' ? null : window.history.state): boolean {
  if (typeof state !== 'object' || state === null) return false;
  const idx = (state as { idx?: unknown }).idx;
  return typeof idx === 'number' && idx > 0;
}

/** A "Cancel"/"Back" handler: the previous screen when there is one in the app, otherwise `fallback`. */
export function useBackOr(fallback: string): () => void {
  const navigate = useNavigate();
  return () => {
    if (canGoBack()) void navigate(-1);
    else void navigate(fallback, { replace: true });
  };
}
