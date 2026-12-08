import type { ErrorBoundaryProps } from "expo-router";
import { RecipeScreen } from "@/features/recipe/RecipeScreen";
import { ErrorFallback } from "@/features/recovery/ErrorFallback";

export default RecipeScreen;

export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ErrorFallback {...props} scope="receta" />;
}
