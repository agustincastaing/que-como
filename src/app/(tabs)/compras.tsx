import type { ErrorBoundaryProps } from "expo-router";
import { DeferredTab } from "@/components/ui/DeferredTab";
import { CartView } from "@/features/cart/CartView";
import { ErrorFallback } from "@/features/recovery/ErrorFallback";

export default function ComprasRoute() {
  return (
    <DeferredTab>
      <CartView />
    </DeferredTab>
  );
}

export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ErrorFallback {...props} scope="compras" />;
}
