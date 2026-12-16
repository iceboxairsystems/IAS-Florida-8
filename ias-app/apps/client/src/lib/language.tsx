/**
 * The app speaks the customer's profile language. When they switch EN/ES the
 * profile is updated too, so text messages and emails follow.
 */
import { useEffect, useRef } from 'react';
import type { Language, PortalMeUpdateResponse } from '@ias/shared';
import { useI18n } from '@ias/ui';
import { useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useSession } from './auth';
import { qk } from '../api/keys';

type Listener = (language: Language) => void;
let listener: Listener | null = null;

/** Pass to <UiProvider onLanguageChange>. */
export function onLanguageChange(language: Language): void {
  listener?.(language);
}

export function LanguageSync() {
  const { language, setLanguage } = useI18n();
  const session = useSession();
  const queryClient = useQueryClient();
  const applied = useRef<string | null>(null);
  const profileLanguage = session.who?.language;
  const whoId = session.who?.id;

  // On sign-in (or when the profile changes elsewhere) adopt the profile language once.
  useEffect(() => {
    if (!profileLanguage || !whoId) {
      applied.current = null;
      return;
    }
    const key = `${whoId}:${profileLanguage}`;
    if (applied.current === key) return;
    applied.current = key;
    if (profileLanguage !== language) setLanguage(profileLanguage);
    // Only react to profile changes, not to local toggles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLanguage, whoId]);

  // Local toggle → save to the profile. An account still waiting for approval may change its
  // language too (the API answers a PendingProfileDto, not a profile, so nothing is cached then).
  useEffect(() => {
    listener = (next) => {
      if (!session.who || next === session.who.language) return;
      session.patchWho({ language: next });
      applied.current = `${session.who.id}:${next}`;
      if (session.status !== 'active' && session.status !== 'pending') return;
      api
        .patch<PortalMeUpdateResponse>('/portal/me', { language: next })
        .then((me) => {
          if (!('pending' in me)) queryClient.setQueryData(qk.me, me);
        })
        .catch(() => {
          /* The UI already switched; the profile will be retried on the next change. */
        });
    };
    return () => {
      listener = null;
    };
  }, [session, queryClient]);

  return null;
}
