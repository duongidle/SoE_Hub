import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { useGoogle } from "@/lib/google";
import { pickDriveFiles, type PickedFile, type PickOptions } from "@/lib/drive-picker";

/**
 * The button "Chọn từ Google Drive": shown whenever the server has Google and the browser key and project number of the Picker (`shown`).
 * It works at once when the person linked Drive (`available`); otherwise `pick` takes them to the Google card of their account to link it.
 * `pick` opens the box and gives the files chosen (an empty list when closed, when it failed (the reason is told) or when the person was sent to link Google).
 */
export function useDrivePick() {
  const g = useGoogle().data;
  const nav = useNavigate();
  const shown = !!g && g.configured && g.picker_configured;
  const available = shown && g.linked && g.drive_on && g.status !== "revoked";
  const title = available ? "Chọn từ Google Drive" : "Nối Google Drive để chọn file";
  const [busy, setBusy] = useState(false);
  const pick = async (opts?: PickOptions): Promise<PickedFile[]> => {
    if (!available) {
      void nav({ to: "/tai-khoan" });
      return [];
    }
    setBusy(true);
    try {
      return await pickDriveFiles(opts);
    } catch (e) {
      notify.error(errorMessage(e));
      return [];
    } finally {
      setBusy(false);
    }
  };
  return { shown, available, title, busy, pick };
}
