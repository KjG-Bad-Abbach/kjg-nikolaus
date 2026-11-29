import { getContext, setContext } from 'svelte';

interface AdminPendingWork {
  register(checker: () => boolean): () => void;
  hasPending(): boolean;
}

export function createAdminPendingWork(): AdminPendingWork {
  const checkers = new Set<() => boolean>();
  return {
    register(checker): () => void {
      checkers.add(checker);
      return () => {
        checkers.delete(checker);
      };
    },
    hasPending(): boolean {
      return [...checkers].some((checker) => checker());
    },
  };
}

const pendingWorkKey = Symbol('admin-pending-work');

/** Share live edit-owner checks with descendants, never pending work across SSR requests. */
export function useAdminPendingWork(): AdminPendingWork {
  const inherited = getContext<AdminPendingWork | undefined>(pendingWorkKey);
  if (inherited) return inherited;

  const work = createAdminPendingWork();
  setContext<AdminPendingWork>(pendingWorkKey, work);
  return work;
}
