"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: "outline" | "filled_blue" | "filled_black";
              size?: "large" | "medium" | "small";
              type?: "standard" | "icon";
              shape?: "rectangular" | "pill" | "circle" | "square";
              text?: "signin_with" | "signup_with" | "continue_with" | "signin";
              width?: number;
              logo_alignment?: "left" | "center";
            }
          ) => void;
        };
      };
    };
  }
}

interface Props {
  clientId?: string;
  onCredential: (idToken: string) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
}

/**
 * Google Identity Services (GIS) button for Customer-only Google Sign-In.
 * Uses public Web OAuth Client ID only (zero client secret needed).
 */
export function GoogleSignInButton({
  clientId,
  onCredential,
  onError,
  disabled = false,
}: Props) {
  const effectiveClientId =
    clientId?.trim() || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() || "";
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCredential);
  const errorRef = useRef(onError);
  const [scriptReady, setScriptReady] = useState(
    () => typeof window !== "undefined" && Boolean(window.google?.accounts?.id)
  );

  useEffect(() => {
    callbackRef.current = onCredential;
    errorRef.current = onError;
  }, [onCredential, onError]);

  useEffect(() => {
    if (!effectiveClientId || !scriptReady || !containerRef.current) return;
    const gsi = window.google?.accounts?.id;
    if (!gsi) return;

    try {
      gsi.initialize({
        client_id: effectiveClientId,
        callback: (response) => {
          if (response.credential) {
            callbackRef.current(response.credential);
          } else {
            errorRef.current?.("Google did not return a sign-in credential.");
          }
        },
        auto_select: false,
        cancel_on_tap_outside: true,
      });

      containerRef.current.innerHTML = "";
      const width = Math.min(360, Math.max(240, containerRef.current.clientWidth || 320));
      gsi.renderButton(containerRef.current, {
        theme: "outline",
        size: "large",
        shape: "rectangular",
        text: "continue_with",
        width,
        logo_alignment: "left",
      });
    } catch {
      errorRef.current?.("Unable to load Google Sign-In button.");
    }
  }, [effectiveClientId, scriptReady]);

  if (!effectiveClientId) return null;

  return (
    <div className={disabled ? "pointer-events-none opacity-60" : ""}>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
        onError={() => errorRef.current?.("Failed to load Google Sign-In script.")}
      />
      <div
        ref={containerRef}
        className="flex min-h-[44px] w-full items-center justify-center"
      />
    </div>
  );
}
