import { Camera, MessageCircle, Music2, ThumbsUp, type LucideIcon } from "lucide-react";
import type { SocialChannel } from "@shared/social-publications";

/** Stand-ins until the brand marks exist as assets: the name always sits next to the icon, so the icon never carries meaning alone. */
const icons: Readonly<Record<SocialChannel, LucideIcon>> = { tiktok: Music2, instagram: Camera, whatsapp: MessageCircle, facebook: ThumbsUp };

export function SocialNetworkIcon({ channel, className }: Readonly<{ channel: SocialChannel; className?: string }>) {
  const Icon = icons[channel];
  return <Icon aria-hidden="true" className={className} />;
}
