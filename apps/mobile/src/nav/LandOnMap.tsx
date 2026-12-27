/** Mounted once on a launch that opens on the map (nav/launch.ts): replaces the reopened screen with the map. */
import { useEffect } from 'react';
import { useRouter } from 'expo-router';

export function LandOnMap(): null {
  const router = useRouter();
  useEffect(() => {
    router.replace('/');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
