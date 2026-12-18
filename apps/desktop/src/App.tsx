import { useEffect } from "react";
import { PRODUCT } from "./config/product";
import { SlicerProvider } from "./features/slicer/SlicerContext";
import { SlicerScreen } from "./features/slicer/ui/SlicerScreen";

export function App() {
  useEffect(() => {
    document.title = PRODUCT.name;
  }, []);

  return (
    <SlicerProvider>
      <SlicerScreen />
    </SlicerProvider>
  );
}
