import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { BuyerEscrowClient } from "@/components/BuyerEscrowClient";

export default async function OrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA]">
          <Loader2 className="h-7 w-7 animate-spin text-emerald-600" />
        </div>
      }
    >
      <BuyerEscrowClient orderId={id} />
    </Suspense>
  );
}
