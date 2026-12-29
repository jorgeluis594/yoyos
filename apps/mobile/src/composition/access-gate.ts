import { createElement, Fragment, type ReactNode } from 'react';
import { Platform } from 'react-native';
import RootStack from '@mobile/components/root-stack';
import { AccessScreen } from '@/features/users/presentation/access-screen';
import { AccessDeactivatedScreen } from '@/features/users/presentation/access-deactivated-screen';
import { ClearingDeviceScreen, DeletedScreen } from '@mobile/features/account-deletion/presentation/deleted-screen';
import { UnsentSales } from '@mobile/features/orders/presentation/unsent-sales';
import { WhatsAppProvider } from '@mobile/features/whatsapp/presentation/whatsapp-provider';
import { getWhatsAppRuntime } from '@mobile/composition/whatsapp-runtime';
import { NoticesProvider } from '@mobile/features/notifications/composition';
import { PendingUnregisterFlush } from '@mobile/features/notifications/presentation/pending-unregister-flush';
import { NoticeResponseCapture } from '@mobile/features/notifications/presentation/notice-responses';
import { NoticeOpener } from '@mobile/composition/notice-opener';
import { loadCatalogReadiness, noticeInbox, notices, resolveNoticeOrder } from '@mobile/composition/notifications';
import { useAccess } from '@/features/users/presentation/access-provider';

export function AccessGate() {
  const { state, leaveDeletion } = useAccess();
  const gate = accessContent(state, leaveDeletion);
  // The pending unregister is sent while signed out too, so it sits above the access state.
  return Platform.OS === 'web' ? gate : createElement(Fragment, null, createElement(PendingUnregisterFlush, { controller: notices }), createElement(NoticeResponseCapture, { controller: notices, inbox: noticeInbox }), gate);
}

function accessContent(state: ReturnType<typeof useAccess>['state'], leaveDeletion: () => void) {
  if (state.status === 'clearing_device') return createElement(ClearingDeviceScreen);
  if (state.status === 'account_deleted') return createElement(DeletedScreen, { outcome: state.outcome, onContinue: leaveDeletion });
  // Outside the ready tree, so WhatsApp and notices stop as on sign-out.
  if (state.status === 'deactivated') {
    const { id, name } = state.company;
    return createElement(AccessDeactivatedScreen, { key: id, companyName: name, unsentSales: (attempt: number) => createElement(UnsentSales, { companyId: id, companyName: name, attempt }) });
  }
  return state.status === 'ready' ? createElement(WhatsAppProvider, { getRuntime: getWhatsAppRuntime, key: state.company.id }, createElement(NoticesGate, { companyId: state.company.id }, createElement(RootStack))) : createElement(AccessScreen, { key: state.status });
}

function NoticesGate({ companyId, children }: { companyId: string; children?: ReactNode }) {
  // Push notices exist on phones only; web has no push registration.
  if (Platform.OS === 'web') return children;
  // The opener follows the stack so the navigator exists when the first held notice opens.
  return createElement(NoticesProvider, { controller: notices, companyId, loadCatalogReadiness }, children, createElement(NoticeOpener, { inbox: noticeInbox, resolveOrder: resolveNoticeOrder }));
}
