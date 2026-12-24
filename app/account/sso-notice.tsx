"use client";

import { useEffect, useRef } from "react";

/** Result of an SSO redirect or disconnect. Takes focus because the control that caused it is gone. */
export default function SsoNotice({ text, tone }: { text: string; tone: "success" | "error" }) {
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => { notice.current?.focus(); }, [text]);
  return <p ref={notice} tabIndex={-1} className={`form-message ${tone} settings-notice`} role={tone === "error" ? "alert" : "status"}>{text}</p>;
}
