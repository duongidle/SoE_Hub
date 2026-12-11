import { useState } from "react";
import { errorMessage } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { useGoogle } from "@/lib/google";
import { pickDriveFiles, type PickedFile } from "@/lib/drive-picker";

/**
 * The button "Chọn từ Google Drive": shown only when the server has the browser key and project number of the Picker and the person linked Drive.
 * `pick` opens the box and gives the files chosen (an empty list when closed or when it failed, the reason is told).
 */
export function useDrivePick() {
  const g = useGoogle().data;
  const available = !!g && g.configured && g.picker_configured && g.linked && g.drive_on && g.status !== "revoked";
  const [busy, setBusy] = useState(false);
  const pick = async (): Promise<PickedFile[]> => {
    setBusy(true);
    try {
      return await pickDriveFiles();
    } catch (e) {
      notify.error(errorMessage(e));
      return [];
    } finally {
      setBusy(false);
    }
  };
  return { available, busy, pick };
}
