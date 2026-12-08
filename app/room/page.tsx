import { Suspense } from "react";
import { RoomScreen } from "@/components/RoomScreen";
import { sq } from "@/lib/i18n/sq";

export default function RoomPage() {
  return (
    <Suspense fallback={<main className="flex flex-1 items-center justify-center text-white/80">{sq.common.loading}</main>}>
      <RoomScreen />
    </Suspense>
  );
}
