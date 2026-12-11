// Google Picker (design module10 3.10): the box that lets a person choose files of his own Drive. The script comes from Google when the button is first pressed; the access
// token, the browser key and the project number come from the server (`workspace.google.drive.token`), never from the bundle.
import { api } from "@/lib/api";

import { parsePicked, type PickedFile } from "./google-model";
export type { PickedFile };

interface PickerDoc { id?: string; name?: string; url?: string; mimeType?: string }
interface PickerResult { action?: string; docs?: PickerDoc[] }

type Gapi = { load(name: string, cb: () => void): void };
interface PickerApi {
  PickerBuilder: new () => PickerBuilder;
  DocsView: new () => { setIncludeFolders(on: boolean): unknown; setSelectFolderEnabled(on: boolean): unknown };
  Feature: { MULTISELECT_ENABLED: string };
  Action: { PICKED: string };
}
interface PickerBuilder { addView(v: unknown): PickerBuilder; enableFeature(f: string): PickerBuilder; setOAuthToken(t: string): PickerBuilder; setDeveloperKey(k: string): PickerBuilder; setAppId(a: string): PickerBuilder; setLocale(l: string): PickerBuilder; setCallback(cb: (r: PickerResult) => void): PickerBuilder; build(): { setVisible(v: boolean): void } }
declare global { interface Window { gapi?: Gapi; google?: { picker?: PickerApi } } }

let loading: Promise<PickerApi> | null = null;
/** Loads `api.js` and the `picker` module once (a failure is forgotten so the next press tries again). */
function loadPicker(): Promise<PickerApi> {
  if (loading) return loading;
  loading = new Promise<PickerApi>((resolve, reject) => {
    const ready = () => window.gapi!.load("picker", () => (window.google?.picker ? resolve(window.google.picker) : reject(new Error("Hộp chọn file Google không khởi động được."))));
    if (window.gapi) return ready();
    const s = document.createElement("script");
    s.src = "https://apis.google.com/js/api.js";
    s.async = true;
    s.onload = ready;
    s.onerror = () => { s.remove(); reject(new Error("Không tải được hộp chọn file Google. Kiểm tra kết nối mạng.")); };
    document.head.appendChild(s);
  });
  loading.catch(() => { loading = null; });
  return loading;
}

/** Opens the Picker and resolves with the files chosen (several allowed), or an empty list when the person closed it. */
export async function pickDriveFiles(): Promise<PickedFile[]> {
  const [t, picker] = await Promise.all([
    api<{ access_token: string; client_id: string; api_key: string; app_id: string }>("POST", "/workspace/google/drive/token"),
    loadPicker(),
  ]);
  return new Promise<PickedFile[]>((resolve) => {
    const view = new picker.DocsView();
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(true);
    new picker.PickerBuilder()
      .addView(view)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(t.access_token)
      .setDeveloperKey(t.api_key)
      .setAppId(t.app_id)
      .setLocale("vi")
      .setCallback((r) => {
        if (r.action === "cancel") resolve([]);
        else { const f = parsePicked(r); if (f) resolve(f); }
      })
      .build()
      .setVisible(true);
  });
}
