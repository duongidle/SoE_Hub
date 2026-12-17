// Who is looking at a form in the editor: the owner, or a co-organiser (Module 7 section 9). A co-organiser edits and publishes; the settings, the
// link, the audience, the status, the responses and the link to a table column stay with the owner, so the editor hides what only the owner can use.
import { createContext, useContext } from "react";

export type FormRole = "owner" | "editor";
export const FormRoleContext = createContext<FormRole>("owner");
export const useIsOwner = (): boolean => useContext(FormRoleContext) === "owner";
