import { DeferredTab } from "@/components/ui/DeferredTab";
import { LibraryScreen } from "@/features/library/LibraryScreen";

export default function RecetasRoute() {
  return (
    <DeferredTab>
      <LibraryScreen />
    </DeferredTab>
  );
}
