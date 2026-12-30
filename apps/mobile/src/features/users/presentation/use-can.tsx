import type { ReactNode } from 'react';
import { Redirect, type Href } from 'expo-router';
import { can } from '@mobile/features/users/application/user-access';
import { useAccess } from '@mobile/features/users/presentation/access-provider';

/** Whether the person may do something; screens ask this and never for a role. */
export function useCan(permission: string): boolean {
  const { state } = useAccess();
  return state.status === 'ready' && can(state, permission);
}

/** Whether the business has a feature that is turned on per company. */
export function useFeature(feature: string): boolean {
  const { state } = useAccess();
  return state.status === 'ready' && state.features.includes(feature);
}

/** A screen only for people with the permission: without it, also when it is lost while open, goes elsewhere. */
export function RequirePermission({ permission, fallback, children }: { permission: string; fallback: Href; children: ReactNode }) {
  return useCan(permission) ? children : <Redirect href={fallback} />;
}
