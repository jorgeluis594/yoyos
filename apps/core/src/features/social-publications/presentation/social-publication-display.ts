import type { TFunction } from "i18next";
import type { SocialChannel, SocialContentType, SocialMetric } from "@shared/social-publications";
import { offersDuration, socialMetrics } from "@shared/social-publications";
import type { SocialPublicationListItemWire } from "@core/src/features/social-publications/presentation/schemas";
import { sayWith, type Say } from "@core/src/features/social-publications/presentation/social-publication-text";

const root = "socialPublications";

/** «1 200»: groups of three separated by a space, whatever the browser's locale. */
const groupDigits = (count: number) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

function previousDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);
}

/** «28 nov», or «28 nov 2025» when the year is not the current one. */
function shortDay(day: string, today: string, say: Say): string {
  const [year, month, date] = day.split("-");
  const text = `${Number(date)} ${say(`${root}.monthShort.m${month}`)}`;
  return year === today.slice(0, 4) ? text : `${text} ${year}`;
}

/** «Hoy, 20:00», «Ayer, 20:00», «28 nov, 20:00». `today` is core's day in the store's zone. */
export function formatStart(startedOn: string, startedTime: string, today: string, t: TFunction): string {
  const say = sayWith(t);
  if (startedOn === today) return say(`${root}.startToday`, { time: startedTime });
  if (startedOn === previousDay(today)) return say(`${root}.startYesterday`, { time: startedTime });
  return say(`${root}.startShort`, { day: shortDay(startedOn, today, say), time: startedTime });
}

/** «30 nov, 20:00»: the start without «Hoy»/«Ayer», for a sentence that must still read tomorrow. */
export function formatStartDate(startedOn: string, startedTime: string, today: string, t: TFunction): string {
  const say = sayWith(t);
  return say(`${root}.startShort`, { day: shortDay(startedOn, today, say), time: startedTime });
}

function accessibleStart(startedOn: string, startedTime: string, today: string, say: Say): string {
  if (startedOn === today) return say(`${root}.startAccessibleToday`, { time: startedTime });
  if (startedOn === previousDay(today)) return say(`${root}.startAccessibleYesterday`, { time: startedTime });
  return `${shortDay(startedOn, today, say)} ${startedTime}`;
}

function contentTypeText(channel: SocialChannel, contentType: SocialContentType, say: Say): string {
  return say(`${root}.contentTypeByChannel.${channel}.${contentType}`, { defaultValue: say(`${root}.contentType.${contentType}`) });
}

/** «Estado» for a WhatsApp story, «Historia» for the other networks. */
export const formatContentType = (channel: SocialChannel, contentType: SocialContentType, t: TFunction) => contentTypeText(channel, contentType, sayWith(t));

/** «TikTok · Live», «WhatsApp · Estado». */
export function formatFormat(channel: SocialChannel, contentType: SocialContentType, t: TFunction): string {
  const say = sayWith(t);
  return say(`${root}.format`, { channel: say(`${root}.channel.${channel}`), type: contentTypeText(channel, contentType, say) });
}

/** «2 h», «1 h 30 min», «45 min»; «Duración sin registrar» for a live without one; nothing for the other formats. */
export function formatDuration(durationMinutes: number | null, contentType: SocialContentType, t: TFunction): string {
  const say = sayWith(t);
  if (!offersDuration(contentType)) return "";
  if (durationMinutes === null) return say(`${root}.duration.unrecorded`);
  const hours = Math.floor(durationMinutes / 60);
  const minutes = durationMinutes % 60;
  if (hours > 0 && minutes > 0) return say(`${root}.duration.hoursMinutes`, { hours, minutes });
  return hours > 0 ? say(`${root}.duration.hours`, { count: hours }) : say(`${root}.duration.minutes`, { count: minutes });
}

/** Only the entered metrics, a typed 0 included: «1 200 vistas · 0 guardados»; «Sin métricas» when none. */
export function formatMetrics(counts: Readonly<Record<SocialMetric, number | null>>, t: TFunction): string {
  const say = sayWith(t);
  const entered = socialMetrics.flatMap((metric) => {
    const count = counts[metric];
    return count === null ? [] : [say(`${root}.metric.${metric}`, { count, amount: groupDigits(count) })];
  });
  return entered.length > 0 ? entered.join(" · ") : say(`${root}.metric.none`);
}

/** The first names the list gives, «Casaca Denver, Polo básico +3 más»; empty when none were recorded. */
export function formatShownProducts(shown: SocialPublicationListItemWire["shownProducts"], t: TFunction): string {
  const names = shown.firstNames.join(", ");
  const more = shown.count - shown.firstNames.length;
  return more > 0 ? `${names} ${sayWith(t)(`${root}.productsMore`, { count: more })}` : names;
}

/** The row link's name is network, format and start; the other lines are its description. */
export function rowAccessibleName(item: Pick<SocialPublicationListItemWire, "channel" | "contentType" | "startedOn" | "startedTime">, today: string, t: TFunction): string {
  const say = sayWith(t);
  return say(`${root}.rowName`, {
    channel: say(`${root}.channel.${item.channel}`), type: contentTypeText(item.channel, item.contentType, say),
    start: accessibleStart(item.startedOn, item.startedTime, today, say),
  });
}
