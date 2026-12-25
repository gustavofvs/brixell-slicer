import { useEffect, useState } from "react";
import { t } from "@/i18n";
import { communityApi, type ExampleView } from "./api";

interface ExampleWords {
  name: string;
  description: string;
  /** By setting. */
  why: Record<string, string | undefined>;
}

export const exampleWords = (id: string): ExampleWords | undefined => (t.community.examples.all as Record<string, ExampleWords | undefined>)[id];

/** Our examples for the printer in use, in the app's language: that is also how they are saved. */
export function useExamples(machine: string | null): ExampleView[] {
  const [found, setFound] = useState<ExampleView[]>([]);
  useEffect(() => {
    let gone = false;
    if (machine === null) return;
    // They only help: without them the tab works the same.
    communityApi.examples(machine).then((list) => !gone && setFound(list ?? []), () => undefined);
    return () => {
      gone = true;
    };
  }, [machine]);
  return found.map((e) => {
    const words = exampleWords(e.id);
    return words ? { ...e, setup: { ...e.setup, name: words.name, description: words.description } } : e;
  });
}
