import type React from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

/** The bundled persona pictures in public/personas, p01 to p16. */
export const PERSONA_AVATARS = Array.from({ length: 16 }, (_, i) => `p${String(i + 1).padStart(2, '0')}`);

export const personaAvatarSrc = (avatar: string) => `/personas/${avatar}.webp`;

/** A persona's picture, with its first letter while the picture loads. */
export function PersonaAvatar({
  name,
  avatar,
  ...props
}: { name: string; avatar?: string } & React.ComponentProps<typeof Avatar>) {
  return (
    <Avatar {...props}>
      {avatar && <AvatarImage src={personaAvatarSrc(avatar)} alt="" />}
      <AvatarFallback>{name.charAt(0).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}
