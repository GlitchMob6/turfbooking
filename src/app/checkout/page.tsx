import { Suspense } from "react";
import { BytHeader } from "@/components/marketplace/BytHeader";
import { CheckoutClient } from "@/components/marketplace/CheckoutClient";

export const dynamic = "force-dynamic";

export default function CheckoutPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA]">
      <BytHeader />
      <Suspense
        fallback={
          <div className="mx-auto max-w-3xl px-4 py-16 text-center text-sm text-slate-500">
            Loading checkout...
          </div>
        }
      >
        <CheckoutClient />
      </Suspense>
    </div>
  );
}
