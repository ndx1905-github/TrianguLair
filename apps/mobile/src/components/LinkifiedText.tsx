/**
 * The links of a comment, clickable (linkify.ts): put inside a `<Text>` in place of the comment's
 * string. Each link is a nested Text: an `<a href target="_blank" rel="noopener noreferrer nofollow
 * ugc">` on the web (react-native-web builds it from the props, no HTML is ever parsed), the
 * system browser on phones. A tap on a link does not reach what is around it (a card's row, a
 * Pressable): react-native-web stops the click's propagation for a Text with `onPress`, and on
 * phones the nested Text takes the touch.
 */
import { Linking, Platform, Text, type GestureResponderEvent } from 'react-native';

import { useUiColors } from '../hooks/useUiColors';
import { linkify } from './linkify';

export const LINK_REL = 'noopener noreferrer nofollow ugc';

export function LinkifiedText({ text, testID }: { text: string; testID?: string }) {
  const c = useUiColors();
  const parts = linkify(text);
  if (!parts.some((p) => p.kind === 'link')) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        p.kind === 'text' ? (
          p.text
        ) : (
          <Text
            key={i}
            accessibilityRole="link"
            style={{ color: c.accent, textDecorationLine: 'underline' }}
            {...(Platform.OS === 'web' ? ({ href: p.href, hrefAttrs: { target: '_blank', rel: LINK_REL } } as object) : {})}
            onPress={(e: GestureResponderEvent) => {
              e.stopPropagation?.();
              // The web follows the <a> itself (new tab).
              if (Platform.OS !== 'web') void Linking.openURL(p.href).catch(() => undefined);
            }}
            testID={testID ? `${testID}-link` : 'comment-link'}
          >
            {p.display}
          </Text>
        ),
      )}
    </>
  );
}
