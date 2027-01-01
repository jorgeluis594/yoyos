import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { permissionsOf, roles } from "@core/src/features/users";
import type { ExpoPushToken, PushDevice, PushDeviceId } from "@core/src/features/notifications/domain/push-device";
import type { RegisterPushDeviceDependencies } from "@core/src/features/notifications/application/register-push-device";
import type { NoticeError } from "@core/src/features/notifications/application/send-chat-message-notice";
import { permissionsOf, roles, type Permission } from "@core/src/features/users";

type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export const pushDeviceRowSchema = z.object({
  id: z.uuid(),
  sessionId: z.string().min(1),
  userId: z.string().min(1),
  token: z.string().min(1),
  platform: z.enum(["ios", "android"]),
  locale: z.enum(["es", "pt-BR"]),
});

const deviceColumns = { id: true, sessionId: true, userId: true, token: true, platform: true, locale: true } as const;
const toPushDevice = (row: z.infer<typeof pushDeviceRowSchema>): PushDevice => ({ ...row, id: row.id as PushDeviceId, token: row.token as ExpoPushToken });

const unavailable: Unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Push devices unavailable" };
const isTokenRace = (cause: unknown) => cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002";

/** Global table, no RLS: only these functions read it, always by session or user (joined to the user's company) or by token. */
export const pushDeviceRepository = {
  async save(device: Parameters<RegisterPushDeviceDependencies["save"]>[0]): ReturnType<RegisterPushDeviceDependencies["save"]> {
    const write = () => systemPrisma.$transaction(async (tx) => {
      const taken = await tx.pushDevice.deleteMany({ where: { token: device.token, sessionId: { not: device.sessionId } } });
      const data = { userId: device.userId, token: device.token, platform: device.platform, locale: device.locale };
      await tx.pushDevice.upsert({ where: { sessionId: device.sessionId }, create: { sessionId: device.sessionId, ...data }, update: data });
      return taken.count > 0;
    });
    try {
      try {
        return ok({ moved: await write() });
      } catch (cause) {
        // A concurrent registration of the same token won the unique index; the loser retries once.
        if (!isTokenRace(cause)) throw cause;
        return ok({ moved: await write() });
      }
    } catch (cause) {
      log.error({ event: "unable_to_register_push_device", err: cause }, "unable_to_register_push_device");
      return err(unavailable);
    }
  },

  async removeByToken(token: string): Promise<Result<null, Unavailable>> {
    try {
      await systemPrisma.pushDevice.deleteMany({ where: { token } });
      return ok(null);
    } catch (cause) {
      log.error({ event: "unable_to_unregister_push_device", err: cause }, "unable_to_unregister_push_device");
      return err(unavailable);
    }
  },

  /** The session must be unexpired and its user must belong to `companyId` with access now, not when the device registered. */
  async findForSession(sessionId: string, companyId: string): Promise<Result<PushDevice | null, NoticeError>> {
    try {
      const row = await systemPrisma.pushDevice.findFirst({
        where: { sessionId, session: { expiresAt: { gt: new Date() } }, user: { companyId, companyAccessActive: true } },
        select: deviceColumns,
      });
      if (!row) return ok(null);
      const parsed = pushDeviceRowSchema.safeParse(row);
      if (!parsed.success) {
        log.error({ event: "notifications_push_device_invalid", errorCode: "INVALID_STORED_DATA" }, "Invalid stored push device");
        return err({ code: "INVALID_STORED_DATA", message: "Invalid stored push device", retryable: false });
      }
      return ok(toPushDevice(parsed.data));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_find_push_device", err: cause }, "unable_to_find_push_device");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Push devices unavailable", retryable: true });
    }
  },

  /** The devices of everyone who attends chats of the company now. */
  findAttending(companyId: string): Promise<Result<readonly PushDevice[], NoticeError>> {
    return pushDeviceRepository.findForPermission(companyId, "chats.attend");
  },

  /** The phones with an unexpired session of the company's people who have access now and a role that grants `permission`. */
  async findForPermission(companyId: string, permission: Permission): Promise<Result<readonly PushDevice[], NoticeError>> {
    try {
      const rows = await systemPrisma.pushDevice.findMany({
        where: { session: { expiresAt: { gt: new Date() } },
          user: { companyId, companyAccessActive: true, companyRole: { in: roles.filter((role) => permissionsOf(role).includes(permission)) } } },
        select: deviceColumns,
        orderBy: { id: "asc" },
      });
      // A row that cannot be read does not leave the rest of the team without the notice.
      return ok(rows.flatMap((row) => {
        const parsed = pushDeviceRowSchema.safeParse(row);
        if (parsed.success) return [toPushDevice(parsed.data)];
        log.error({ event: "notifications_push_device_invalid", errorCode: "INVALID_STORED_DATA" }, "Invalid stored push device");
        return [];
      }));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_find_push_devices", err: cause }, "unable_to_find_push_devices");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Push devices unavailable", retryable: true });
    }
  },

  async remove(deviceId: PushDeviceId): Promise<Result<null, NoticeError>> {
    try {
      await systemPrisma.pushDevice.deleteMany({ where: { id: deviceId } });
      log.info({ event: "notifications_push_device_removed", reason: "device_not_registered" }, "notifications_push_device_removed");
      return ok(null);
    } catch (cause) {
      log.error({ event: "unable_to_remove_push_device", err: cause }, "unable_to_remove_push_device");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Push devices unavailable", retryable: true });
    }
  },
};
