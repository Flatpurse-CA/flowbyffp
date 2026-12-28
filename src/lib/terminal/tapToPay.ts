import { Capacitor } from "@capacitor/core";

/**
 * Tap to Pay needs the native app and Apple's or Google's approval, so it stays
 * off (and is described as "coming soon") until NEXT_PUBLIC_TAP_TO_PAY is "1".
 */
export const TAP_TO_PAY_LIVE = process.env.NEXT_PUBLIC_TAP_TO_PAY === "1";
export const canTapToPay = () => TAP_TO_PAY_LIVE && Capacitor.isNativePlatform();
