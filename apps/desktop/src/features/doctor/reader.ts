import { useEffect, useRef, useState } from "react";
import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n";
import { getLocale } from "@/lib/locale";
import { api } from "../slicer/api";
import type { AppError, PhotoReading } from "../slicer/types";
import { DEFECTS, type Defect } from "./doctorModel";

/** The person's yes to the photo leaving this computer. Asked once; the line under the button keeps saying where it goes. */
const AGREED = "brixell.doctor.sendPhoto";

export type Trouble = "limit" | "tooLong" | "failed";

export interface Reading {
  defect: Defect | null;
  also: Defect[];
  unsure: boolean;
  saw: string;
}

export interface Reader {
  /** Null while it is being looked for. */
  state: "missing" | "signedOut" | "ready" | null;
  busy: boolean;
  reading: Reading | null;
  trouble: Trouble | null;
  read: () => Promise<void>;
  stop: () => void;
}

const isDefect = (id: string | null): id is Defect => DEFECTS.some((d) => d === id);

export const readingOf = ({ defect, also, unsure, saw }: PhotoReading): Reading => ({
  defect: isDefect(defect) ? defect : null,
  also: isDefect(defect) ? also.filter(isDefect) : [],
  unsure,
  saw,
});

async function agreed(): Promise<boolean> {
  if (localStorage.getItem(AGREED)) return true;
  const r = t.doctor.reader;
  const answer = await confirm({
    title: r.title,
    description: r.body,
    choices: [
      { id: "no", label: r.notNow, variant: "outline" },
      { id: "send", label: r.send },
    ],
  });
  if (answer !== "send") return false;
  localStorage.setItem(AGREED, "1");
  return true;
}

/** Asks the AI program on this computer about the photo, when the person wants it. */
export function useReader(photo: Blob | null): Reader {
  const [state, setState] = useState<Reader["state"]>(null);
  /** Belongs to one photo; a new photo starts clean. */
  const [about, setAbout] = useState<{ photo: Blob; busy: boolean; reading: Reading | null; trouble: Trouble | null } | null>(null);
  const turn = useRef(0);
  const wanted = photo !== null;

  // Looked for only when there is a photo, and again when they come back from installing or signing in.
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const look = () =>
      void api.photoReader().then(
        (s) => live && setState(s),
        () => live && setState("missing"),
      );
    look();
    window.addEventListener("focus", look);
    return () => {
      live = false;
      window.removeEventListener("focus", look);
    };
  }, [wanted]);

  // Another photo, or the window closed: nobody is waiting for this answer.
  useEffect(
    () => () => {
      turn.current++;
      if (photo) void api.stopReadingPhoto().catch(() => undefined);
    },
    [photo],
  );

  const now = about?.photo === photo ? about : null;
  return {
    state,
    busy: now?.busy ?? false,
    reading: now?.reading ?? null,
    trouble: now?.trouble ?? null,
    read: async () => {
      if (!photo) return;
      const mine = ++turn.current;
      if (!(await agreed()) || turn.current !== mine) return;
      setAbout({ photo, busy: true, reading: null, trouble: null });
      try {
        const reading = readingOf(await api.readPrintPhoto(new Uint8Array(await photo.arrayBuffer()), getLocale()));
        if (turn.current === mine) setAbout({ photo, busy: false, reading, trouble: null });
      } catch (e) {
        if (turn.current !== mine) return;
        const { code } = e as AppError;
        if (code === "aiMissing") setState("missing");
        if (code === "aiSignedOut") setState("signedOut");
        setAbout({ photo, busy: false, reading: null, trouble: code === "aiLimit" ? "limit" : code === "aiTooLong" ? "tooLong" : "failed" });
      }
    },
    stop: () => {
      turn.current++;
      setAbout(null);
      void api.stopReadingPhoto().catch(() => undefined);
    },
  };
}
