import type { CourierUploadFormat } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import { dinsidesFormat } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/dinsides-format";
import { olvaFormat } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/olva-format";
import { shalomFormat } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/shalom-format";

export const peruCourierUploadFormats: readonly CourierUploadFormat[] = [shalomFormat, olvaFormat, dinsidesFormat];
