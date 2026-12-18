import { useEffect } from "react";
import { PRODUCT } from "./config/product";
import { SlicerProvider } from "./features/slicer/SlicerContext";
import { AppShell } from "./features/slicer/ui/AppShell";

export function App() {
  useEffect(() => {
    document.title = PRODUCT.name;
  }, []);

  return (
    <SlicerProvider>
      <AppShell />
    </SlicerProvider>
  );
}
