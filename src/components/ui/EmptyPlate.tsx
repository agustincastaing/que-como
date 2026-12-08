import Svg, { Circle, Path } from "react-native-svg";
import { useColors } from "@/theme";

/** The empty plate: photo fallback and placeholder. */
export function EmptyPlate({ size = 120 }: { size?: number }) {
  const c = useColors();
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Circle cx={60} cy={60} r={50} fill={c.enamel} />
      <Circle cx={60} cy={60} r={48.75} fill="none" stroke={c.ink} strokeWidth={2.5} />
      <Circle cx={60} cy={60} r={33} fill={c.enamelSunken} stroke={c.line} strokeWidth={1.5} />
      <Path d="M30 38a36 36 0 0 1 18-14" fill="none" stroke={c.line} strokeWidth={4} strokeLinecap="round" />
    </Svg>
  );
}
