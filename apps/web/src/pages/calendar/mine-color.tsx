import { createContext, useContext } from "react";
import { APP_INDIGO } from "./color-model";

/** The colour of "Lịch của tôi" for the blocks of tasks (the screen that shows them provides it from `mineColor`). */
export const MineColorContext = createContext<string>(APP_INDIGO);
export const useMineColor = (): string => useContext(MineColorContext);
