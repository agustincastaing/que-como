import { DeferredTab } from "@/components/ui/DeferredTab";
import { VosScreen } from "@/features/vos/VosScreen";

export default function VosRoute() {
  return (
    <DeferredTab>
      <VosScreen />
    </DeferredTab>
  );
}
