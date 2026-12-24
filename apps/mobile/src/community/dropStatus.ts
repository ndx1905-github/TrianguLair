/** The drop box's status line of « Suggestions sans compte » (community/GuestSuggestions.tsx), pure. */
import type { GuestDropStatus } from "../sync/controller";

/**
 * The drop box's status line (« Boîte de dépôt prête », or why visitors will send a link), with the
 * reason of an `unsupported` storage as a small `detail`. Nothing known yet: « Vérification… » while
 * the first check runs (`checking`), nothing after it.
 */
export function dropStatusText(
  t: (k: string, p?: Record<string, string | number>) => string,
  st: GuestDropStatus | null,
  hasDrop: boolean | null,
  checking = false,
): {
  text: string;
  tone: "ok" | "warning" | "checking";
  detail?: string;
} | null {
  if (st?.state === "ready")
    return {
      text: t(
        st.passwordEnforced
          ? "community.guest.drop.password"
          : "community.guest.drop.ready",
      ),
      tone: "ok",
    };
  if (!st)
    return checking && hasDrop !== true
      ? { text: t("community.guest.drop.checking"), tone: "checking" }
      : null;
  const p = st.problem;
  switch (p.code) {
    case "unsupported":
      return {
        text: t(
          p.detail === "notNextcloud" || p.detail === "rootFolder"
            ? "community.guest.noDropWebdav"
            : "community.guest.noDrop",
        ),
        tone: "warning",
        ...(p.detail && { detail: t(`community.guest.drop.why.${p.detail}`) }),
      };
    case "uploadDisabled":
    case "linksDisabled":
    case "noPublicDav":
      return { text: t(`community.guest.drop.${p.code}`), tone: "warning" };
    case "refused":
      if (p.status === undefined)
        return { text: t("community.guest.drop.unreachable"), tone: "warning" };
      return {
        text: p.message
          ? t("community.guest.drop.refusedMessage", {
              status: p.status,
              message: p.message,
            })
          : t("community.guest.drop.refused", { status: p.status }),
        tone: "warning",
      };
    default:
      return { text: t("community.guest.drop.unreachable"), tone: "warning" };
  }
}
